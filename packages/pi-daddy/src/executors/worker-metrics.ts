/**
 * Display-only worker observations. Never used for grants, settlement, accounting or verification.
 * All child session entries and restored health records are untrusted. Rebuild from a bounded list of
 * counters and known roles, never copy an object or a user-supplied label to the parent's record.
 */
import { USAGE_CEILINGS } from "./child-usage.ts";

export const WORKER_ENTRY = "pi-daddy:worker-metrics:v1";
export const MAX_WORKERS_SHOWN = 32;
const roles = ["review", "build", "debug", "plan", "research", "scout", "test", "git-ops", "worker"];
export const workerRole = (value: unknown) => (typeof value === "string" && roles.includes(value) ? value : "worker");

export interface WorkerCounters {
  calls: number;
  opening?: number;
  reads: number;
  searches: number;
  repeatReads: number;
  omittedTokens: number;
}
export interface WorkerRow {
  inspection?: "blocked" | "read";
  role: string;
  depth: number;
  tokens?: { fresh: number; cached: number; output: number };
  counters?: WorkerCounters;
}
export interface WorkerReport {
  rows: WorkerRow[];
  more: number;
}
export type WorkerNote = { counters: WorkerCounters; children?: WorkerReport };
function count(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= USAGE_CEILINGS.tokens;
}
function workerCounters(value: unknown): WorkerCounters | undefined {
  const v = value as WorkerCounters;
  if (
    !v ||
    ![v.calls, v.reads, v.searches, v.repeatReads, v.omittedTokens].every(count) ||
    v.repeatReads > v.reads ||
    (v.opening !== undefined && !count(v.opening))
  )
    return;
  return {
    calls: v.calls,
    reads: v.reads,
    searches: v.searches,
    repeatReads: v.repeatReads,
    omittedTokens: v.omittedTokens,
    ...(v.opening !== undefined ? { opening: v.opening } : {}),
  };
}
export function workerReport(value: unknown): WorkerReport | undefined {
  const v = value as WorkerReport;
  if (!Array.isArray(v?.rows) || v.rows.length > MAX_WORKERS_SHOWN || !count(v.more)) return;
  const rows: WorkerRow[] = [];
  for (const row of v.rows) {
    if (!row || !count(row.depth) || row.depth > 64) return;
    const tokens = row.tokens;
    const counters = workerCounters(row.counters);
    rows.push({
      role: workerRole(row.role),
      ...(row.inspection === "blocked" || row.inspection === "read" ? { inspection: row.inspection } : {}),
      depth: row.depth,
      ...(tokens && [tokens.fresh, tokens.cached, tokens.output].every(count)
        ? { tokens: { fresh: tokens.fresh, cached: tokens.cached, output: tokens.output } }
        : {}),
      ...(counters ? { counters } : {}),
    });
  }
  return { rows, more: v.more };
}
export function workerNote(value: unknown): WorkerNote | undefined {
  const v = value as WorkerNote;
  const counters = workerCounters(v?.counters);
  if (!counters) return;
  const children = workerReport(v.children);
  return { counters, ...(children ? { children } : {}) };
}
