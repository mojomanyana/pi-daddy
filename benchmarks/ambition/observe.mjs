/**
 * What a finished session left behind: its final message, what it used, and whether a review signed it off.
 *
 * Three records are read, each for what only it holds:
 *   the JSON event stream   the root's own model calls and their usage, the tools it called
 *   the session file        the final-review entries pi-daddy appends, the usage of model calls pi-daddy makes
 *                           itself (`pi-daddy:model-usage:v1`), and the final message as a fallback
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
 * Tools that call a model inside the root process, outside the root's own turns: quick_review runs in-process, and a
 * tournament runs each candidate as its own `pi` process and may ask a judge. Since pi-daddy's decision of
 * 2026-12-01 each such call is recorded in the session file (`extensions/model-usage.ts`); an execution is counted
 * only when its `tool` entry says how many calls it made and every one of them is there. An older pi-daddy writes
 * none, so a session that used either tool has an unknown total, as before.
 */
const METERED_TOOLS = new Set(["quick_review", "delegate_tournament"]);
/** The session entry pi-daddy writes for each model call it makes itself (extensions/model-usage.ts). */
export const MODEL_USAGE_ENTRY = "pi-daddy:model-usage:v1";

const finite = (value) => typeof value === "number" && Number.isFinite(value);
const add = (a, b) => (a === UNKNOWN || b === UNKNOWN ? UNKNOWN : a + b);
/** The label a record that names no model is counted under. It is a name for "not recorded", not a model. */
export const MODEL_NOT_RECORDED = "model not recorded";
const modelLabel = (provider, id) =>
  typeof id === "string" && id
    ? typeof provider === "string" && provider
      ? `${provider}/${id}`
      : id
    : MODEL_NOT_RECORDED;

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
    toolCalls: [],
    tokens: 0,
    costUsd: 0,
    tokensMissing: 0,
    costMissing: 0,
    // The root's own calls by the model that answered them, as Pi names it on each assistant message.
    models: new Map(),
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
        state.toolCalls.push({ toolName: event.toolName, toolCallId: event.toolCallId ?? null });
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
      const model = modelLabel(event.message.provider, event.message.model);
      state.models.set(model, [...(state.models.get(model) ?? []), usage]);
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
        toolCalls: state.toolCalls.map((call) => ({ ...call })),
        root: {
          tokens: none || state.tokensMissing ? UNKNOWN : state.tokens,
          costUsd: none || state.costMissing ? UNKNOWN : state.costUsd,
          seenTokens: state.tokens,
          seenCostUsd: state.costUsd,
        },
        rootByModel: [...state.models].map(([model, usages]) => ({ model, usages })),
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

/**
 * The model calls pi-daddy made itself, from its `pi-daddy:model-usage:v1` entries: each ended call with its usage
 * (or why it has none), the calls that started and never ended, and each metered tool execution's own count.
 */
export function readModelUsage(entries) {
  const calls = new Map();
  const tools = new Map();
  for (const entry of entries) {
    if (entry?.type !== "custom" || entry.customType !== MODEL_USAGE_ENTRY) continue;
    const data = entry.data && typeof entry.data === "object" ? entry.data : {};
    const toolCallId = typeof data.toolCallId === "string" ? data.toolCallId : null;
    if (data.kind === "tool" && toolCallId) {
      tools.set(toolCallId, {
        toolName: String(data.toolName),
        calls: Number.isSafeInteger(data.calls) ? data.calls : -1,
      });
      continue;
    }
    if ((data.kind !== "started" && data.kind !== "call") || typeof data.call !== "string") continue;
    const call = calls.get(data.call) ?? { purpose: String(data.purpose ?? "unknown"), toolCallId, ended: false };
    if (data.kind === "call") {
      call.ended = true;
      call.model = typeof data.model === "string" ? data.model : null;
      call.usage = data.usage ?? null;
      call.unavailable = typeof data.usageUnavailable === "string" ? data.usageUnavailable : null;
    }
    calls.set(data.call, call);
  }
  return { calls: [...calls.values()], tools: Object.fromEntries(tools) };
}

