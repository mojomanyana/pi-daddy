/**
 * One line per request of the owning parent: what it cost and how its reviews went, read from the records pi-daddy
 * and Pi already write (AGENTS.md decision of 2026-12-05). It is recorded for every request, shown on the dashboard,
 * and put in the chat only when something is off.
 *
 * What forced it: the failures this project found in December were all silent. The automatic cold review (removed in
 * 2.0.0) timed out in five of five sessions with nothing said; a sign-off attempt was spent on a refused call; a
 * request ended after its first reply. Each was found by reading session files after a benchmark. The records were
 * there; nobody looked at them.
 *
 * Nothing here decides anything. The line is computed when the request has settled (`agent_settled`), after every
 * extension's settle hook, so a hook that continued the request is counted in it; a flag only adds a shown message.
 * Costs are what Pi and pi-daddy recorded, read as the benchmark reads them (benchmarks/ambition/observe.mjs): a
 * zero without the provider's own figure is no price, not a cost of zero. An unknown cost adds nothing, so the figure
 * is a lower bound when any part is unknown, and the line says so.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { WorkerReport } from "../src/executors/worker-metrics.ts";
import { workerLines } from "./worker-usage.ts";
import { contextLines, type ContextStats } from "./context-efficiency.ts";
import { countScout, type ScoutUsage } from "./scout-usage.ts";
import type { ContractSummary } from "./request-contract.ts";
import { MODEL_USAGE_ENTRY } from "../src/executors/child-usage.ts";
import { MODEL_SILENCE_ENTRY } from "./model-silence.ts";
import {
  FINAL_REVIEW_BLOCKED_MESSAGE,
  FINAL_REVIEW_PASSED_ENTRY,
  FINAL_REVIEW_UNCONFIRMED_MESSAGE,
} from "./review-records.ts";

/** Custom entry, every request of the owning parent: the health record. Not sent to the model. */
export const REQUEST_HEALTH_ENTRY = "pi-daddy-request-health";
/** Custom message, shown when the request settles with something off. */
export const REQUEST_HEALTH_MESSAGE = "pi-daddy-request-health-flag";
/** Event for the dashboard: the latest record. */
export const REQUEST_HEALTH_EVENT = "pi-daddy:request-health:v1";

/** Customs a request's health counts, named where they are written. */
const PLAN_NOT_STARTED = "pi-daddy-plan-not-started";
const VERIFY_NUDGE = "principal-verify-before-settle";
/** At or above these, a count is flagged. */
const REFUSALS_FLAGGED = 2;
const VERIFY_NUDGES_FLAGGED = 2;
const TOOL_ERRORS_FLAGGED = 5;

export interface RequestHealth {
  v: 1;
  wallMs: number;
  /** The user stopped the request: recorded, never flagged. */
  aborted?: true;
  /** Model calls of the session itself, and those pi-daddy made outside any tool. */
  modelCalls: number;
  daddyCalls: number;
  reportedTokens?: number;
  contextStats?: ContextStats;
  workers?: WorkerReport;
  scout?: ScoutUsage;
  /** Delegation calls that started children. */
  delegations: number;
  /** Recorded cost: the session's calls, tool results that report usage, pi-daddy's own calls. */
  costUsd: number;
  /** Some cost was not recorded, so `costUsd` is a lower bound. */
  costIncomplete: boolean;
  /** Verify reviews the gate counted (final-review.ts), and calls Daddy's limits refused. */
  reviews: { signoff: number; refused: number };
  outcome: "passed" | "blocked" | "unconfirmed" | "none";
  sentOn: number;
  verifyNudges: number;
  toolErrors: number;
  /** The user's own `Done when:` lines and the verify review's judgement of them (request-contract.ts). */
  contract?: ContractSummary;
  /** Model calls Daddy stopped because they sent nothing for the limit (model-silence.ts, 2026-12-10). */
  silenceStops?: number;
  flags: string[];
}

type Entry = {
  type?: string;
  customType?: string;
  data?: Record<string, unknown>;
  message?: {
    role?: string;
    toolName?: string;
    toolCallId?: string;
    nestedCalls?: { calls?: { id?: string; name?: string; status?: string }[] };
    isError?: boolean;
    details?: unknown;
    usage?: { totalTokens?: number; cost?: { total?: unknown } };
    content?: unknown;
  };
};

