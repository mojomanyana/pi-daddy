/**
 * MCP tools for governed children, session side (decision of 2026-11-30): the pin's lifecycle, the facts the
 * planner is given, and what an operator is told at start.
 *
 * The rules themselves are in the kernel (`mcp.ts`, `mcp-pin.ts`, `mcp-delivery.ts`). This module does the two
 * things the kernel may not: it reads the operator's files, and it knows which session is a root.
 *
 * **The pin's lifecycle copies the workspace destination pin's (ADR-0042), one decision at a time:**
 *
 *  - settled ONCE per owner and kept on the reload lifecycle, so an extension reload adopts what was settled and
 *    never reads the file a child has had the whole session to rewrite;
 *  - an inherited value is authority and is kept exactly as it arrived, an empty one included;
 *  - a descendant never mints, and a malformed inherited value never mints, even at depth 0;
 *  - only a governed root with the switch on, which inherited nothing, reads the file and mints.
 *
 * The session keeps its own pin in memory. `publishChildEnv` writes the CHILD's narrowed pin into the process
 * environment, so a session that re-read the variable later would read its child's pin and lose its own.
 */
import { fileURLToPath } from "node:url";
import { ENV_CHILD_MCP, ENV_GATED, ENV_MCP_PIN } from "../src/kernel/env-names.ts";
import { MCP_GATE_MARKER, childMcpSwitch, isMcpCapability, mcpToolRefs } from "../src/kernel/mcp.ts";
import { childMcpDeliveryRefusal, type ChildMcpFacts } from "../src/kernel/mcp-delivery.ts";
import { establishMcpPin, parseMcpPin, readMcpConfigView, type McpPins } from "../src/kernel/mcp-pin.ts";
import { projectMcpConfigPath, userMcpConfigPath } from "../src/kernel/project-paths.ts";
import { hostCreateMcpExtension } from "./child-mcp.ts";
import type { ReloadLifecycle } from "./reload-environment.ts";

/** The child-side entrypoint a plan loads with `-e` when it delivers an MCP tool. */
export const CHILD_MCP_EXTENSION_PATH = fileURLToPath(new URL("./child-mcp.ts", import.meta.url));

/** The slice of the session this module reads and writes. */
export interface McpSession {
  governed: boolean;
  depth: number;
  cwd: string;
  gated: readonly string[];
  ownGrant: readonly string[];
  /** This session's own pin. Absent means none was established for it, and every server then refuses. */
  mcpPin?: McpPins;
  mcpPinSettled: boolean;
  /** Servers a root did not pin, and why; reported at session start. */
  mcpSkips: string[];
}

/** Is the path open in this session: the switch reads the literal `1` and the session is governed. */
export function childMcpOpen(session: { governed: boolean }, env: NodeJS.ProcessEnv = process.env): boolean {
  return session.governed && childMcpSwitch(env[ENV_CHILD_MCP]).enabled;
}

/**
 * Settle this owner's pin, once.
 *
 * `cwd` is the project whose own MCP file may shadow a user-level name. It is the session's directory at start,
 * which is where a root's operator sees servers by name.
 */
export function settleMcpPin(
  session: McpSession,
  lifecycle: ReloadLifecycle,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (session.mcpPinSettled) return;
  lifecycle.mcpPin ??= decideMcpPin(session, lifecycle, cwd, env);
  session.mcpPin = lifecycle.mcpPin.pins;
  for (const skip of lifecycle.mcpPin.skips) session.mcpSkips.push(skip);
  session.mcpPinSettled = true;
}

function decideMcpPin(
  session: McpSession,
  lifecycle: ReloadLifecycle,
  cwd: string,
  env: NodeJS.ProcessEnv,
): NonNullable<ReloadLifecycle["mcpPin"]> {
  // Closed here means closed for this owner's whole life: nothing mints later from a file that may have changed.
  if (!childMcpOpen(session, env)) return { skips: [] };
  const raw = lifecycle.root[ENV_MCP_PIN];
  const inherited = parseMcpPin(raw);
  if ("pins" in inherited) return { pins: inherited.pins, skips: [] };
  // A descendant never mints; nor does a root handed a value this package did not write.
  if (session.depth > 0 || raw !== undefined) return { pins: new Map(), skips: [] };
  const view = readMcpConfigView(userMcpConfigPath(env), projectMcpConfigPath(cwd));
  if (view.unreadable !== undefined) return { pins: new Map(), skips: [`no server was pinned — ${view.unreadable}`] };
  return {
    pins: establishMcpPin(view),
    skips: [...view.unusable].map(([name, { reason }]) => `server ${name} was not pinned — ${reason}`),
  };
}

/** What the planner is told. Absent when the path is closed, and the planner then refuses in the existing words. */
export function childMcpFacts(session: McpSession, env: NodeJS.ProcessEnv = process.env): ChildMcpFacts | undefined {
  if (!childMcpOpen(session, env)) return undefined;
  return {
    enabled: true,
    extensionPath: CHILD_MCP_EXTENSION_PATH,
    hostSupported: hostCreateMcpExtension() !== undefined,
    ...(session.mcpPin ? { pin: session.mcpPin } : {}),
    // Read by each planning pass: the comparison is between the pin and the file as it is at that moment.
    view: () => readMcpConfigView(userMcpConfigPath(env), projectMcpConfigPath(session.cwd)),
  };
}

