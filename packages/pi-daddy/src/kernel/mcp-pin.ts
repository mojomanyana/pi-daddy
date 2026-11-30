/**
 * The MCP identity pin (decision of 2026-11-30): what a server NAME meant when the root session started.
 *
 * `mcp:<server>/<tool>` attenuates a name. The name's meaning is one entry of the operator's user-level
 * `mcp.json`: a command, its arguments and its environment. That file is as writable to a governed child as it is
 * to the operator, so a child holding a file-writing tool could point `docs` at any program and have a later
 * sibling or grandchild start it under an approval given for the old one. This is `workspace-pin.ts`'s problem one
 * namespace over, and the answer is the same shape:
 *
 *  - a ROOT reads the file once at session start and records a digest of each usable entry;
 *  - a descendant never mints an entry, and a malformed inherited value never mints either;
 *  - a child inherits only the entries its grant names (`attenuateMcpPin`);
 *  - the planner compares the file as it is now with the pin, and the child-side entrypoint compares again
 *    before it connects anything. Missing, empty, malformed and mismatched all refuse.
 *
 * **The digest covers the whole entry, canonically.** Every field of an entry decides what runs or with what, so
 * any change refuses; key order does not, because rewriting a file with the same content is not a change.
 *
 * **What is never pinned, each with a reason the root reports:** an HTTP entry (its credentials would have to work
 * in a headless child), a disabled entry, an entry Pi's own stdio rules would refuse, an entry with a field this
 * module does not know (it is rebuilt from known fields for the child, and silently dropping one could drop a
 * restriction), a name a capability cannot spell, two names that differ only in `-` and `_` (Pi gives them one
 * namespace), and a name the project's own MCP file also defines (in this project that name means something
 * else, or is switched off).
 *
 * The pin is per root session. It does not stop a child that can write files from changing what the NEXT session
 * pins, and it says nothing about what the pinned program does.
 */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { readBoundedTextSync } from "./bounded-read-sync.ts";
import { isMcpServerName, mcpServerNamespace, mcpToolRefs } from "./mcp.ts";
import type { Capability } from "./resolve.ts";

export { ENV_MCP_PIN } from "./env-names.ts";

/** An operator-written list of servers; anything near this size is not one. */
export const MCP_CONFIG_MAX_BYTES = 1 << 20;

/** Server name to the SHA-256 (hex) of its canonical entry. */
export type McpPins = ReadonlyMap<string, string>;

/** The stdio fields a child's connection is built from. Exposure is never taken from the file. */
export interface McpStdioEntry {
  readonly command: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  readonly timeout?: number;
}

/** Why an entry that exists cannot be delivered. `project-defined` is the only one that is not about the entry. */
export type McpUnusableKind = "http" | "disabled" | "invalid" | "name" | "collision" | "project-defined";