const cost = (usage: unknown): number | undefined => {
  const figure = (usage as { cost?: { total?: unknown; totalFromProvider?: unknown } } | undefined)?.cost;
  const total = figure?.total;
  if (typeof total !== "number" || !Number.isFinite(total) || total < 0) return undefined;
  return total > 0 || figure?.totalFromProvider === true ? total : undefined;
};
/** Daddy's own limits refuse a call with a reason that starts so (src/kernel/work-mode.ts, review-budget.ts). */
const REFUSAL = /^\s*[a-z_]+ did not run:/;
const text = (content: unknown): string =>
  (Array.isArray(content) ? content : [])
    .map((part: { text?: unknown }) => (typeof part?.text === "string" ? part.text : ""))
    .join(" ");
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
const DELEGATION_TOOLS = new Set(["delegate", "delegate_all", "delegate_tournament"]);

/**
 * The request began in a Git working copy that could not be snapshotted (request-snapshot.ts). Said because nothing
 * else shows it: in four benchmark runs of 2026-12-08 and 2026-12-09 it took the sign-off from every from-scratch
 * task on one machine and no report line changed (decision 2026-12-10).
 */
export const SNAPSHOT_FAILED_FLAG =
  "the working copy could not be snapshotted when the request began: reviews compared with the last commit, and " +
  "the verify review did not follow the delivered change";

export type ScoutCounters = { scout?: ScoutUsage; costIncomplete: boolean };

// The Pi SDK may strip parentToolCallId on extension events. Keep counters only,
// and identify nested calls by the parent tool's persisted nestedCalls at settlement.
export function scoutCounters(result: { details?: unknown; usage?: { totalTokens?: number } } | undefined) {
  const summary: ScoutCounters = { costIncomplete: false };
  countScout(summary, result?.details, result?.usage?.totalTokens, cost(result?.usage) !== undefined);
  return summary;
}

/**
 * The health of one request from its session entries (those after the request began, then the ones its settle is
 * adding). `wallMs` is measured by the caller, and `signoffs` is the sign-off reviews the gate counted
 * (final-review.ts), which no entry records apart from other delegations. `snapshotFailed` is
 * snapshotFailedInRepository (request-snapshot.ts) for this request.
 */