/**
 * What `delegate_describe` says about a definition's declared MCP tools, or nothing when it declares none.
 *
 * An observation, like the rest of that answer: it grants nothing, and admission decides again. `delivery` is
 * `deliverable`, `off` (the path is closed in this session) or the reason token a delegation would be refused
 * with. `held` is what this session's grant names; an id it lacks is denied whatever `delivery` says.
 */
export function describeChildMcp(
  session: McpSession,
  capabilities: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): { declared: string[]; held: string[]; delivery: string; asksFirst: boolean } | undefined {
  const declared = mcpToolRefs(capabilities).map((ref) => `mcp:${ref.server}/${ref.tool}`);
  if (declared.length === 0) return undefined;
  const facts = childMcpFacts(session, env);
  const refusal = facts ? childMcpDeliveryRefusal(declared, facts, true) : undefined;
  return {
    declared,
    held: declared.filter((id) => session.ownGrant.includes(id)),
    delivery: !facts ? "off" : refusal ? String(refusal.details?.reason) : "deliverable",
    asksFirst: session.gated.includes(MCP_GATE_MARKER) || declared.some((id) => session.gated.includes(id)),
  };
}

/** Whether `/grants` has anything to say about MCP: the switch was touched, or the grant names an MCP tool. */
export function mcpIsRelevant(session: McpSession, env: NodeJS.ProcessEnv = process.env): boolean {
  return env[ENV_CHILD_MCP] !== undefined || session.ownGrant.some(isMcpCapability);
}

/** One line for `/grants`: what this session may start for a child, or why nothing. */
export function mcpPinSummary(session: McpSession, env: NodeJS.ProcessEnv = process.env): string {
  const state = childMcpSwitch(env[ENV_CHILD_MCP]);
  if (state.malformed) return `off — ${ENV_CHILD_MCP} must be literal 1 to turn MCP tools for sub-agents on`;
  if (!state.enabled) return `off — set ${ENV_CHILD_MCP}=1 to deliver mcp: capabilities to sub-agents`;
  if (!session.governed) return `off — ${ENV_CHILD_MCP}=1 has no effect while governance is off`;
  if (session.mcpPin === undefined)
    return "on — no MCP pin was established for this session, so no server is delivered";
  if (session.mcpPin.size === 0)
    return session.depth > 0
      ? "on — this session inherited no pinned server"
      : "on — no usable stdio server was pinned when this session started";
  return `on — ${[...session.mcpPin.keys()].sort().join(", ")} (pinned as the user-level mcp.json defined them at root start)`;
}

/** What a session says about MCP at start. A root speaks for the configuration; a child only for what it lacks. */
export function mcpStartupNotices(
  session: McpSession,
  env: NodeJS.ProcessEnv = process.env,
): { message: string; level: "info" | "warning" }[] {
  const notices: { message: string; level: "info" | "warning" }[] = [];
  const state = childMcpSwitch(env[ENV_CHILD_MCP]);
  const heldMcp = session.ownGrant.filter(isMcpCapability).sort();
  if (session.depth > 0) return notices;
  if (state.malformed)
    notices.push({
      message:
        `grants: ${ENV_CHILD_MCP} must be literal 1 to deliver MCP tools to sub-agents (unset or 0 is off) — ` +
        "it is off for this session (failing closed)",
      level: "warning",
    });
  if (!state.enabled) {
    if (heldMcp.length > 0)
      notices.push({
        message:
          `grants: the grant names ${heldMcp.join(", ")} but ${ENV_CHILD_MCP} is not 1 — no MCP tool is delivered, ` +
          "and with a ledger configured every delegation is denied because an mcp: id is not written to it. " +
          `Remove the id from the grant or set ${ENV_CHILD_MCP}=1`,
        level: "warning",
      });
    return notices;
  }
  if (!session.governed) {
    notices.push({
      message: `grants: ${ENV_CHILD_MCP}=1 has no effect while governance is off — no MCP tool is delivered to a sub-agent`,
      level: "warning",
    });
    return notices;
  }
  if (!hostCreateMcpExtension())
    notices.push({
      message:
        `grants: ${ENV_CHILD_MCP}=1 but this Pi does not provide createMcpExtension — every mcp: capability is ` +
        "refused (host-unsupported). Update Pi",
      level: "warning",
    });
  const pinned = [...(session.mcpPin?.keys() ?? [])].sort();
  notices.push({
    message:
      `grants: MCP tools for sub-agents are on (${ENV_CHILD_MCP}=1) — ` +
      (pinned.length > 0
        ? `pinned from ${userMcpConfigPath(env)}: ${pinned.join(", ")}. An entry changed after this point is refused`
        : `no stdio server from ${userMcpConfigPath(env)} was pinned, so none is delivered`),
    level: "info",
  });
  for (const skip of session.mcpSkips) notices.push({ message: `grants: MCP ${skip}`, level: "warning" });
  // The default gate list carries the marker here, so its absence means the operator set a list without it.
  if (!session.gated.includes(MCP_GATE_MARKER))
    notices.push({
      message:
        `grants: ${ENV_GATED} is set and does not contain ${MCP_GATE_MARKER} — mcp: capabilities are handed to ` +
        `sub-agents without asking. Add ${MCP_GATE_MARKER} to ask first`,
      level: "warning",
    });
  return notices;
}
