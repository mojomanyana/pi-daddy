import { join } from "node:path";
import { artifactHash } from "./operation-artifact-io.ts";
import { TaskJournal } from "./task-journal.ts";

export type Split = { input: number; output: number; cacheRead: number; cacheWrite: number; unclassified: number };
export interface RequestUsage {
  reportedTokens?: number;
  tokens?: Split;
  usageIncomplete?: true;
  providerUsd?: number;
  costUsd: number;
  costIncomplete: boolean;
}
export type SettledUsage = RequestUsage & { wallMs: number; aborted?: true };
const empty = {
  requests: 0,
  aborted: 0,
  wallMs: 0,
  reportedTokens: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  unclassified: 0,
  partial: 0,
  unpriced: 0,
  costUsd: 0,
  providerUsd: 0,
  billedReports: 0,
};
export type TaskTotals = typeof empty;
const keys = Object.keys(empty) as (keyof TaskTotals)[];

function check(row: TaskTotals) {
  if (
    !row ||
    Object.keys(row).length !== keys.length ||
    !keys.every(
      (k) =>
        Number.isFinite(row[k]) &&
        row[k] >= 0 &&
        row[k] <= Number.MAX_SAFE_INTEGER &&
        (k === "costUsd" || k === "providerUsd" || Number.isSafeInteger(row[k])),
    ) ||
    row.reportedTokens !== row.input + row.output + row.cacheRead + row.cacheWrite + row.unclassified ||
    row.providerUsd > row.costUsd ||
    (row.providerUsd > 0 && !row.billedReports) ||
    Math.max(row.aborted, row.partial, row.unpriced, row.billedReports) > row.requests
  )
    throw Error("Invalid task usage");
}

function add(a: TaskTotals, b: TaskTotals) {
  check(b);
  if (b.requests !== 1) throw Error("Expected a single request");
  const sum = { ...a };
  for (const k of keys) sum[k] += b[k];
  check(sum);
  return sum;
}

// Settled observations only. They cannot spend an attempt, prove completion or grant access.
export class TaskUsage extends TaskJournal<TaskTotals> {
  private totals = { ...empty };
  constructor(root: string, project: string, task: string) {
    super(join(root, "usage-v4"), artifactHash(project), artifactHash(task));
  }
  record(h: SettledUsage) {
    const t = h.tokens;
    const row = {
      requests: 1,
      aborted: h.aborted ? 1 : 0,
      wallMs: h.wallMs,
      reportedTokens: h.reportedTokens ?? 0,
      input: t?.input ?? 0,
      output: t?.output ?? 0,
      cacheRead: t?.cacheRead ?? 0,
      cacheWrite: t?.cacheWrite ?? 0,
      unclassified: t?.unclassified ?? 0,
      partial: h.usageIncomplete || h.reportedTokens === undefined ? 1 : 0,
      unpriced: h.costIncomplete ? 1 : 0,
      costUsd: h.costUsd,
      providerUsd: h.providerUsd ?? 0,
      billedReports: h.providerUsd === undefined ? 0 : 1,
    };
    this.append(row, () => {
      add(this.totals, row);
    });
  }
  protected apply(row: TaskTotals) {
    this.totals = add(this.totals, row);
  }
  snapshot() {
    this.catchUp();
    return this.totals.requests ? { ...this.totals } : undefined;
  }
}
