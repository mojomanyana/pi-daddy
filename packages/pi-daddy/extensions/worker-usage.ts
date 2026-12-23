/**
 * Per physical execution in this request. Bind at launch, never at completion, so a late exit cannot
 * appear in another request. A reused outcome never enters the executor. Descendants are displayed
 * separately and never added to the session's existing usage totals.
 */
import type { ChildUsageObservation } from "../src/executors/activity-session.ts";
import { observedChildUsage } from "../src/executors/child-usage.ts";
import {
  MAX_WORKERS_SHOWN,
  workerRole,
  workerReport,
  type WorkerReport,
  type WorkerRow,
} from "../src/executors/worker-metrics.ts";

const reports = new WeakMap<object, WorkerReport>();
export function beginWorkers(session: object) {
  const report: WorkerReport = { rows: [], more: 0 };
  reports.set(session, report);
  return report;
}
export function clearWorkers(session: object) {
  reports.delete(session);
}
export function currentWorkers(session: object) {
  const report = reports.get(session);
  return report?.rows.length ? report : undefined;
}
function push(report: WorkerReport, row: WorkerRow) {
  if (report.rows.length < MAX_WORKERS_SHOWN) report.rows.push(row);
  else report.more++;
}

// A nested dashboard is not an accounting source. Accept its per-worker breakdown only
// when it fits the independently collected delegated totals, including missing coverage.
function consistent(rows: WorkerRow[], below: NonNullable<ChildUsageObservation["delegated"]>) {
  const known = rows.filter((row) => row.tokens);
  const missing = rows.length - known.length;
  if (known.length > below.measured || missing > below.unmeasured) return false;
  if (!known.length) return true;
  if (!below.usage) return false;
  const u = below.usage,
    totals = { fresh: u.input + u.cacheWrite, cached: u.cacheRead, output: u.output };
  return (["fresh", "cached", "output"] as const).every((field) => {
    const sum = known.reduce((s, row) => s + row.tokens![field], 0);
    return known.length === below.measured ? sum === totals[field] : sum <= totals[field];
  });
}

export function observeWorker(session: object, agent?: string, scoped?: boolean) {
  const report = reports.get(session);
  let observed = false;
  return (observation: ChildUsageObservation) => {
    if (!report || observed || reports.get(session) !== report) return;
    observed = true;
    const usage = observedChildUsage({ usage: observation.usage }).usage;
    const counters = observation.worker?.counters;
    push(report, {
      role: workerRole(agent),
      ...(scoped
        ? { inspection: observation.inspection?.complete === true ? ("read" as const) : ("blocked" as const) }
        : {}),
      depth: 0,
      ...(usage
        ? { tokens: { fresh: usage.input + usage.cacheWrite, cached: usage.cacheRead, output: usage.output } }
        : {}),
      ...(counters ? { counters } : {}),
    });
    const below = observation.delegated;
    const total = below ? below.measured + below.unmeasured : 0;
    const claimed = observation.worker?.children?.rows ?? [];
    const children = below && consistent(claimed, below) ? claimed : [];
    // Aggregate counts do not attest to a descendant's individual file reads.
    for (const { inspection: _unverified, ...child } of children)
      push(report, { ...child, depth: Math.min(64, child.depth + 1) });
    report.more += Math.max(0, total - children.length);
  };
}
export function workerLines(value: unknown): string[] | undefined {
  const report = workerReport(value);
  if (!report?.rows.length) return;
  const lines: string[] = [];
  for (const [i, row] of report.rows.entries()) {
    const { tokens: t, counters: c } = row;
    const cache = t && t.fresh + t.cached ? Math.round((1000 * t.cached) / (t.fresh + t.cached)) / 10 + "%" : "—";
    const title = (row.depth ? "↳ " : "") + "#" + (i + 1) + " " + row.role;
    lines.push(
      title +
        (t
          ? " · fresh " + t.fresh + " · cached " + t.cached + " (" + cache + ") · out " + t.output
          : " · usage unavailable"),
    );
    lines.push(
      c
        ? "  " +
            c.calls +
            " calls · first fresh " +
            (c.opening ?? "—") +
            " · " +
            c.reads +
            " reads (" +
            c.repeatReads +
            " repeats) · " +
            c.searches +
            " searches"
        : "  Read counts unavailable",
    );
    if (row.inspection)
      lines.push(
        row.inspection === "read"
          ? "  Assigned files read · outcome unverified"
          : "  Inspection blocked · incomplete file coverage",
      );
    if (c?.omittedTokens) lines.push("  Est. omitted " + c.omittedTokens + " tokens");
  }
  if (report.more) lines.push(report.more + " additional delegation entries without confirmed individual rows");
  return lines;
}
