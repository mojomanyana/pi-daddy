/**
 * A time limit for shell commands that name none (AGENTS.md decision of 2026-12-07).
 *
 * Pi's `bash` and `powershell` tools take an optional `timeout` in seconds and have no default, so a command that
 * never returns holds the session until somebody interrupts it. What forced this: in the holdout run of 2026-12-06
 * four sessions, one in each pi-daddy arm, ran `npm test` on a test the worker had just written for a fake clock;
 * the command never returned and each session sat until the benchmark's 900 second limit. Nothing was lost but the
 * time, and outside a benchmark there is no such limit at all.
 *
 * So a call without a `timeout` is given one before it runs (Pi's `tool_call` hook may change `event.input`), in
 * every session pi-daddy is loaded in, children included. A call that names its own limit is left alone, whatever
 * the value: the limit is a default, not a ceiling. When a command runs into the default, the result says so and
 * what to do, because "timed out after 300 seconds" alone reads like the caller's own choice.
 * PI_DADDY_COMMAND_TIMEOUT sets the seconds; `0` or `off` removes the limit.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ENV_COMMAND_TIMEOUT } from "../src/kernel/env-names.ts";

export const DEFAULT_COMMAND_TIMEOUT_SEC = 300;
/** Pi's shell tools: both are built from one definition and share the `timeout` argument. */
const SHELL_TOOLS = new Set(["bash", "powershell"]);
const TRACKED_CALLS = 200;

/** Seconds a command may run when it names no limit of its own; undefined when the limit is off. */
export function commandTimeoutSec(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const raw = env[ENV_COMMAND_TIMEOUT]?.trim().toLowerCase();
  if (raw === undefined || raw === "") return DEFAULT_COMMAND_TIMEOUT_SEC;
  if (raw === "0" || raw === "off") return undefined;
  const seconds = Number(raw);
  // A value that is no number of seconds is a typing mistake, and the default is safer than no limit.
  return Number.isFinite(seconds) && seconds >= 1 ? Math.floor(seconds) : DEFAULT_COMMAND_TIMEOUT_SEC;
}

/** What the result of a command that ran into the default limit is told. */
export function commandLimitNote(seconds: number): string {
  return (
    `[pi-daddy] This command named no timeout, so it was stopped at the default limit of ${seconds} seconds. ` +
    "If it hung (a test that never finishes, a server or watcher that keeps running, a prompt waiting for input), " +
    "fix that and do not simply run it again. If it only needs longer, call it again with its own `timeout` in seconds."
  );
}

export function registerCommandLimit(pi: Pick<ExtensionAPI, "on">): void {
  /** Calls whose limit is the default, by id: only these get the note. */
  const defaulted = new Map<string, number>();

  pi.on("tool_call", (event) => {
    const seconds = commandTimeoutSec();
    const input = (event as { input?: unknown }).input as Record<string, unknown> | null | undefined;
    if (seconds === undefined || !SHELL_TOOLS.has(event.toolName) || !input || typeof input !== "object") return;
    if (input.timeout !== undefined && input.timeout !== null) return;
    input.timeout = seconds;
    // A call that is blocked afterwards never has a result; the oldest entries make room.
    if (defaulted.size >= TRACKED_CALLS) defaulted.delete(defaulted.keys().next().value as string);
    defaulted.set(String(event.toolCallId), seconds);
    return undefined;
  });

  // The hook's result type wants Pi's own content parts; this only appends one text part to those it was given.
  pi.on("tool_result", ((event: { toolCallId?: unknown; isError?: unknown; content?: unknown }) => {
    const id = String(event.toolCallId);
    const seconds = defaulted.get(id);
    if (seconds === undefined) return undefined;
    defaulted.delete(id);
    const parts = Array.isArray(event.content) ? event.content : [];
    const text = parts.map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n");
    if (event.isError !== true || !text.includes(`timed out after ${seconds} seconds`)) return undefined;
    return { content: [...parts, { type: "text", text: "\n" + commandLimitNote(seconds) }] };
  }) as never);
}
