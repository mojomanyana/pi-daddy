import type { ContextWithSystemEvent } from "@earendil-works/pi-coding-agent";
import { ENV_CONTEXT, ENV_WORKER_CONTEXT, ENV_REVIEW_FOCUS } from "../src/kernel/env-names.ts";

import { lookupOwner, lookupKey, lookupText, type LookupCounts } from "./lookup-stats.ts";

export const READ_GUIDANCE =
  "Reuse visible file text when current. Read again after possible changes or for verification. Prefer targeted line ranges and bounded command output.";
const firstPressure =
  "Context is growing. Reuse visible results, request narrow line ranges and filter long command output.";
const highPressure =
  "Context is nearly full. Preserve decisions, pending work and verification results concisely. Limit further output to what the next decision needs.";
const supported = new Set(["read", "bash", "grep", "find", "ls"]);
type Messages = ContextWithSystemEvent["messages"];
type Result = Extract<Messages[number], { role: "toolResult" }>;
type Operation = { name: string; key: string };
type Observation = {
  lookup?: "bookie" | "scout";
  repeated?: boolean;
  read: boolean;
  repeat: boolean;
  chars: number;
  omitted: number;
};
export interface ContextStats {
  bookie?: LookupCounts;
  scout?: LookupCounts;
  reads: number;
  repeatReads: number;
  repeatOthers: number;
  duplicateTokens: number;
  omittedTokens: number;
  input: number;
  cached: number;
  percent?: number;
}
export function contextLines(value: unknown): string[] | undefined {
  if (!value || typeof value !== "object") return;
  const s = value as ContextStats;
  if (
    ![s.reads, s.repeatReads, s.repeatOthers, s.duplicateTokens, s.omittedTokens, s.input, s.cached].every(
      (n) => amount(n) === n,
    )
  )
    return;
  const lookups: string[] = [];
  for (const name of ["bookie", "scout"] as const) {
    const stats = s[name];
    if (!stats) continue;
    const { calls, repeated, identical } = stats;
    if ([calls, repeated, identical].every((n) => amount(n) === n) && identical <= repeated && repeated <= calls)
      lookups.push(
        (name === "bookie" ? "Bookie" : "Scout") +
          " repeated requests " +
          repeated +
          "/" +
          calls +
          " · " +
          identical +
          " identical visible replies",
      );
  }
  const used = amount(s.percent);
  const pct = s.percent === undefined ? "unknown" : Math.min(100, used) + "%";
  const cache = s.input + s.cached ? Math.round((1000 * s.cached) / (s.input + s.cached)) / 10 + "%" : "—";
  return [
    "Context " + pct + (used >= 80 ? " · high" : used >= 60 ? " · growing" : "") + " · cache " + cache,
    "Fresh input " + s.input + " · cached " + s.cached,
    "Repeat reads " + s.repeatReads + "/" + s.reads + " · other repeats " + s.repeatOthers,
    "Est. duplicate tokens " + s.duplicateTokens + " · omitted " + s.omittedTokens,
    ...lookups,
  ];
}
const live = new WeakMap<object, ContextStats>();
export const currentEfficiency = (session: object) => live.get(session);
export function clearEfficiency(session: object) {
  live.delete(session);
}
export function efficiencyMode() {
  const value = process.env[ENV_CONTEXT];
  return value === undefined || value === "auto" ? "auto" : value === "observe" ? "observe" : "off";
}
export function allowReviewFocus(role: string | undefined, signOff: boolean) {
  return role === "review" && !signOff && efficiencyMode() === "auto" && process.env[ENV_REVIEW_FOCUS] === "1";
}
function amount(x: unknown) {
  return typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : 0;
}
function operation(name: string, args: Record<string, unknown>): Operation | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return;
  if (lookupOwner(name)) {
    const key = lookupKey(name, args);
    return key ? { name, key } : undefined;
  }
  if (!supported.has(name)) return;
  if (name === "read" && (typeof args.path !== "string" || !args.path)) return;
  if (name === "bash" && (typeof args.command !== "string" || !args.command)) return;
  const fields = Object.keys(args).sort();
  // Pi providers can emit explicit null for optional offset, limit or timeout.
  // Preserve it as part of the key, distinct from a numeric range or omitted field.
  if (
    fields.length > 16 ||
    fields.some((k) => {
      const v = args[k];
      return v !== null && typeof v !== "boolean" && typeof v !== "string" && !Number.isFinite(v);
    })
  )
    return;
  const key = JSON.stringify([name, ...fields.map((k) => [k, args[k]])]);
  if (key.length <= 8192) return { name, key };
}
function plain(m: Result) {
  if (
    m.isError ||
    (m.details != null && (typeof m.details !== "object" || Object.keys(m.details).length)) ||
    !Array.isArray(m.content) ||
    m.content.length !== 1 ||
    m.content[0]?.type !== "text"
  )
    return;
  const text = m.content[0].text;
  if (typeof text !== "string" || !text.length || text.length > 65536) return;
  if ("structuredContent" in m && m.structuredContent !== undefined && m.structuredContent !== text) return;
  return text;
}