/**
 * The session file after the run. The review entries are the ones extensions/final-review.ts and
 * extensions/review-deadline.ts append.
 */
export function readSession(path) {
  if (!path || !existsSync(path))
    return {
      present: false,
      entries: 0,
      finalText: "",
      finalReviewPassed: false,
      finalReviewBlocked: false,
      coldReviewsUnavailable: 0,
      modelUsage: { calls: [], tools: {} },
      contract: null,
      health: null,
      quality: readQuality([]),
      profile: null,
      signoff: null,
    };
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
    // An automatic cold or escalation review that started and gave no verdict (extensions/review-deadline.ts,
    // pi-daddy's decision of 2026-12-02). Older pi-daddy wrote nothing, so zero there means not recorded.
    coldReviewsUnavailable: entries.filter(
      (e) => e?.type === "custom" && e.customType === "pi-daddy-cold-review-unavailable",
    ).length,
    modelUsage: readModelUsage(entries),
    ...readContractAndHealth(entries),
    quality: readQuality(entries),
    profile: readProfile(entries),
    signoff: readSignoffFollowUp(entries),
  };
}

/**
 * What the worker did with its sign-off reviews, from the transcript: each verdict a `delegate` result opened with,
 * in order, and whether any `edit` or `write` call followed the first FAIL. Null when no result carried a verdict.
 * A worker that changes nothing after a FAIL has not acted on the blockers (the quality smoke run of 2026-12-06:
 * 4 of 4 Standard sessions; pi-daddy's `fixfirst` feature is aimed at it).
 */
