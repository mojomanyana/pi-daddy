/**
 * MCP tools for governed children: the capability grammar and the operator's switch (decision of 2026-11-30).
 *
 * `mcp:<server>/<tool>` names ONE tool of ONE server from the operator's user-level `mcp.json`. There is no
 * whole-server id and no wildcard capability: a pattern over a server's tools is a set whose members the server
 * chooses after the approval was given.
 *
 * **A namespace of its own, because `tool:mcp__server__tool` needed five special cases in sensitive places.** A
 * wildcard root enumerates every tool name it observes as `tool:<name>`, so an MCP tool would be minted into a
 * grant by being seen. `tool:*` covers every `tool:` id. Bare `allowed-tools` entries are lowercased, and MCP names
 * are case-sensitive. An observation drops `tool:` ids it does not list. And `__` may occur inside a name, so
 * `mcp__a__b__c` does not say where its server ends. None of that applies to an id nothing enumerates, no wildcard
 * covers (`resolve.ts`) and whose grammar makes the Pi name parse back to one server and one tool.
 *
 * Nothing here reads a file, the environment or a session. The identity pin is `mcp-pin.ts`; planner admission and
 * the child's binding are `mcp-delivery.ts`.
 */
import type { Capability } from "./resolve.ts";

export const MCP_NAMESPACE = "mcp:";

/**
 * A GATE-LIST marker meaning "every `mcp:` id", and nothing else.
 *
 * It is not a capability: `parseMcpCapability` refuses it, so it can be neither requested, held nor inherited as
 * authority. `agent:*` and `workspace:*` are read the same way in a gate list.
 */
export const MCP_GATE_MARKER: Capability = "mcp:*";

/** Pi declares a tool to a provider under at most 64 characters; a longer name gets a hash suffix Daddy cannot predict. */
const MAX_PI_TOOL_NAME = 64;

/**
 * Server and tool segments: letters and digits, joined by SINGLE separators, never starting or ending with one.
 *
 * Pi names the tool `mcp__<server>__<tool>` with every character outside `[A-Za-z0-9_]` replaced by `_`. A segment
 * that may not start, end or double a separator cannot produce `__`, so the only `__` in the Pi name after the
 * prefix is the one between server and tool. `.` is allowed inside a tool name because servers use it.
 */
const SERVER = /^[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*$/;
const TOOL = /^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/;

export interface McpToolRef {
  /** The server's name exactly as `mcp.json` spells it. */
  readonly server: string;
  /** The tool's name exactly as the server offers it. */
  readonly tool: string;
  /** The name Pi registers it under, and so the `--tools` entry that admits it. */
  readonly piName: string;
}

/** Is this a server name a capability can spell? Used by the pin, so every pinned server is nameable. */
export const isMcpServerName = (name: string): boolean => SERVER.test(name);

/** Pi's own rule (`pi-mcp` `createMcpToolName`), for names short enough and distinct enough to keep it. */
export function mcpPiToolName(server: string, tool: string): string {
  return `mcp__${server}__${tool}`.replace(/[^A-Za-z0-9_]/g, "_");
}

/** The one namespace two servers share when their names differ only in `-` and `_` (`pi-mcp` `mcpNamespace`). */
export const mcpServerNamespace = (server: string): string => server.replace(/-/g, "_");

/** Does the id claim this namespace at all? True for malformed ids too; callers that grant must parse. */
export const isMcpCapability = (capability: Capability): boolean => capability.startsWith(MCP_NAMESPACE);

/**
 * Read `mcp:<server>/<tool>`, or nothing.
 *
 * Refused: a missing or second slash, an empty segment, a separator at either end or doubled, any other character
 * (so `*`, spaces and commas), and an id whose Pi name would exceed 64 characters.
 */
export function parseMcpCapability(capability: Capability): McpToolRef | undefined {
  if (!isMcpCapability(capability)) return undefined;
  const rest = capability.slice(MCP_NAMESPACE.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return undefined;
  const server = rest.slice(0, slash);
  const tool = rest.slice(slash + 1);
  if (!SERVER.test(server) || !TOOL.test(tool)) return undefined;
  const piName = mcpPiToolName(server, tool);
  return piName.length <= MAX_PI_TOOL_NAME ? { server, tool, piName } : undefined;
}

export const mcpCapability = (server: string, tool: string): Capability => `${MCP_NAMESPACE}${server}/${tool}`;

/** Every well-formed `mcp:` id in a set, parsed. Malformed ones are left out; `resolve` never covers them. */
export function mcpToolRefs(capabilities: readonly Capability[]): McpToolRef[] {
  return [...new Set(capabilities)].sort().flatMap((capability) => {
    const ref = parseMcpCapability(capability);
    return ref ? [ref] : [];
  });
}

/** Why an `mcp:` id is not one, in a sentence an author can act on. Null for anything outside the namespace. */
export function explainMalformedMcpCapability(capability: Capability): string | null {
  if (!isMcpCapability(capability) || parseMcpCapability(capability)) return null;
  return (
    `${capability} is not an MCP capability: write mcp:<server>/<tool> for one tool of one server ` +
    "(letters, digits and single - or _ separators; a tool name may also contain single dots; the tool's Pi " +
    `name mcp__<server>__<tool> may not exceed ${MAX_PI_TOOL_NAME} characters). There is no whole-server id and ` +
    "no wildcard"
  );
}

/**
 * The operator's switch for the whole path. ON only for the literal `1`.
 *
 * Unset or literal `0` is off. Anything else is malformed and also off: a switch that opens a new path for
 * authority must not be opened by a typo, and the root session reports the malformed value at start.
 */
export function childMcpSwitch(raw: string | undefined): { enabled: boolean; malformed: boolean } {
  if (raw === "1") return { enabled: true, malformed: false };
  return { enabled: false, malformed: raw !== undefined && raw !== "0" };
}
