/**
 * What a finished session left behind: its final message, what it used, and whether a review signed it off.
 *
 * Three records are read, each for what only it holds:
 *   the JSON event stream   the root's own model calls and their usage, the tools it called
 *   the session file        the final-review entries pi-daddy appends, and the final message as a fallback
 *   the governance ledger   each child's own model usage and the model it ran
 *
 * A quantity nobody recorded is the string "unknown". It is never 0, and a sum that includes an unknown is
 * unknown; what was seen is kept separately as a lower bound.
 */
import { existsSync, readFileSync } from "node:fs";

export const UNKNOWN = "unknown";
/** Tools that start governed children; their model usage is in the ledger. */
const DELEGATION_TOOLS = new Set(["delegate", "delegate_all", "delegate_chain", "delegate_tournament"]);
/**
 * Tools that call a model inside the root process and report no usage anywhere: quick_review runs in-process
 * (extensions/tournament.ts returns content and details, no usage), and a tournament's cold judge is one more
 * such call. A session that used either has an unknown total.
 */
const UNMETERED_TOOLS = new Set(["quick_review", "delegate_tournament"]);

const finite = (value) => typeof value === "number" && Number.isFinite(value);
const add = (a, b) => (a === UNKNOWN || b === UNKNOWN ? UNKNOWN : a + b);

/**
 * One model usage record, as Pi writes it on an assistant message and pi-daddy on a child's lifecycle record.
 * All-zero token counts mean the provider reported nothing (the ledger normalises them the same way), and a zero
 * cost without a provider's own figure means the catalog had no price. Neither is a measurement of zero.
 */
export function readUsage(usage) {
  if (!usage || typeof usage !== "object") return { tokens: UNKNOWN, costUsd: UNKNOWN };
  const summed = [usage.input, usage.output, usage.cacheRead, usage.cacheWrite].filter(finite);
  const total =
    finite(usage.totalTokens) && usage.totalTokens > 0 ? usage.totalTokens : summed.reduce((a, b) => a + b, 0);
  const tokens = total > 0 ? total : UNKNOWN;
  const cost = usage.cost?.total;
  const billed = usage.cost?.totalFromProvider === true;
  const costUsd = finite(cost) && cost >= 0 && (cost > 0 || billed) ? cost : UNKNOWN;
  return { tokens, costUsd };
}

const textOf = (message) =>
  (Array.isArray(message?.content) ? message.content : [])
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
    .trim();

/** Feed it Pi's `--mode json` output a line at a time. Lines that are not JSON events are ignored. */
export function createEventReader() {
  const state = {
    assistantMessages: 0,
    finalText: "",
    lastStopReason: null,
    lastError: null,
    settled: false,
    tools: {},
    tokens: 0,
    costUsd: 0,
    tokensMissing: 0,
    costMissing: 0,
  };
  return {
    line(line) {
      if (!line.trimStart().startsWith("{")) return;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (event.type === "agent_settled") state.settled = true;
      if (event.type === "tool_execution_start" && typeof event.toolName === "string") {
        state.tools[event.toolName] = (state.tools[event.toolName] ?? 0) + 1;
      }
      if (event.type !== "message_end" || event.message?.role !== "assistant") return;
      state.assistantMessages++;
      state.lastStopReason = event.message.stopReason ?? null;
      state.lastError = event.message.stopReason === "error" ? String(event.message.errorMessage ?? "") : null;
      const text = textOf(event.message);
      if (text) state.finalText = text;
      const usage = readUsage(event.message.usage);
      if (usage.tokens === UNKNOWN) state.tokensMissing++;
      else state.tokens += usage.tokens;
      if (usage.costUsd === UNKNOWN) state.costMissing++;
      else state.costUsd += usage.costUsd;
    },
    result() {
      const none = state.assistantMessages === 0;
      return {
        assistantMessages: state.assistantMessages,
        finalText: state.finalText,
        lastStopReason: state.lastStopReason,
        lastError: state.lastError,
        settled: state.settled,
        tools: { ...state.tools },
        root: {
          tokens: none || state.tokensMissing ? UNKNOWN : state.tokens,
          costUsd: none || state.costMissing ? UNKNOWN : state.costUsd,
          seenTokens: state.tokens,
          seenCostUsd: state.costUsd,
        },
      };
    },
  };
}

function jsonLines(path) {
  const entries = [];
  let unreadable = 0;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      unreadable++;
    }
  }
  return { entries, unreadable };
}

/** The session file after the run. The review entries are the ones extensions/final-review.ts appends. */
export function readSession(path) {
  if (!path || !existsSync(path))
    return { present: false, entries: 0, finalText: "", finalReviewPassed: false, finalReviewBlocked: false };
  const { entries } = jsonLines(path);
  let finalText = "";
  for (const entry of entries) {
    if (entry?.type === "message" && entry.message?.role === "assistant")
      finalText = textOf(entry.message) || finalText;
  }
  return {
    present: true,
    entries: entries.length,
    finalText,
    finalReviewPassed: entries.some((e) => e?.type === "custom" && e.customType === "pi-daddy-final-review-passed"),
    finalReviewBlocked: entries.some(
      (e) => e?.type === "custom_message" && e.customType === "pi-daddy-final-review-blocked",
    ),
  };
}