export function readSignoffFollowUp(entries) {
  const verdicts = [];
  let firstFail = -1;
  let changedAfterFirstFail = false;
  for (const entry of entries) {
    const message = entry?.type === "message" ? entry.message : null;
    if (!message || !Array.isArray(message.content)) continue;
    if (message.role === "toolResult" && message.toolName === "delegate") {
      // Markdown titles above the verdict line and marks on it are passed over, as pi-daddy does since 2026-12-07.
      const opening = textOf(message)
        .replace(/^(?:\s*#{1,6}\s+(?!\W*VERDICT:)[^\n]*\n){0,2}/, "")
        .replace(/^\s*(?:#{1,6}\s+)?[*_`]*/, "");
      const verdict = /^VERDICT:[*_`]*\s*(PASS|FAIL|UNVERIFIED)\b/.exec(opening)?.[1];
      if (!verdict) continue;
      if (verdict === "FAIL" && firstFail < 0) firstFail = verdicts.length;
      verdicts.push(verdict);
    } else if (message.role === "assistant" && firstFail >= 0) {
      if (message.content.some((part) => part?.type === "toolCall" && (part.name === "edit" || part.name === "write")))
        changedAfterFirstFail = true;
    }
  }
  if (!verdicts.length) return null;
  return { verdicts, changedAfterFirstFail: firstFail < 0 ? null : changedAfterFirstFail };
}

/**
 * The decision model's reading of the request, as pi-daddy's `profile` feature records it beside what the harness
 * did (one `pi-daddy-request-profile` entry per request; the last one is kept). It steers nothing. Anything
 * malformed becomes null, an empty list or zero; an unknown harness action reads as "settled". Null when the
 * session has no such entry.
 */
const PROFILE_KINDS = ["change", "answer", "review", "plan", "abstain"];
const PROFILE_SIZES = ["small", "medium", "large", "abstain"];
const PROFILE_REPLIES = ["finished", "partial", "question", "announcement", "abstain"];
const PROFILE_HARNESS = ["sent-on", "continued", "settled"];
export function readProfile(entries) {
  let data = null;
  for (const entry of entries)
    if (
      entry?.type === "custom" &&
      entry.customType === "pi-daddy-request-profile" &&
      entry.data &&
      typeof entry.data === "object"
    )
      data = entry.data;
  if (!data) return null;
  const probability = (value) => (finite(value) && value >= 0 && value <= 1 ? value : null);
  const oneOf = (list, value) => (list.includes(value) ? value : null);
  const natural = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
  const milliseconds = (value) => (finite(value) && value >= 0 ? value : null);
  const facts = data.facts && typeof data.facts === "object" ? data.facts : {};
  const ms = data.ms && typeof data.ms === "object" ? data.ms : {};
  return {
    v: 1,
    model: typeof data.model === "string" && data.model ? data.model : null,
    threshold: probability(data.threshold),
    kind: oneOf(PROFILE_KINDS, data.kind),
    size: oneOf(PROFILE_SIZES, data.size),
    clauses: Array.isArray(data.clauses) ? data.clauses.map(probability) : [],
    boundaries: (Array.isArray(data.boundaries) ? data.boundaries : []).map((boundary) => ({
      reply: oneOf(PROFILE_REPLIES, boundary?.reply),
      review: probability(boundary?.review),
      harness: PROFILE_HARNESS.includes(boundary?.harness) ? boundary.harness : "settled",
    })),
    facts: {
      edits: natural(facts.edits),
      runs: natural(facts.runs),
      statedSize: oneOf(["small", "medium", "large"], facts.statedSize),
      clauseCount: natural(facts.clauseCount),
    },
    unavailable: Array.isArray(data.unavailable) ? data.unavailable.filter((name) => typeof name === "string") : [],
    ms: { opening: milliseconds(ms.opening), clauses: milliseconds(ms.clauses), boundary: milliseconds(ms.boundary) },
  };
}

/**
 * What pi-daddy's quality features left in the session (extensions/quality.ts, decision of 2026-12-06): how often a
 * request was held for the requirements check, whether a workspace brief and planning advice were given, how many
 * tool results carry an edit-check note, and the last recorded acceptance run. All zero or null when none was on.
 */
export const QUALITY_MARKS = {
  brief: "=== WORKSPACE (",
  oracle: "Planning check of the request's requirements",
  editNote: "[pi-daddy edit check]",
};
export function readQuality(entries) {
  const quality = { requirementsChecks: 0, brief: false, oracle: false, editNotes: 0, acceptance: null };
  for (const entry of entries) {
    if (entry?.type === "custom_message" && entry.customType === "pi-daddy-requirements-check")
      quality.requirementsChecks++;
    if (entry?.type === "custom_message" && entry.customType === "pi-daddy-request-brief") {
      const text = typeof entry.content === "string" ? entry.content : "";
      if (text.includes(QUALITY_MARKS.brief)) quality.brief = true;
      if (text.includes(QUALITY_MARKS.oracle)) quality.oracle = true;
    }
    if (entry?.type === "message" && entry.message?.role === "toolResult")
      if (textOf(entry.message).includes(QUALITY_MARKS.editNote)) quality.editNotes++;
    if (entry?.type === "custom" && entry.customType === "pi-daddy-acceptance" && entry.data) {
      const number = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
      quality.acceptance = {
        ran: entry.data.ran === true,
        intact: entry.data.intact !== false,
        broken: typeof entry.data.broken === "string",
        checks: number(entry.data.checks),
        passed: number(entry.data.passed),
        failed: number(entry.data.failed),
        skipped: number(entry.data.skipped),
      };
    }
  }
  return quality;
}

/**
 * The request's contract and health as pi-daddy recorded them (extensions/request-contract.ts and
 * request-health.ts, decisions of 2026-12-05): the last version of the `Done when:` lines, and the last request's
 * health record with its flags and its judgement of the contract. An older pi-daddy wrote neither: null.
 */
export function readContractAndHealth(entries) {
  let contract = null;
  let health = null;
  for (const entry of entries) {
    if (entry?.type !== "custom" || !entry.data || typeof entry.data !== "object") continue;
    if (entry.customType === "pi-daddy-contract" && Array.isArray(entry.data.lines))
      contract = {
        source: String(entry.data.source),
        version: Number(entry.data.version),
        lines: entry.data.lines.length,
      };
    if (entry.customType === "pi-daddy-request-health")
      health = {
        flags: Array.isArray(entry.data.flags) ? entry.data.flags.map(String) : [],
        contract: entry.data.contract && typeof entry.data.contract === "object" ? entry.data.contract : null,
        line: typeof entry.data.line === "string" ? entry.data.line : null,
      };
  }
  return { contract, health };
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
  // The definition each execution was started as, from its `capability_decision` record (`agentType`).
  const agents = new Map();
  for (const raw of entries) {
    const body = raw?.body && typeof raw.body === "object" ? raw.body : raw;
    if (body?.event === "capability_decision" && typeof body.executionId === "string" && body.agentType)
      agents.set(body.executionId, String(body.agentType));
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
  return {
    present: true,
    damaged: unreadable > 0,
    children: [...children.values()].map((child) => ({ ...child, agent: agents.get(child.executionId) ?? null })),
  };
}

/**
 * The calls pi-daddy made itself, added up, and what about them is not known. A call is unmetered when it ended
 * without usage or never ended (its purpose is named); a metered tool's execution is unmetered when its `tool` entry
 * is missing or counts calls that are not all there (the tool is named). Each tool execution is matched by its call id.
 */
export function extensionUsage({ events, modelUsage = { calls: [], tools: {} } }) {
  const unmetered = new Set();
  const usages = [];
  for (const call of modelUsage.calls) {
    const usage = call.ended && !call.unavailable ? readUsage(call.usage) : { tokens: UNKNOWN, costUsd: UNKNOWN };
    if (!call.ended || call.unavailable || usage.tokens === UNKNOWN) unmetered.add(call.purpose);
    // A stopped candidate's usage is a lower bound: seen, never part of a known total.
    usages.push({ usage, seen: readUsage(call.usage) });
  }
  for (const { toolName, toolCallId } of events.toolCalls ?? []) {
    if (!METERED_TOOLS.has(toolName)) continue;
    const closed = toolCallId ? modelUsage.tools[toolCallId] : undefined;
    const made = modelUsage.calls.filter((call) => call.toolCallId === toolCallId).length;
    if (!closed || closed.calls !== made) unmetered.add(toolName);
  }
  // A tool counted only by name (an event stream without call ids) cannot be matched to its records.
  for (const [name, count] of Object.entries(events.tools ?? {}))
    if (METERED_TOOLS.has(name) && (events.toolCalls ?? []).filter((c) => c.toolName === name).length < count)
      unmetered.add(name);
  const field = (name) =>
    usages.some(({ usage }) => usage[name] === UNKNOWN)
      ? UNKNOWN
      : usages.reduce((sum, { usage }) => sum + usage[name], 0);
  const seen = (name) => usages.reduce((sum, { seen }) => (seen[name] === UNKNOWN ? sum : sum + seen[name]), 0);
  const byPurpose = {};
  for (const call of modelUsage.calls) byPurpose[call.purpose] = (byPurpose[call.purpose] ?? 0) + 1;
  return {
    calls: modelUsage.calls.length,
    byPurpose,
    tokens: field("tokens"),
    costUsd: field("costUsd"),
    seenTokens: seen("tokens"),
    seenCostUsd: seen("costUsd"),
    unmetered: [...unmetered].sort(),
  };
}

/** The governed definition a final sign-off runs as, and the purposes of the reviews pi-daddy runs itself. */
const REVIEW_CHILD = "review";
const OWN_REVIEWS = new Set(["cold-review", "escalation-review"]);

/**
 * Every usage record of a session under the model it names: the root's assistant messages, each child's ledger
 * record and each call pi-daddy made itself. Each record's cost is the figure Pi computed for that record's own
 * model, so models with different prices add up to the right total, and a model whose records include one
 * without a known figure has an unknown figure itself. A label is what the record says: for a root message and
 * for a call pi-daddy made, the model that answered; for a child, the model pi-daddy started it on. What left no
 * record of its model (a call that never ended, a metered tool without its record) is counted under
 * MODEL_NOT_RECORDED with an unknown figure, so the labelled figures are never read as the whole.
 */
function usageByModel({ events, ledger, ecosystem, modelUsage, unmetered }) {
  // A metered tool that ran without its record made calls nobody recorded, on a model nobody recorded.
  const records = unmetered
    .filter((name) => METERED_TOOLS.has(name))
    .map(() => ({ model: MODEL_NOT_RECORDED, usage: readUsage(null) }));
  for (const { model, usages } of events.rootByModel ?? []) for (const usage of usages) records.push({ model, usage });
  if (ecosystem) {
    for (const child of ledger.children)
      records.push({ model: child.model ?? MODEL_NOT_RECORDED, usage: readUsage(child.terminal ? child.usage : null) });
  }
  for (const call of modelUsage.calls) {
    const usage = call.ended && !call.unavailable ? readUsage(call.usage) : readUsage(null);
    records.push({ model: call.model ?? MODEL_NOT_RECORDED, usage });
  }
  const byModel = {};
  for (const { model, usage } of records) {
    const entry = (byModel[model] ??= { records: 0, tokens: 0, costUsd: 0 });
    entry.records++;
    entry.tokens = add(entry.tokens, usage.tokens);
    entry.costUsd = add(entry.costUsd, usage.costUsd);
  }
  return byModel;
}

/**
 * Put the three records together for one session. `ecosystem` is false for plain Pi, which cannot delegate.
 * `session` is readSession's result; without it no call pi-daddy made itself is known, so a metered tool is unmetered.
 */
export function sessionUsage({ events, ledger, ecosystem, session }) {
  const root = { tokens: events.root.tokens, costUsd: events.root.costUsd };
  const delegations = Object.entries(events.tools)
    .filter(([name]) => DELEGATION_TOOLS.has(name))
    .reduce((sum, [, count]) => sum + count, 0);
  const extension = extensionUsage({ events, modelUsage: session?.modelUsage });
  const unmetered = extension.unmetered;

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
    /** Model calls pi-daddy made itself: the cold review, quick_review, a tournament's candidates and judge. */
    extension: {
      calls: extension.calls,
      byPurpose: extension.byPurpose,
      tokens: extension.tokens,
      costUsd: extension.costUsd,
    },
    unmetered,
    total: {
      tokens: metered ? add(add(root.tokens, children.tokens), extension.tokens) : UNKNOWN,
      costUsd: metered ? add(add(root.costUsd, children.costUsd), extension.costUsd) : UNKNOWN,
    },
    /** Lower bounds: everything that was recorded, whether or not the total is known. */
    seen: {
      tokens: events.root.seenTokens + (children.seenTokens ?? 0) + extension.seenTokens,
      costUsd: events.root.seenCostUsd + (children.seenCostUsd ?? 0) + extension.seenCostUsd,
    },
    childModels: [...new Set(ledger.children.map((child) => child.model).filter(Boolean))].sort(),
    byModel: usageByModel({
      events,
      ledger,
      ecosystem,
      modelUsage: session?.modelUsage ?? { calls: [], tools: {} },
      unmetered,
    }),
    /**
     * pi-daddy's independent checks and the model each ran on: the reviews it runs itself (the automatic cold
     * review, an escalation review) and every governed `review` child, which is what a final sign-off is.
     */
    reviews: [
      ...(session?.modelUsage?.calls ?? [])
        .filter((call) => OWN_REVIEWS.has(call.purpose))
        .map((call) => ({ kind: call.purpose, model: call.model ?? MODEL_NOT_RECORDED })),
      ...(ecosystem ? ledger.children : [])
        .filter((child) => child.agent === REVIEW_CHILD)
        .map((child) => ({ kind: "review-child", model: child.model ?? MODEL_NOT_RECORDED })),
    ],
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