// Pure projection on Pi's current view only. No path, body or hash survives a projection.
// A shortened result can only refer to an earlier, still visible full result.
export function projectContext(
  messages: Messages,
  windowSize: number,
  auto: boolean,
  observe: (id: string, o: Observation, index: number) => void,
) {
  const pending = new Map<string, Operation>();
  const visible = new Map<string, string>();
  let compactedAt = 0;
  let used = 0,
    level = 0;
  let out: Messages | undefined;
  for (const [index, m] of messages.entries()) {
    if (m.role === "compactionSummary" || m.role === "branchSummary") {
      pending.clear();
      visible.clear();
      // Pi keeps some earlier turns after a compaction summary. Their old window usage is stale.
      if (m.role === "compactionSummary") compactedAt = amount(m.timestamp);
      level = 0;
      used = 0;
      continue;
    }
    if (m.role === "assistant") {
      pending.clear();
      const usage = m.usage;
      used =
        compactedAt && amount(m.timestamp) <= compactedAt
          ? 0
          : amount(usage?.totalTokens) ||
            amount(usage?.input) + amount(usage?.cacheRead) + amount(usage?.cacheWrite) + amount(usage?.output);
      if (Array.isArray(m.content))
        for (const part of m.content) {
          if (part.type !== "toolCall" || !part.id) continue;
          const op = operation(part.name, part.arguments);
          if (op) pending.set(part.id, op);
        }
      continue;
    }
    if (m.role !== "toolResult") continue;
    const op = pending.get(m.toolCallId);
    pending.delete(m.toolCallId);
    if (!op || op.name !== m.toolName) continue;
    const owner = lookupOwner(op.name);
    if (owner) {
      const part = Array.isArray(m.content) && m.content.length === 1 ? m.content[0] : undefined;
      const text = m.isError === false && part?.type === "text" ? lookupText(op.name, part.text) : undefined;
      if (!text) visible.delete(op.key);
      else {
        observe(
          m.toolCallId,
          {
            lookup: owner,
            read: false,
            repeated: visible.has(op.key),
            repeat: visible.get(op.key) === text,
            chars: 0,
            omitted: 0,
          },
          index,
        );
        visible.set(op.key, text);
      }
      continue;
    }
    const text = plain(m);
    if (!text) {
      visible.delete(op.key);
      continue;
    }
    const read = op.name === "read";
    const repeat = visible.get(op.key) === text;
    visible.set(op.key, text);
    const pressure = windowSize > 0 ? used / windowSize : 0;
    let replacement = text;
    if (auto && repeat && text.length >= 512 && (read || pressure >= 0.6)) {
      replacement = read
        ? "[Read verified unchanged. Reuse the previous full result for this path and range.]"
        : "[Operation ran successfully. Its output exactly matches the earlier full result for these arguments.]";
    }
    // Anchor guidance to the producing call's measured usage, never to the newest
    // window estimate. Later turns cannot move the reminder into earlier history.
    const band = pressure >= 0.8 ? 2 : pressure >= 0.6 ? 1 : 0;
    if (auto && band > level) {
      replacement += "\n\n[Pi Daddy] " + (band === 2 ? highPressure : firstPressure);
      level = band;
    }
    observe(
      m.toolCallId,
      {
        read,
        repeat,
        chars: repeat ? text.length : 0,
        omitted: Math.max(0, text.length - replacement.length),
      },
      index,
    );
    if (replacement !== text) {
      out ??= messages.slice();
      const changed = {
        ...m,
        content: [{ type: "text" as const, text: replacement }],
      };
      if ("structuredContent" in changed) changed.structuredContent = replacement;
      out[index] = changed;
    }
  }
  return out;
}

// Only numeric summaries reach the side panel and session health record.
export function beginEfficiency(session: object, worker = false) {
  const parentMode = efficiencyMode();
  const mode = worker && parentMode === "auto" && process.env[ENV_WORKER_CONTEXT] !== "auto" ? "observe" : parentMode;
  clearEfficiency(session);
  if (mode === "off") return;
  const stats: ContextStats = {
    reads: 0,
    repeatReads: 0,
    repeatOthers: 0,
    duplicateTokens: 0,
    omittedTokens: 0,
    input: 0,
    cached: 0,
  };
  live.set(session, stats);
  const ids = new Set<string>();
  let duplicate = 0,
    omitted = 0;
  return {
    stats,
    auto: mode === "auto",
    started(id: string, name: string) {
      if (supported.has(name) || lookupOwner(name)) ids.add(id);
    },
    usage(
      usage: {
        input?: number;
        cacheRead?: number;
        cacheWrite?: number;
        output?: number;
        totalTokens?: number;
      },
      windowSize: number,
    ) {
      const fresh = amount(usage?.input) + amount(usage?.cacheWrite);
      stats.input += fresh;
      stats.cached += amount(usage?.cacheRead);
      const total = amount(usage?.totalTokens) || fresh + amount(usage?.cacheRead) + amount(usage?.output);
      if (windowSize > 0 && total > 0) stats.percent = Math.min(100, Math.round((total * 100) / windowSize));
    },
    project(messages: Messages, windowSize: number) {
      // Tool IDs can recur across turns. Do not charge a prior turn to the new request.
      const latest = new Map<string, number>();
      if (ids.size)
        for (const [i, m] of messages.entries()) {
          if (m.role === "toolResult" && ids.has(m.toolCallId)) latest.set(m.toolCallId, i);
        }
      const projected = projectContext(messages, windowSize, mode === "auto", (id, o, index) => {
        if (latest.get(id) !== index) return;
        if (o.lookup) {
          const counts = (stats[o.lookup] ??= { calls: 0, repeated: 0, identical: 0 });
          counts.calls++;
          if (o.repeated) counts.repeated++;
          if (o.repeat) counts.identical++;
          return;
        }
        if (o.read) stats.reads++;
        if (o.repeat) {
          if (o.read) stats.repeatReads++;
          else stats.repeatOthers++;
          duplicate += o.chars;
          omitted += o.omitted;
          stats.duplicateTokens = Math.ceil(duplicate / 4);
          stats.omittedTokens = Math.floor(omitted / 4);
        }
      });
      for (const id of latest.keys()) ids.delete(id);
      return projected;
    },
  };
}
