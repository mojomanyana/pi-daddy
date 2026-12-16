/** Usage only. No prompts, source text, prices from worker-controlled payloads or permissions. */
type Counters = { started?: number; measured?: number };
type Receipt = {
  source?: string;
  calls?: Counters;
  tokens?: { totalTokens?: number };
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

/** The host receipt and worker result describe the same provider responses. Never add both. */
export function countScout(
  health: { scout?: ScoutUsage; costIncomplete: boolean },
  details: unknown,
  toolTokens: unknown,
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
    !count(tokens)
  ) {
    if (receipt || d?.mode === "direct-urls") health.costIncomplete = true;
    return count(toolTokens) ? toolTokens : 0;
  }
  const stats = (health.scout ??= { calls: 0, tokens: 0, unmeasured: 0, partial: 0, stopped: 0 });
  if (calls > 0 && (!priced || receipt.unpricedCalls !== 0)) health.costIncomplete = true;
  stats.calls += calls;
  stats.tokens += tokens;
  stats.unmeasured += calls - measured;
  if (d?.researchStatus === "incomplete") stats.partial++;
  if (d?.stopped && ["tokens", "calls", "searches"].includes(d.stopped)) stats.stopped++;
  return tokens;
}
