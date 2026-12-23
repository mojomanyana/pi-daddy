import type { RequestUsage } from "../src/governance/task-usage.ts";
/** One pass over the owning request. Counters are observations, never spending permission. */
import { USAGE_CEILINGS, childUsageRecord } from "../src/executors/child-usage.ts";

export type TokenReport = {
  totalTokens?: number;
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
};
export const tokenCount = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= USAGE_CEILINGS.tokens;

function price(usage: unknown) {
  const cost = (usage as { cost?: { total?: number; totalFromProvider?: unknown } } | undefined)?.cost;
  const n = cost?.total;
  const billed = cost?.totalFromProvider === true;
  if (typeof n === "number" && n >= 0 && n <= USAGE_CEILINGS.cost && (n > 0 || billed)) return { n, billed };
}

export const priced = (value: unknown) => !!price(value);

export function requestUsage(h: RequestUsage) {
  let measured = false;
  const started = new Map<string, unknown>(),
    completed = new Set<string>();
  const tools = new Set<string>(),
    included = new Set<string>();
  const unbound: { id: string; usage: unknown }[] = [];
  const gap = () => {
    h.usageIncomplete = true;
    h.costIncomplete = true;
  };

  function tokens(report: TokenReport | undefined) {
    const n = report?.totalTokens;
    if (!tokenCount(n) || !tokenCount((h.reportedTokens ?? 0) + n)) {
      h.usageIncomplete = true;
      return;
    }
    h.reportedTokens = (h.reportedTokens ?? 0) + n;
    const split = (h.tokens ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, unclassified: 0 });
    const { input, output, cacheRead, cacheWrite } = report!;
    if (
      tokenCount(input) &&
      tokenCount(output) &&
      tokenCount(cacheRead) &&
      tokenCount(cacheWrite) &&
      input + output + cacheRead + cacheWrite === n
    ) {
      split.input += input;
      split.output += output;
      split.cacheRead += cacheRead;
      split.cacheWrite += cacheWrite;
    } else split.unclassified += n;
  }

  function charge(usage: unknown, source = usage as TokenReport | undefined) {
    tokens(source);
    const value = price(usage);
    if (!value || h.costUsd + value.n > USAGE_CEILINGS.cost) {
      h.costIncomplete = true;
      return;
    }
    measured = true;
    h.costUsd += value.n;
    if (value.billed) h.providerUsd = (h.providerUsd ?? 0) + value.n;
  }

  function own(data: Record<string, unknown>) {
    if (data.kind === "tool") return false;
    const id = typeof data.call === "string" ? data.call : "";
    if (data.kind === "started") {
      if (id) started.set(id, data.toolCallId);
      return false;
    }
    if (data.kind !== "call") return false;
    const paired = !!id && started.get(id) === data.toolCallId;
    if (id) {
      if (completed.has(id)) {
        gap();
        return false;
      }
      completed.add(id);
      started.delete(id);
    }
    if (data.usageUnavailable) gap();
    // Pi includes a metered tool's own calls in the enclosing tool result.
    if (data.toolCallId !== undefined) {
      if (paired && typeof data.toolCallId === "string" && data.toolCallId && data.usage)
        unbound.push({ id: data.toolCallId, usage: data.usage });
      return false;
    }
    charge(data.usage);
    return true;
  }

  function child(details: unknown) {
    const raw = (details as { childUsage?: unknown } | undefined)?.childUsage;
    if (raw === undefined) return;
    const row = childUsageRecord(raw);
    if (!row || row.unmeasured || (!row.reported && row.measured)) gap();
  }
  function result(id: string | undefined, aggregate: boolean) {
    if (!id) return true;
    if (tools.has(id)) {
      gap();
      return false;
    }
    tools.add(id);
    if (aggregate) included.add(id);
    return true;
  }
  function finish() {
    if (started.size) gap();
    for (const call of unbound)
      if (!included.has(call.id)) {
        charge(call.usage);
        gap();
      }
    if (!measured) h.costIncomplete = true;
  }
  return { charge, own, child, gap, tokens, finish, result, cover: (id: string) => included.add(id) };
}

export function tokenLine(h: RequestUsage) {
  const t = h.tokens;
  if (!t || h.reportedTokens === undefined || (!h.reportedTokens && h.usageIncomplete))
    return h.usageIncomplete ? "tokens unknown" : undefined;
  const prefix = h.usageIncomplete ? "at least " : "";
  const parts =
    t.unclassified === 0 || t.unclassified < h.reportedTokens
      ? [t.input + " fresh", t.cacheRead + " cached", t.cacheWrite + " written", t.output + " output"]
      : [];
  if (t.unclassified) parts.push(t.unclassified + " unsplit");
  return prefix + h.reportedTokens + " reported tokens (" + parts.join(", ") + ")";
}
