/** Child delivery is separate from a parent's catalog and from permission to grant a tool. */
import { realpathSync } from "node:fs";
import { toPiToolsAllowlist, type Capability } from "./resolve.ts";
import { refusal, type StructuredRefusal } from "./refusals.ts";
import { isMcpCapability, mcpToolRefs } from "./mcp.ts";
import { childMcpDeliveryRefusal, type ChildMcpFacts } from "./mcp-delivery.ts";
import { classifyToolNames, makeCatalog, type Catalog } from "./catalog.ts";
import {
  isParentProxy,
  parentProxiedTools,
  parentToolModelNote,
  parentToolsWithheldByModel,
  type ParentToolFacts,
} from "./parent-tools.ts";

/** Native CLI tools qualified for Pi 1.6.1+ children. `codemode` is admitted for read-only roles only. */
const nativeTools = new Set([
  "read",
  "bash",
  "powershell",
  "edit",
  "edit-diff",
  "write",
  "grep",
  "find",
  "ls",
  "parallel",
]);
const mutatingOrShellTools = new Set([
  "tool:bash",
  "tool:powershell",
  "tool:edit",
  "tool:edit-diff",
  "tool:write",
  "tool:*",
]);
const governedTools = new Set(["delegate", "delegate_all", "delegate_describe", "quick_review", "delegate_tournament"]);

/**
 * Optional Pi 1.6.1+ runtime tools that named specialist definitions may declare alongside core tools.
 * When absent from the current Pi host's catalog/tool surface, named definitions attenuate them away
 * cleanly instead of refusing spawn; when present, read-only `codemode`/`parallel` and `edit-diff` flow through.
 *
 * `delegate_chain` was removed from Daddy in 2.0.0 (decision 2026-12-11). principal-pi-skills before 7.4.0 still
 * names it in its orchestrator's allowed-tools; it attenuates away the same way, so that orchestrator still spawns.
 */
export const OPTIONAL_RUNTIME_TOOLS: ReadonlySet<string> = new Set([
  "codemode",
  "parallel",
  "edit-diff",
  "delegate_chain",
]);

/**
 * True when a capability set has no file-mutation or shell capabilities, making child `codemode` read-only safe.
 *
 * Any `mcp:` id makes a set write-capable (2026-11-30): the server is a program Daddy does not observe, so what
 * its tool can change is not known and is not assumed to be nothing.
 */
export function isReadOnlyCapabilitySet(capabilities: readonly Capability[]): boolean {
  return !capabilities.some((c) => mutatingOrShellTools.has(c) || isMcpCapability(c));
}
/**
 * Tools that cannot change a worktree.
 *
 * **`tool:delegate` is deliberately NOT here, and that is a scope decision.** It was added, and it was true of
 * the capability and false of the code: a routed child's cwd IS the leased root, `PI_DADDY_LEDGER` was
 * passed through relative (`init` scaffolds `.pi/grants.jsonl`), and a `read` lease takes no kernel lock — so
 * two delegating children classified `read` both created `.pi/` in one worktree and neither excluded the
 * other. Making `tool:delegate` non-writing requires first making every child-inherited path absolute, and
 * that is a change to the ledger and lease plumbing rather than to ADR-0035. Tracked as R-141.
 *
 * Each name is written out on purpose: a tool that is new, here or in `PARENT_PROXIED_TOOLS`, counts as changing files
 * until somebody has looked at it.
 */
const KNOWN_READ_ONLY_TOOLS = new Set([
  "tool:read",
  "tool:grep",
  "tool:find",
  "tool:ls",
  // These two only run tools the child holds itself, and every one of those must be in this list too.
  "tool:codemode",
  "tool:parallel",
  // The parent runs these for the child. Scout's briefs and Bookie's notes lie outside the working copy.
  "tool:scout_research",
  "tool:scout_brief_read",
  "tool:bookie_search",
  "tool:bookie_read",
  "tool:bookie_propose_memory",
]);
/**
 * Is this a tool that is not known to only read? An `mcp:` or `ext:` id is a tool too, and one whose effects Daddy does
 * not observe (2026-11-30). The other ids (`agent:`, `skill:`, `workspace:`, `context:`) give no tool.
 */
export function mayChangeFiles(capability: Capability): boolean {
  return /^(?:tool|ext|mcp):/.test(capability) && !KNOWN_READ_ONLY_TOOLS.has(capability);
}
export interface ChildToolSource {
  readonly name: string;
  readonly sourceInfo?: Readonly<{ path?: string; source?: string }>;
}

/** Copy only public origin metadata. Provider schemas, credentials and runtime objects do not cross. */
export function snapshotChildTools(tools: readonly ChildToolSource[]): readonly ChildToolSource[] {
  return Object.freeze(
    tools.map((tool) =>
      Object.freeze({
        name: tool.name,
        ...(tool.sourceInfo
          ? {
              sourceInfo: Object.freeze({
                path: tool.sourceInfo.path,
                source: tool.sourceInfo.source,
              }),
            }
          : {}),
      }),
    ),
  );
}

const realPath = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};
/** Pi reports the path it was given, the extension knows its real one: they differ in a profile reached through a link. */
const isDaddys = (tool: ChildToolSource | undefined, extensionPath: string) =>
  tool?.sourceInfo?.path !== undefined && realPath(tool.sourceInfo.path) === realPath(extensionPath);

