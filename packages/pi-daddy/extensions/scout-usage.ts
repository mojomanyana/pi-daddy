/** Usage only. No prompts, source text, prices from worker-controlled payloads or permissions. */
import { tokenCount, type TokenReport } from "./request-usage.ts";
import { USAGE_CEILINGS } from "../src/executors/child-usage.ts";
type Counters = { started?: number; measured?: number };
type Receipt = {
  source?: string;
  calls?: Counters;
  tokens?: TokenReport;
  unpricedCalls?: number;
};
type Detail = {
  scoutUsage?: Receipt;
  runtime?: { usage?: Receipt };
  failure?: { usage?: Receipt };
  stopped?: string;
  researchStatus?: string;
  mode?: string;
};

export interface ScoutUsage {
  calls: number;
  tokens: number;
  unmeasured: number;
  partial: number;
  stopped: number;
}

const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

export function mergeScout(
  health: { scout?: ScoutUsage; costIncomplete: boolean; usageIncomplete?: true },
  s: ScoutUsage,
) {
  const total = (health.scout ??= { calls: 0, tokens: 0, unmeasured: 0, partial: 0, stopped: 0 });
  if (
    !tokenCount(total.tokens + s.tokens) ||
    !count(total.calls + s.calls) ||
    total.calls + s.calls > USAGE_CEILINGS.executions
  ) {
    health.costIncomplete = true;
    health.usageIncomplete = true;
    return;
  }
  total.calls += s.calls;
  total.tokens += s.tokens;
  total.unmeasured += s.unmeasured;
  total.partial += s.partial;
  total.stopped += s.stopped;
}

/** The host receipt and worker result describe the same provider responses. Never add both. */
export function countScout(
  health: { scout?: ScoutUsage; costIncomplete: boolean },
  details: unknown,
  toolUsage: TokenReport | undefined,
  priced: boolean,
) {
  const d = details as Detail | undefined;
  const receipt = d?.scoutUsage ?? d?.runtime?.usage ?? d?.failure?.usage;
  const calls = receipt?.calls?.started;
  const measured = receipt?.calls?.measured;
  const tokens = receipt?.tokens?.totalTokens;
  if (
    receipt?.source !== "host-provider-responses" ||
    !count(calls) ||
    !count(measured) ||
    measured > calls ||
    calls > USAGE_CEILINGS.executions ||
    !tokenCount(tokens) ||
    (measured === 0 && tokens > 0)
  ) {
    if (receipt || d?.mode === "direct-urls") health.costIncomplete = true;
    return toolUsage;
  }
  if (calls > 0 && (!priced || receipt.unpricedCalls !== 0)) health.costIncomplete = true;
  mergeScout(health, {
    calls,
    tokens,
    unmeasured: calls - measured,
    partial: d?.researchStatus === "incomplete" ? 1 : 0,
    stopped: d?.stopped && ["tokens", "calls", "searches"].includes(d.stopped) ? 1 : 0,
  });
  if (toolUsage?.totalTokens === tokens) return toolUsage;
  return receipt.tokens;
}