export function requestHealth(
  entries: readonly unknown[],
  wallMs: number,
  signoffs = 0,
  contract?: ContractSummary,
  snapshotFailed = false,
  observed?: ReadonlyMap<string, ScoutCounters>,
): RequestHealth {
  let costKnown = false;
  const health: RequestHealth = {
    v: 1,
    wallMs,
    modelCalls: 0,
    daddyCalls: 0,
    delegations: 0,
    costUsd: 0,
    costIncomplete: false,
    reviews: { signoff: signoffs, refused: 0 },
    outcome: "none",
    sentOn: 0,
    verifyNudges: 0,
    toolErrors: 0,
    ...(contract ? { contract } : {}),
    flags: [],
  };
  const add = (value: number | undefined) => {
    if (value === undefined) health.costIncomplete = true;
    else {
      health.costUsd += value;
      costKnown = true;
    }
  };
  const pending = new Map(observed);
  const tokens = (value: unknown) => {
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
      health.reportedTokens = (health.reportedTokens ?? 0) + value;
  };
  for (const raw of entries) {
    const entry = raw as Entry;
    const message = entry?.message;
    if (entry?.type === "message" && message?.role === "assistant") {
      tokens(message.usage?.totalTokens);
      health.modelCalls++;
      add(cost(message.usage));
    } else if (entry?.type === "message" && message?.role === "toolResult") {
      if (message.toolName === "scout_research") {
        tokens(countScout(health, message.details, message.usage?.totalTokens, cost(message.usage) !== undefined));
        if (message.toolCallId) pending.delete(message.toolCallId);
      } else {
        tokens(message.usage?.totalTokens);
        const nested = message.nestedCalls?.calls;
        if (Array.isArray(nested))
          for (const call of nested) {
            if (call?.name !== "scout_research" || !call.id) continue;
            const measured = pending.get(call.id);
            if (!measured && call.status !== "error") health.costIncomplete = true;
            if (measured?.scout && message.usage?.totalTokens === undefined) {
              tokens(measured.scout.tokens);
              if (measured.scout.calls) health.costIncomplete = true;
            }
          }
      }
      const delegation = DELEGATION_TOOLS.has(String(message.toolName));
      // A delegation result reports its children's spend; one without it spent what nothing recorded.
      if (message.usage !== undefined || (delegation && !message.isError)) add(cost(message.usage));
      if (message.isError) {
        if (REFUSAL.test(text(message.content))) health.reviews.refused++;
        else health.toolErrors++;
      } else if (delegation) health.delegations++;
    } else if (entry?.type === "custom" && entry.customType === MODEL_USAGE_ENTRY) {
      const data = entry.data ?? {};
      // Calls inside a tool are in that tool's result usage; only those outside any tool are added here.
      if (data.kind === "call" && data.toolCallId === undefined) {
        health.daddyCalls++;
        if (!data.usageUnavailable) tokens((data.usage as { totalTokens?: number } | undefined)?.totalTokens);
        add(data.usageUnavailable ? undefined : cost(data.usage));
      }
    } else if (entry?.type === "custom" && entry.customType === MODEL_SILENCE_ENTRY) {
      health.silenceStops = (health.silenceStops ?? 0) + 1;
    } else if (entry?.type === "custom" && entry.customType === FINAL_REVIEW_PASSED_ENTRY) {
      health.outcome = "passed";
    } else if (entry?.type === "custom_message") {
      if (entry.customType === FINAL_REVIEW_BLOCKED_MESSAGE) health.outcome = "blocked";
      else if (entry.customType === FINAL_REVIEW_UNCONFIRMED_MESSAGE) health.outcome = "unconfirmed";
      else if (entry.customType === PLAN_NOT_STARTED) health.sentOn++;
      else if (entry.customType === VERIFY_NUDGE) health.verifyNudges++;
    }
  }
  // Nested results are absent from the transcript. Pi folds their spend into
  // the parent, so merge their breakdown only, never charge a second time.
  for (const part of pending.values()) {
    if (part.costIncomplete) health.costIncomplete = true;
    const s = part.scout;
    if (!s) continue;
    const total = (health.scout ??= { calls: 0, tokens: 0, unmeasured: 0, partial: 0, stopped: 0 });
    total.calls += s.calls;
    total.tokens += s.tokens;
    total.unmeasured += s.unmeasured;
    total.partial += s.partial;
    total.stopped += s.stopped;
  }
  if (!costKnown) health.costIncomplete = true;
  const flags = health.flags;
  if (health.outcome === "blocked") flags.push("the delivery settled BLOCKED");
  if (health.outcome === "unconfirmed") flags.push("the verify review could not confirm everything");
  if (health.reviews.refused >= REFUSALS_FLAGGED)
    flags.push(`${plural(health.reviews.refused, "call")} refused by Daddy's limits`);
  if (health.sentOn) flags.push("the request was sent on after only announcing a plan");
  if (health.verifyNudges >= VERIFY_NUDGES_FLAGGED) flags.push(`${health.verifyNudges} reminders to verify the work`);
  if (health.toolErrors >= TOOL_ERRORS_FLAGGED) flags.push(`${health.toolErrors} tool calls failed`);
  if (contract?.notMet) flags.push(`${plural(contract.notMet, "contract line")} not met`);
  if (snapshotFailed) flags.push(SNAPSHOT_FAILED_FLAG);
  if (health.silenceStops)
    flags.push(`Daddy stopped ${plural(health.silenceStops, "model call")} that sent nothing for the limit`);
  return health;
}

/** The one line: calls, time, cost, reviews and the outcome. */
export function healthLine(health: RequestHealth): string {
  const seconds = Math.round(health.wallMs / 100) / 10;
  const money =
    health.costUsd === 0 && health.costIncomplete
      ? "cost unknown"
      : `${health.costIncomplete ? "at least " : ""}$${health.costUsd.toFixed(4)}`;
  const calls =
    plural(health.modelCalls, "model call") + (health.daddyCalls ? ` (+${health.daddyCalls} by Daddy)` : "");
  const reviews = [
    health.reviews.signoff ? plural(health.reviews.signoff, "verify review") : "",
    health.reviews.refused ? `${health.reviews.refused} refused` : "",
  ].filter(Boolean);
  const outcome =
    health.outcome === "passed"
      ? "signed off"
      : health.outcome === "blocked"
        ? "BLOCKED"
        : health.outcome === "unconfirmed"
          ? "reviewed, unconfirmed"
          : "";
  const end = [outcome, health.aborted ? "stopped" : ""].filter(Boolean);
  const contract = health.contract;
  const terms = !contract
    ? []
    : contract.judged
      ? [`contract ${contract.met}/${contract.lines} met`]
      : [`contract: ${plural(contract.lines, "line")}, not judged`];
  const scout = health.scout;
  const research = scout
    ? [
        "Scout: " + plural(scout.calls, "call"),
        plural(scout.tokens, "token"),
        scout.partial && scout.partial + " partial",
        scout.unmeasured && scout.unmeasured + " unmeasured",
        scout.stopped && scout.stopped + " limited",
      ]
        .filter(Boolean)
        .join(", ")
    : "";
  return [
    calls,
    ...(research ? [research, (health.reportedTokens ?? 0) + " reported tokens"] : []),
    `${seconds} s`,
    money,
    ...(health.delegations ? [plural(health.delegations, "delegation")] : []),
    `reviews: ${reviews.length ? reviews.join(", ") : "none"}`,
    ...terms,
    ...end,
  ].join(" · ");
}

