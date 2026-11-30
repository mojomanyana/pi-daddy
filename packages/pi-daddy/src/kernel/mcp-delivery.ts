/**
 * MCP tools for governed children: planner admission and the child's binding (decision of 2026-11-30).
 *
 * **This is a new path for authority.** A governed child otherwise loads native Pi tools and Daddy's own
 * entrypoints; this lets it start a program from the operator's user-level `mcp.json` and call one of its tools.
 * Daddy sees nothing that program does, so a server that can write or execute is as strong as `bash`. The rules,
 * pure and spelled once:
 *
 *  - the path is open only where composition says so (`ChildMcpFacts.enabled`: the operator's switch reads the
 *    literal `1` and the session is governed); anywhere else the 2026-11-13 child-delivery refusal stands in
 *    unchanged code and words (`child-tools.ts`);
 *  - an id is delivered only through a NAMED definition whose ceiling names it; a model-chosen `tools:` list is
 *    refused;
 *  - the running Pi must provide `createMcpExtension`, the one supported way to connect a chosen subset of
 *    servers under `--no-extensions`;
 *  - every server a request names must be pinned for this session and still be what the pin says (`mcp-pin.ts`).
 *
 * Authority (the grant must hold the exact id) and the gate are `resolve.ts`; neither is decided here.
 *
 * `childMcpBinding` is the same rule read from the child's side: what the child-side entrypoint may connect,
 * derived from the grant and pin in its own environment and the file as it is when the child loads.
 */
import { mcpToolRefs, type McpToolRef } from "./mcp.ts";
import {
  checkPinnedMcpServer,
  parseMcpPin,
  type McpConfigView,
  type McpPinFailure,
  type McpPins,
  type McpStdioEntry,
} from "./mcp-pin.ts";
import { refusal, type StructuredRefusal } from "./refusals.ts";
import type { Capability } from "./resolve.ts";

/** What the planner must know to deliver an MCP tool, as the composition layer observed it. */
export interface ChildMcpFacts {
  /** The operator's switch reads the literal `1` AND this session is governed. */
  readonly enabled: boolean;
  /** Daddy's child-side MCP entrypoint, loaded with `-e` only by a plan that delivers a tool. */
  readonly extensionPath?: string;
  /** The running Pi exports `createMcpExtension`. */
  readonly hostSupported: boolean;
  /** This session's own pin: minted at a root's start, inherited and narrowed below it. Absent means none. */
  readonly pin?: McpPins;
  /**
   * Reads the user-level file, and the project file that could shadow it, as they are NOW. A function, called
   * once by each planning pass, because one delegation is planned more than once: a human may take minutes over
   * the gate between the first pass and the one that launches, and the second must not compare a stale reading.
   * Supplied by composition for `stageHandoff`'s reason: the kernel reads no file itself.
   */
  readonly view: () => McpConfigView;
}

export type ChildMcpRefusalReason = "definition-required" | "host-unsupported" | McpPinFailure["reason"];

const CORRECTION: Record<ChildMcpRefusalReason, string> = {
  "definition-required":
    "An MCP tool reaches a sub-agent only through a named definition whose allowed-tools lists the id. " +
    "Delegate with agent and a definition that names it; a tools list cannot carry it.",
  "host-unsupported":
    "This Pi does not provide createMcpExtension, which Daddy needs to start only the granted servers in a " +
    "sub-agent. Update Pi, or keep this work in the parent session.",
  "not-pinned":
    "Only stdio servers that were usable in the user-level mcp.json when the root session started are delivered. " +
    "Correct the entry and start a new root session.",
  changed:
    "A sub-agent is given a server only as it was when the root session started. Restore the entry, or start a " +
    "new root session to accept the new one.",
  unreadable: "Nothing is started from a configuration that cannot be read. Correct the file named above.",
  "project-defined":
    "Only user-level servers are delivered, and in this project that name is the project's. Remove it from the " +
    "project file or rename the user-level server, then start a new root session.",
};

/** The one refusal for an MCP tool a child cannot be given once the path is open. Existing code, new details. */
export function childMcpUnavailable(
  ids: readonly Capability[],
  reason: ChildMcpRefusalReason,
  detail = "",
): StructuredRefusal {
  return refusal(
    "UNKNOWN_TOOL",
    `child MCP tool unavailable: ${ids.join(", ")}${detail ? ` — ${detail}` : ""}. ${CORRECTION[reason]} ` +
      "Additional permission cannot change this.",
    { kind: "child-mcp-unavailable", reason, tools: ids.join(",") },
  );
}

/**
 * Why the `mcp:` ids in a request cannot be delivered, or nothing when they can.
 *
 * Called only where the path is open and only after authority was checked, so a caller without the id still
 * receives the ordinary escalation denial. The first failing rule is reported with every id it stops.
 */
export function childMcpDeliveryRefusal(
  requested: readonly Capability[],
  facts: ChildMcpFacts,
  namedDefinition: boolean,
): StructuredRefusal | undefined {
  const refs = mcpToolRefs(requested);
  if (refs.length === 0) return undefined;
  const ids = refs.map((ref) => `mcp:${ref.server}/${ref.tool}`);
  if (!namedDefinition) return childMcpUnavailable(ids, "definition-required");
  if (!facts.hostSupported || !facts.extensionPath) return childMcpUnavailable(ids, "host-unsupported");
  const view = facts.view();
  for (const ref of refs) {
    const failure = checkPinnedMcpServer(ref.server, facts.pin, view);
    if (!failure) continue;
    const stopped = refs
      .filter((other) => checkPinnedMcpServer(other.server, facts.pin, view)?.reason === failure.reason)
      .map((other) => `mcp:${other.server}/${other.tool}`);
    return childMcpUnavailable(stopped, failure.reason, failure.detail);
  }
  return undefined;
}

/**
 * The exit status of a child that Daddy's MCP entrypoint stopped before its first prompt because a granted tool
 * had not arrived. Distinct from Pi's own statuses, so the parent can say why the child produced no answer.
 */
export const CHILD_MCP_UNDELIVERED_EXIT = 70;

/** One server a child connects, with exactly the tools its grant names. */
export interface ChildMcpServer {
  readonly name: string;
  readonly entry: McpStdioEntry;
  readonly tools: readonly McpToolRef[];
}

/**
 * What the child-side entrypoint may connect, or the sentence it must stop with.
 *
 * Read from the child's own environment and the file as it is NOW: the grant names the tools, the inherited pin
 * says what each server was when the root started, and any difference refuses. The entrypoint throws the
 * sentence while Pi is loading it, so a child whose server changed after the plan was made does not start.
 */
export function childMcpBinding(input: {
  grant: readonly Capability[];
  pinRaw: string | undefined;
  view: McpConfigView;
}): { servers: ChildMcpServer[] } | { refusal: string } {
  const refs = mcpToolRefs(input.grant);
  if (refs.length === 0) return { refusal: "PI_DADDY_GRANT names no mcp: capability, so there is nothing to connect" };
  const pin = parseMcpPin(input.pinRaw);
  if ("refusal" in pin) return { refusal: `PI_DADDY_MCP_PIN: ${pin.refusal}` };
  const servers: ChildMcpServer[] = [];
  for (const name of [...new Set(refs.map((ref) => ref.server))].sort()) {
    const failure = checkPinnedMcpServer(name, pin.pins, input.view);
    if (failure) return { refusal: `${failure.detail} (${failure.reason})` };
    servers.push({
      name,
      entry: input.view.usable.get(name)!.entry,
      tools: refs.filter((ref) => ref.server === name),
    });
  }
  return { servers };
}
