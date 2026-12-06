/**
 * Model calls this package makes itself, on the session's behalf, recorded in the session file (decision 2026-12-01).
 *
 * Pi records the session's own model calls on its assistant messages, and the governance ledger records each governed
 * child's. A call an extension makes through `ctx.modelRegistry` (the automatic cold review, an escalation review,
 * `quick_review`, a tournament's judge, the harvest and routing classifiers) or a tournament candidate's own `pi`
 * process was in neither, so nobody reading the session could say what it cost. Each one now appends custom session
 * entries of type `pi-daddy:model-usage:v1`, never sent to a model:
 *
 *   { v: 1, kind: "started", call, purpose, toolCallId? }   before the request is made
 *   { v: 1, kind: "call", call, purpose, toolCallId?, model?, usage? | usageUnavailable }   when it ends
 *   { v: 1, kind: "tool", toolName, toolCallId, calls }   when a metered tool's execution ends, however it ends
 *
 * `usage` is Pi's own `Usage` shape as the provider reported it, validated as a child's is (`usageTotals`), with
 * `cost.totalFromProvider` kept. `usageUnavailable` says why there is no figure: `not-reported` (the answer had no
 * valid usage), `call-failed` (the request threw, or answered `stopReason: "error"`), `stopped` (a candidate process
 * was stopped, or a request answered `stopReason: "aborted"`; `usage` then holds what it had reported when that is
 * not zero, a lower bound; decision 2026-12-02). A `started` entry without its `call` entry means the process ended during the
 * call. A metered tool without its `tool` entry did not finish. Readers count unknown as unknown, never as zero.
 *
 * A tool also returns the sum of its calls' reported usage as its result `usage`, which Pi adds to the session's
 * statistics, footer and cost, and which a governed child's usage reader counts as the child's own
 * (`src/executors/activity-session.ts`). Calls made outside a tool have no result to carry it; that reader counts
 * their `call` entries instead.
 *
 * A session entry, not a ledger record: the ledger contract (`contracts/ledger-record/v1`) is read by other
 * packages, and nothing here needs to change it.
 */
import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { addUsage, MODEL_USAGE_ENTRY, usageTotals } from "../src/executors/child-usage.ts";
import type { ChildUsageTotals } from "../src/governance/ledger-events.ts";

export { MODEL_USAGE_ENTRY };

export type ModelUsagePurpose =
  | "cold-review"
  | "escalation-review"
  | "quick-review"
  | "tournament-judge"
  | "tournament-candidate"
  | "harvest-classifier"
  | "classifier-routing"
  | "classifier-test"
  | "planning-oracle"
  | "acceptance-tests"
  | "request-profile";

export type RecordedUsage = ChildUsageTotals & { cost: ChildUsageTotals["cost"] & { totalFromProvider?: true } };

export interface CallOutcome {
  /** `provider/model` as answered, else as requested. */
  model?: string;
  /** Pi `Usage` as reported; validated here. */
  usage?: unknown;
  /** Why no usage is known. Given with `usage` it marks that usage as a lower bound. */
  unavailable?: "not-reported" | "call-failed" | "stopped";
}

export interface UsageMeter {
  /** Records the start of one call; the returned function records its end once, later calls are ignored. */
  start(purpose: ModelUsagePurpose): (outcome: CallOutcome) => void;
  /** The registry with `streamSimple` and `classify` metered under `purpose`; everything else passes through. */
  registry<T>(registry: T, purpose: ModelUsagePurpose): T;
  /** The `tool` entry: how many calls this tool execution made. */
  close(toolName: string): void;
  /** Sum of the reported usage so far, for a tool result's `usage`; undefined when none was reported. */
  readonly usage: RecordedUsage | undefined;
  readonly calls: number;
}

type Recorder = Partial<Pick<ExtensionAPI, "appendEntry">> | undefined;

/** Validated usage, or undefined. Keeps the provider's own billed-total flag, which `usageTotals` drops. */
export function recordedUsage(value: unknown): RecordedUsage | undefined {
  const usage = usageTotals(value);
  if (!usage) return undefined;
  const billed = (value as { cost?: { totalFromProvider?: unknown } }).cost?.totalFromProvider === true;
  return billed ? { ...usage, cost: { ...usage.cost, totalFromProvider: true } } : usage;
}

export const modelLabel = (model: unknown): string | undefined => {
  const value = model as { provider?: unknown; id?: unknown; model?: unknown; responseModel?: unknown } | undefined;
  const id = [value?.responseModel, value?.model, value?.id].find((v) => typeof v === "string" && v);
  if (typeof id !== "string") return undefined;
  return typeof value?.provider === "string" && value.provider ? `${value.provider}/${id}` : id;
};