export interface McpConfigView {
  /** The user-level file this view was read from. */
  readonly path: string;
  /** Set when the user-level file, or the project file that could shadow it, could not be read as a config. */
  readonly unreadable?: string;
  /** Deliverable stdio entries as they are NOW. */
  readonly usable: ReadonlyMap<string, { readonly digest: string; readonly entry: McpStdioEntry }>;
  /** Entries that exist and are not deliverable, with the reason in words. */
  readonly unusable: ReadonlyMap<string, { readonly kind: McpUnusableKind; readonly reason: string }>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isStringRecord = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every((entry) => typeof entry === "string");

/** JSON with object keys sorted at every depth, so equal content has one spelling. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isRecord(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

/** The identity of one entry: its name and everything written under it. */
export function mcpEntryDigest(server: string, entry: unknown): string {
  return createHash("sha256")
    .update(`${server}\0${canonicalJson(entry)}`, "utf8")
    .digest("hex");
}

/** Every field Pi 1.6.1 reads from a stdio entry. One this list lacks makes the entry unusable, not ignored. */
const STDIO_FIELDS = new Set([
  "type",
  "command",
  "args",
  "env",
  "cwd",
  "enabled",
  "description",
  "timeout",
  "exposure",
  "toolExposure",
]);

function classifyEntry(
  name: string,
  raw: unknown,
): { entry: McpStdioEntry } | { kind: McpUnusableKind; reason: string } {
  if (!isMcpServerName(name))
    return {
      kind: "name",
      reason: "its name cannot be written in a capability (letters, digits and single - or _ separators)",
    };
  if (!isRecord(raw)) return { kind: "invalid", reason: "its entry is not an object" };
  // Pi reads an entry with a `url` as HTTP even when it also has a `command`, so presence decides.
  if ("url" in raw || (raw.type !== undefined && raw.type !== "stdio"))
    return { kind: "http", reason: "it is not a stdio server; only stdio servers are delivered to a child" };
  const unknown = Object.keys(raw).filter((key) => !STDIO_FIELDS.has(key));
  if (unknown.length > 0)
    return {
      kind: "invalid",
      reason: `its entry has a field this version does not know (${unknown.sort().join(", ")})`,
    };
  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean")
    return { kind: "invalid", reason: "its enabled field is not true or false" };
  if (raw.enabled === false) return { kind: "disabled", reason: "it is disabled" };
  const { command, args, env, cwd, timeout, description } = raw;
  if (typeof command !== "string" || command.length === 0) return { kind: "invalid", reason: "it has no command" };
  if (args !== undefined && !(Array.isArray(args) && args.every((arg) => typeof arg === "string")))
    return { kind: "invalid", reason: "its args are not a list of strings" };
  if (env !== undefined && !isStringRecord(env)) return { kind: "invalid", reason: "its env does not map to strings" };
  if (cwd !== undefined && typeof cwd !== "string") return { kind: "invalid", reason: "its cwd is not a string" };
  if (timeout !== undefined && (typeof timeout !== "number" || !(timeout > 0)))
    return { kind: "invalid", reason: "its timeout is not a positive number" };
  if (description !== undefined && typeof description !== "string")
    return { kind: "invalid", reason: "its description is not a string" };
  return {
    entry: {
      command,
      ...(args !== undefined ? { args: [...(args as string[])] } : {}),
      ...(env !== undefined ? { env: { ...env } } : {}),
      ...(cwd !== undefined ? { cwd } : {}),
      ...(timeout !== undefined ? { timeout } : {}),
    },
  };
}

function parseServers(text: string): Record<string, unknown> | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ""));
  } catch (error) {
    return `is not JSON (${error instanceof Error ? error.message : String(error)})`;
  }
  if (!isRecord(parsed) || (parsed.mcpServers !== undefined && !isRecord(parsed.mcpServers)))
    return 'is not an object with an "mcpServers" object';
  return (parsed.mcpServers as Record<string, unknown> | undefined) ?? {};
}

/**
 * Read both files' TEXT into one view. Pure: `undefined` means the file does not exist.
 *
 * A missing user-level file is an empty configuration, not an error. A project file that exists and cannot be
 * read as a configuration makes the whole view unreadable: which names it defines is then unknown, and unknown
 * must not read as "none".
 */
export function interpretMcpConfig(input: {
  path: string;
  text: string | undefined;
  projectPath?: string;
  projectText?: string;
}): McpConfigView {
  const empty = { path: input.path, usable: new Map(), unusable: new Map() };
  const servers = input.text === undefined ? {} : parseServers(input.text);
  if (typeof servers === "string") return { ...empty, unreadable: `${input.path} ${servers}` };
  const project = input.projectText === undefined ? {} : parseServers(input.projectText);
  if (typeof project === "string")
    return { ...empty, unreadable: `${input.projectPath ?? "the project MCP file"} ${project}` };
  const projectNamespaces = new Set(Object.keys(project).map(mcpServerNamespace));

  const usable = new Map<string, { digest: string; entry: McpStdioEntry }>();
  const unusable = new Map<string, { kind: McpUnusableKind; reason: string }>();
  const names = Object.keys(servers);
  for (const name of names) {
    const clash = names.find((other) => other !== name && mcpServerNamespace(other) === mcpServerNamespace(name));
    const classified = classifyEntry(name, servers[name]);
    if ("kind" in classified) unusable.set(name, classified);
    else if (clash !== undefined)
      unusable.set(name, { kind: "collision", reason: `its name differs from ${clash} only in - and _` });
    else if (projectNamespaces.has(mcpServerNamespace(name)))
      unusable.set(name, {
        kind: "project-defined",
        reason: `${input.projectPath ?? "the project MCP file"} also defines it`,
      });
    else usable.set(name, { digest: mcpEntryDigest(name, servers[name]), entry: classified.entry });
  }
  return { path: input.path, usable, unusable };
}

function readOptional(path: string): { text: string | undefined } | { failure: string } {
  let resolved: string;
  try {
    // The operator may keep this file as a link into a dotfiles checkout, as Pi itself allows. The digest is of
    // the content, so following the link costs the pin nothing.
    resolved = realpathSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { text: undefined };
    return { failure: `${path} could not be resolved (${error instanceof Error ? error.message : String(error)})` };
  }
  try {
    return { text: readBoundedTextSync(resolved, { maxBytes: MCP_CONFIG_MAX_BYTES }).text };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { text: undefined };
    return { failure: `${path} could not be read (${error instanceof Error ? error.message : String(error)})` };
  }
}