/**
 * Children recorded in the governance ledger (contracts/ledger-record/v1): one `child_lifecycle` body per state
 * change, the terminal one carrying `usage` or `usageUnavailable`. Each child's usage is its own model calls, so
 * adding children to the root's own calls counts every call once.
 */
export function readLedger(path) {
  if (!path || !existsSync(path)) return { present: false, damaged: false, children: [] };
  const { entries, unreadable } = jsonLines(path);
  const children = new Map();
  for (const raw of entries) {
    const body = raw?.body && typeof raw.body === "object" ? raw.body : raw;
    if (body?.event !== "child_lifecycle" || typeof body.executionId !== "string") continue;
    const child = children.get(body.executionId) ?? {
      executionId: body.executionId,
      terminal: false,
      usage: null,
      model: null,
    };
    if (body.state === "completed" || body.state === "failed") {
      child.terminal = true;
      child.usage = body.usage ?? null;
      const model = body.resolvedModel;
      if (model?.modelId) child.model = model.provider ? `${model.provider}/${model.modelId}` : model.modelId;
    }
    children.set(body.executionId, child);
  }
  return { present: true, damaged: unreadable > 0, children: [...children.values()] };
}

/** Put the three records together for one session. `ecosystem` is false for plain Pi, which cannot delegate. */
export function sessionUsage({ events, ledger, ecosystem }) {
  const root = { tokens: events.root.tokens, costUsd: events.root.costUsd };
  const delegations = Object.entries(events.tools)
    .filter(([name]) => DELEGATION_TOOLS.has(name))
    .reduce((sum, [, count]) => sum + count, 0);
  const unmetered = Object.keys(events.tools)
    .filter((name) => UNMETERED_TOOLS.has(name))
    .sort();

  let children;
  if (!ecosystem) {
    children = { state: "not-applicable", recorded: 0, tokens: 0, costUsd: 0 };
  } else {
    const usages = ledger.children.map((child) => (child.terminal ? readUsage(child.usage) : readUsage(null)));
    const known = (field) => usages.every((usage) => usage[field] !== UNKNOWN);
    const sum = (field) =>
      usages.reduce((total, usage) => (usage[field] === UNKNOWN ? total : total + usage[field]), 0);
    const missingLedger = !ledger.present && delegations > 0;
    const state =
      missingLedger || ledger.damaged
        ? "unavailable"
        : usages.length === 0
          ? "none-recorded"
          : known("tokens")
            ? "complete"
            : "partial";
    const unreadable = missingLedger || ledger.damaged;
    children = {
      state,
      recorded: usages.length,
      tokens: unreadable || !known("tokens") ? UNKNOWN : sum("tokens"),
      costUsd: unreadable || !known("costUsd") ? UNKNOWN : sum("costUsd"),
      seenTokens: sum("tokens"),
      seenCostUsd: sum("costUsd"),
    };
  }
  const metered = unmetered.length === 0;
  return {
    root,
    children: {
      state: children.state,
      recorded: children.recorded,
      tokens: children.tokens,
      costUsd: children.costUsd,
    },
    unmetered,
    total: {
      tokens: metered ? add(root.tokens, children.tokens) : UNKNOWN,
      costUsd: metered ? add(root.costUsd, children.costUsd) : UNKNOWN,
    },
    /** Lower bounds: everything that was recorded, whether or not the total is known. */
    seen: {
      tokens: events.root.seenTokens + (children.seenTokens ?? 0),
      costUsd: events.root.seenCostUsd + (children.seenCostUsd ?? 0),
    },
    childModels: [...new Set(ledger.children.map((child) => child.model).filter(Boolean))].sort(),
  };
}

/**
 * How the session itself ended, before anyone looks at the work.
 *   launch-failed   the command could not be started
 *   no-answer       it ended without a single model answer: Pi failed to start properly, or the credential did
 *   provider-error  the last model request failed (Pi's JSON mode exits 0 on these)
 *   timed-out       the time limit stopped it; what is in the workspace is still judged
 *   completed       it ran to its own end (a blocked final review also ends here, with a nonzero status)
 * The first three are failures of the run, not of the work, and are never scored.
 */
export const UNSCORED_OUTCOMES = ["launch-failed", "no-answer", "provider-error"];

export function sessionOutcome({ process, events }) {
  if (process.spawnError) return "launch-failed";
  if (process.timedOut) return "timed-out";
  if (events.assistantMessages === 0) return "no-answer";
  if (events.lastStopReason === "error") return "provider-error";
  return "completed";
}