export function usageMeter(pi: Recorder, toolCallId?: string): UsageMeter {
  let total: RecordedUsage | undefined;
  let calls = 0;
  const append = (data: Record<string, unknown>) => {
    if (typeof pi?.appendEntry !== "function") return;
    try {
      pi.appendEntry(MODEL_USAGE_ENTRY, { v: 1, ...data, ...(toolCallId ? { toolCallId } : {}) });
    } catch (error) {
      // The call itself goes on; a reader then sees a started call without an end, or no record, and says unknown.
      console.error("pi-daddy: model usage could not be recorded", error);
    }
  };
  const meter: UsageMeter = {
    start(purpose) {
      const call = randomUUID();
      calls++;
      append({ kind: "started", call, purpose });
      let ended = false;
      return (outcome) => {
        if (ended) return;
        ended = true;
        const usage = recordedUsage(outcome.usage);
        if (usage) {
          // As Pi combines usage: provider-billed only when every part is.
          const billed = usage.cost.totalFromProvider === true && (total === undefined || total.cost.totalFromProvider);
          const sum = addUsage(total, usage);
          total = billed ? { ...sum, cost: { ...sum.cost, totalFromProvider: true } } : sum;
        }
        const unavailable = outcome.unavailable ?? (usage ? undefined : "not-reported");
        append({
          kind: "call",
          call,
          purpose,
          ...(outcome.model ? { model: outcome.model } : {}),
          ...(usage ? { usage } : {}),
          ...(unavailable ? { usageUnavailable: unavailable } : {}),
        });
      };
    },
    registry(registry, purpose) {
      return meteredRegistry(registry, meter, purpose);
    },
    close(toolName) {
      if (toolCallId) append({ kind: "tool", toolName, calls });
    },
    get usage() {
      return total;
    },
    get calls() {
      return calls;
    },
  };
  return meter;
}

type Stream = { result?: () => Promise<unknown> };
type Answer = { usage?: unknown; stopReason?: unknown } | undefined;

/**
 * An answer's usage as recorded (decision 2026-12-02). A provider stopped by the caller's signal answers
 * `stopReason: "aborted"`, and a failed request `"error"`, often with all-zero usage: recording that as the call's
 * usage said a call that may have been billed cost nothing. Such a call is `stopped` or `call-failed`, and only usage
 * with something in it is kept, as a lower bound.
 */
export function answeredUsage(answer: Answer): Pick<CallOutcome, "usage" | "unavailable"> {
  const stop = answer?.stopReason;
  if (stop !== "aborted" && stop !== "error") return { usage: answer?.usage };
  const partial = recordedUsage(answer?.usage);
  const some = partial && (partial.totalTokens > 0 || partial.cost.total > 0);
  return { unavailable: stop === "aborted" ? "stopped" : "call-failed", ...(some ? { usage: partial } : {}) };
}

function meteredRegistry<T>(registry: T, meter: UsageMeter, purpose: ModelUsagePurpose): T {
  if (registry === null || typeof registry !== "object") return registry;
  const target = registry as unknown as Record<PropertyKey, unknown>;
  return new Proxy(target, {
    get(object, key) {
      const value = Reflect.get(object, key, object);
      if (typeof value !== "function") return value;
      if (key === "streamSimple")
        return (model: unknown, ...rest: unknown[]) => {
          const end = meter.start(purpose);
          let stream: Stream;
          try {
            stream = value.call(object, model, ...rest) as Stream;
          } catch (error) {
            end({ model: modelLabel(model), unavailable: "call-failed" });
            throw error;
          }
          return meteredStream(stream, model, end);
        };
      if (key === "classify")
        return async (model: unknown, ...rest: unknown[]) => {
          const end = meter.start(purpose);
          try {
            const result = (await value.call(object, model, ...rest)) as Answer | undefined;
            end({ model: modelLabel(result) ?? modelLabel(model), ...answeredUsage(result) });
            return result;
          } catch (error) {
            end({ model: modelLabel(model), unavailable: "call-failed" });
            throw error;
          }
        };
      return value.bind(object);
    },
  }) as unknown as T;
}

function meteredStream(stream: Stream, model: unknown, end: (outcome: CallOutcome) => void): Stream {
  if (stream === null || typeof stream !== "object" || typeof stream.result !== "function") {
    end({ model: modelLabel(model), unavailable: "not-reported" });
    return stream;
  }
  let settled: Promise<unknown> | undefined;
  return new Proxy(stream, {
    get(object, key) {
      const value = Reflect.get(object, key, object);
      if (key === "result" && typeof value === "function")
        return () =>
          (settled ??= (value.call(object) as Promise<unknown>).then(
            (message) => {
              end({ model: modelLabel(message) ?? modelLabel(model), ...answeredUsage(message as Answer) });
              return message;
            },
            (error: unknown) => {
              end({ model: modelLabel(model), unavailable: "call-failed" });
              throw error;
            },
          ));
      return typeof value === "function" ? value.bind(object) : value;
    },
  });
}