/**
 * The catalog a plan checks for unknown capabilities: the session's, plus Daddy's own governed tools that the
 * live inventory shows registered by Daddy's own entrypoint (2026-11-30).
 *
 * The session catalog learns extension tools only from a provider request, and a lean Turn-1 surface never
 * shows the inactive delegation tools at all, so `tool:delegate_all` read as "not present (typo, or an
 * uninstalled package?)" in a session that had registered it — which kept a coordinator definition such as
 * principal-pi-skills' `orchestrator` out of every `/grants` listing. Daddy's registration is the evidence
 * those tools exist, and it is the same evidence `childToolDeliveryRefusal` requires to deliver them.
 *
 * Existence only. The grant (child ⊆ parent), depth, gate and delivery checks decide as before, so a parent
 * that does not hold a tool is refused for that. A name registered from any other path, a duplicated name, or
 * a plan with no inventory or no entrypoint adds nothing, and no other tool is affected.
 */
export function withGovernedTools(
  catalog: Catalog,
  sources: readonly ChildToolSource[] | undefined,
  extensionPath: string | undefined,
): Catalog {
  if (!sources || !extensionPath) return catalog;
  const registered = [...governedTools].filter((name) => {
    const entries = sources.filter((tool) => tool.name === name);
    return entries.length === 1 && isDaddys(entries[0], extensionPath);
  });
  return registered.some((name) => !catalog.has(`tool:${name}`))
    ? makeCatalog([...catalog.entries, ...classifyToolNames(registered)], catalog.registryRefusal)
    : catalog;
}

/**
 * The one refusal for a tool a child cannot be given. Shared with the launch-time check, so a plan that admitted
 * a parent-run tool and can no longer be served is refused in exactly these words. `note` is empty except where
 * a parent-run tool would have to be chained through a second level, or where the child's model is not the
 * root's (`parentToolModelNote`).
 */
export function childToolUnavailable(tools: readonly string[], note = ""): StructuredRefusal {
  return refusal(
    "UNKNOWN_TOOL",
    `child tool unavailable: ${tools.join(", ")} — the parent catalog is not child delivery. ` +
      "Governed children load native Pi tools and Daddy's explicit entrypoint only; external extensions, MCP and " +
      "SDK-only tools have no qualified child provider here. Keep this work in the parent or choose a definition " +
      "using supported child tools. Additional permission cannot install or qualify a provider." +
      note,
    { kind: "child-tool-unavailable", tools: tools.join(",") },
  );
}

export function childToolDeliveryRefusal(
  requested: Capability[],
  context: ParentToolFacts & {
    childToolSources?: readonly ChildToolSource[];
    extensionPath?: string;
    /** MCP delivery facts (2026-11-30). Absent or not enabled means the path is closed in this session. */
    childMcp?: ChildMcpFacts;
    /** Whether this request names a definition; an MCP tool is never delivered to an ad hoc `tools:` list. */
    namedDefinition?: boolean;
  },
): StructuredRefusal | undefined {
  const unavailable: string[] = [];
  // An allowlisted parent-only tool is delivered by the root running it, and only when every condition holds.
  const parentRun = new Set(parentProxiedTools(requested, context).map((tool) => tool.name));
  // `mcp:` ids are decided on their own below. A `tool:mcp__server__tool` id still walks this loop and is
  // never deliverable, whatever the MCP switch says: only an `mcp:` id is pinned and gated.
  const mcpOpen = context.childMcp?.enabled === true;
  for (const name of toPiToolsAllowlist(requested.filter((c) => !isMcpCapability(c))) ?? []) {
    // The existing narrowing guard owns wildcard refusal, not delivery classification.
    if (name === "*") continue;
    const entries = context.childToolSources?.filter((tool) => tool.name === name);
    const source = entries?.length === 1 ? entries[0].sourceInfo : undefined;
    // Pure legacy callers may omit observations; real extension dispatch always supplies the live inventory.
    const unobserved = context.childToolSources === undefined;
    const readOnlyCodemode =
      name === "codemode" &&
      isReadOnlyCapabilitySet(requested) &&
      (unobserved || (source?.source === "builtin" && source.path === "builtin:codemode") || source === undefined);
    const builtin =
      (nativeTools.has(name) && (unobserved || (source?.source === "builtin" && source.path === `builtin:${name}`))) ||
      readOnlyCodemode;
    const governed =
      governedTools.has(name) &&
      requested.includes("tool:delegate") &&
      !!context.extensionPath &&
      (unobserved || (entries?.length === 1 && isDaddys(entries[0], context.extensionPath)));
    if (!builtin && !governed && !parentRun.has(name)) unavailable.push(name);
  }
  // With the MCP path closed (the switch is not `1`, or the session is not governed) an `mcp:` id is one more
  // tool with no child provider, named as Pi names it and refused in the words below, unchanged.
  const closedMcp = mcpOpen ? [] : mcpToolRefs(requested).map((ref) => ref.piName);
  if (closedMcp.length)
    unavailable.splice(0, unavailable.length, ...[...new Set([...unavailable, ...closedMcp])].sort());
  if (!unavailable.length)
    return mcpOpen
      ? childMcpDeliveryRefusal(requested, context.childMcp!, context.namedDefinition === true)
      : undefined;
  // Said only where it is the reason: this session holds the tool because ITS parent runs it.
  const chained = unavailable.filter((name) => isParentProxy(name, context));
  // Or this root would run it, but not for a child on another (or an unknown) provider and model.
  const otherModel = parentToolsWithheldByModel(requested, context).filter((name) => unavailable.includes(name));
  return childToolUnavailable(
    unavailable,
    (chained.length
      ? ` ${chained.join(", ")} reached this session through its own parent; a parent-run tool is not passed on ` +
        "to a further level, so it cannot be delegated from here."
      : "") + (otherModel.length ? parentToolModelNote(otherModel) : ""),
  );
}