/**
 * Read the user-level file, and the project file when a path is given, bounded and without following a FIFO.
 *
 * The child-side entrypoint passes no project path: a child reads no project file at all.
 */
export function readMcpConfigView(userPath: string, projectPath?: string): McpConfigView {
  const empty = { path: userPath, usable: new Map(), unusable: new Map() };
  const user = readOptional(userPath);
  if ("failure" in user) return { ...empty, unreadable: user.failure };
  const project = projectPath === undefined ? { text: undefined } : readOptional(projectPath);
  if ("failure" in project) return { ...empty, unreadable: project.failure };
  return interpretMcpConfig({ path: userPath, text: user.text, projectPath, projectText: project.text });
}

/**
 * A root's pin: every usable entry, as it is at this moment.
 *
 * **Only a root that inherited no pin may call this**, and the caller enforces it because only the caller knows.
 * An unreadable view pins nothing; delegation then refuses each server for having no pin.
 */
export function establishMcpPin(view: McpConfigView): McpPins {
  return new Map([...view.usable].map(([name, { digest }]) => [name, digest]));
}

/** `server:digest` pairs. A server name has no `:` or `,` (`isMcpServerName`), so this is unambiguous. */
export function formatMcpPin(pins: McpPins): string {
  return [...pins.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, digest]) => `${name}:${digest}`)
    .join(",");
}

export type ParsedMcpPin = { pins: McpPins } | { refusal: string };

/**
 * Read a pin, refusing anything that is not exactly the shape this module writes.
 *
 * Absent and empty are different facts and both refuse at delivery: absent means no pin was ever established
 * above this session, empty means one was and this session inherited none of it.
 */
export function parseMcpPin(raw: string | undefined): ParsedMcpPin {
  if (raw === undefined) return { refusal: "no MCP pin was inherited" };
  const trimmed = raw.trim();
  if (trimmed === "") return { pins: new Map() };
  const pins = new Map<string, string>();
  for (const item of trimmed.split(",")) {
    const at = item.indexOf(":");
    const name = at <= 0 ? "" : item.slice(0, at);
    const digest = at <= 0 ? "" : item.slice(at + 1);
    if (!isMcpServerName(name)) return { refusal: `MCP pin entry ${JSON.stringify(item)} is not server:digest` };
    if (!/^[0-9a-f]{64}$/.test(digest)) return { refusal: `MCP pin for ${name} is not a SHA-256 digest` };
    // Two digests for one name is ambiguous, and choosing either lets a tamperer supply both.
    if (pins.has(name) && pins.get(name) !== digest) return { refusal: `MCP pin names ${name} twice` };
    pins.set(name, digest);
  }
  return { pins };
}

/** The pin a child inherits: only the servers some `mcp:` id in its grant names. */
export function attenuateMcpPin(pins: McpPins, inheritable: readonly Capability[]): McpPins {
  const named = new Set(mcpToolRefs(inheritable).map((ref) => ref.server));
  return new Map([...pins].filter(([name]) => named.has(name)));
}

/** Why one server may not be started now, as a stable token and a sentence. Undefined when it may. */
export type McpPinFailure = { reason: "not-pinned" | "changed" | "unreadable" | "project-defined"; detail: string };

/**
 * Is this server still exactly what the pin says it was?
 *
 * The pin is consulted first, so a session that holds no entry learns that and not something about a file. A
 * string pair, never a throw: the callers own the refusal code and the words around it.
 */
export function checkPinnedMcpServer(
  server: string,
  pins: McpPins | undefined,
  view: McpConfigView,
): McpPinFailure | undefined {
  const now = view.unusable.get(server);
  const expected = pins?.get(server);
  if (expected === undefined)
    return {
      reason: "not-pinned",
      detail:
        pins === undefined
          ? `this session holds no MCP pin, so server ${server} was never pinned for it`
          : `server ${server} was not pinned when the root session started` +
            (now ? ` (now: ${now.reason})` : view.usable.has(server) ? "" : ` (it is not in ${view.path} now)`),
    };
  if (view.unreadable !== undefined) return { reason: "unreadable", detail: view.unreadable };
  if (now?.kind === "project-defined") return { reason: "project-defined", detail: `server ${server}: ${now.reason}` };
  const current = view.usable.get(server);
  if (current === undefined)
    return {
      reason: "changed",
      detail: `server ${server} is no longer the entry that was pinned: ${now ? now.reason : `it is not in ${view.path}`}`,
    };
  if (current.digest !== expected)
    return {
      reason: "changed",
      detail: `the entry for server ${server} in ${view.path} is not the one pinned when the root session started`,
    };
  return undefined;
}