/** The shown message for a request with something off, or undefined when nothing is. */
export function healthFlagContent(health: RequestHealth): string | undefined {
  if (!health.flags.length || health.aborted) return undefined;
  return `Request health: ${healthLine(health)}\nCheck: ${health.flags.join("; ")}.`;
}

/**
 * Records the request's health: the custom entry always, the dashboard event, and, when something is off, a shown
 * message (on stderr too in print mode, which shows no custom message). Recording never fails the request.
 */
export function recordRequestHealth(
  pi: Partial<Pick<ExtensionAPI, "appendEntry" | "sendMessage" | "events">>,
  measured: RequestHealth,
  options: { print?: boolean; aborted?: boolean } = {},
): void {
  const health: RequestHealth = options.aborted ? { ...measured, aborted: true } : measured;
  const record = { ...health, line: healthLine(health) };
  const shown = healthFlagContent(health);
  try {
    pi.appendEntry?.(REQUEST_HEALTH_ENTRY, record);
    pi.events?.emit?.(REQUEST_HEALTH_EVENT, record);
    if (shown) pi.sendMessage?.({ customType: REQUEST_HEALTH_MESSAGE, content: shown, display: true });
  } catch (error) {
    console.error("pi-daddy: the request's health could not be recorded", error);
  }
  if (shown && options.print) process.stderr.write(shown + "\n");
}

/** A record as the dashboard shows it. */
export interface HealthView {
  contextUse?: string[];
  workerUse?: string[];
  at: string;
  line: string;
  flags: string[];
}
const HEALTH_SHOWN = 5;

/** The last `max` health records on a branch, oldest first: the dashboard's card after a resume or tree move. */
export function healthHistory(entries: readonly unknown[], max = HEALTH_SHOWN): HealthView[] {
  const found: HealthView[] = [];
  for (const raw of entries) {
    const entry = raw as { type?: string; customType?: string; timestamp?: unknown; data?: unknown };
    if (entry?.type !== "custom" || entry.customType !== REQUEST_HEALTH_ENTRY) continue;
    const item = healthItem(entry.data, typeof entry.timestamp === "string" ? entry.timestamp : undefined);
    if (item) found.push(item);
  }
  return found.slice(-max);
}

/** A record (an entry's data or the event's payload) as the dashboard shows it; undefined when it is not one. */
export function healthItem(value: unknown, at = new Date().toISOString()): HealthView | undefined {
  const record = value as { line?: unknown; flags?: unknown } | undefined;
  if (typeof record?.line !== "string") return undefined;
  const flags = Array.isArray(record.flags) ? record.flags.filter((f): f is string => typeof f === "string") : [];
  const workerUse = workerLines((value as { workers?: unknown }).workers);
  const contextUse = contextLines((value as { contextStats?: unknown }).contextStats);
  return {
    at,
    ...(contextUse ? { contextUse } : {}),
    ...(workerUse ? { workerUse } : {}),
    line: record.line.slice(0, 300),
    flags: flags.map((f) => f.slice(0, 200)).slice(0, 8),
  };
}

/**
 * The dashboard's card: the last five records, read back from the branch on a session start or tree move (`read`)
 * and added as requests settle. `changed` runs after each one is added.
 */
export function requestHealthFeed(
  pi: Partial<Pick<ExtensionAPI, "events">>,
  changed: () => void,
): { lines: HealthView[]; read(ctx: { sessionManager?: { getBranch?(): unknown[] } } | undefined): void } {
  const lines: HealthView[] = [];
  pi.events?.on?.(REQUEST_HEALTH_EVENT, (payload: unknown) => {
    const item = healthItem(payload);
    if (!item) return;
    lines.push(item);
    lines.splice(0, Math.max(0, lines.length - HEALTH_SHOWN));
    changed();
  });
  return {
    lines,
    read(ctx) {
      lines.splice(0, lines.length, ...healthHistory(ctx?.sessionManager?.getBranch?.() ?? [], HEALTH_SHOWN));
    },
  };
}
