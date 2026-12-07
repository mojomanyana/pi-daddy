/**
 * The planning oracle's call (2026-12-06): one question to the strong model as a request begins, about which of the
 * request's requirement clauses contradict each other and what to watch in each. The text lives in
 * src/kernel/oracle.ts; this module asks through `askModelOnce`, so the call is metered as `planning-oracle` and a
 * failure is a reason, never an exception. Reasoning is high because the answer is short and every miss it prevents
 * is a whole failed delivery. Off by default; the caller decides when to ask and what to do with the note.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { oracleAdvice, oracleNote, oraclePrompt, type OracleAdvice } from "../src/kernel/oracle.ts";
import { askModelOnce, type OneShotUnavailable } from "./one-shot-call.ts";

export const PLANNING_ORACLE_TIMEOUT_SEC = 60;

export type PlanningAdvice =
  { note: string; advice: OracleAdvice } | { unavailable: OneShotUnavailable; detail?: string };

/** The worker's note, or why there is none; undefined when the answer found nothing to say. */
export async function planningAdvice(options: {
  registry: unknown;
  model: unknown;
  pi?: Partial<Pick<ExtensionAPI, "appendEntry">>;
  request: string;
  clauses: readonly string[];
  brief?: string;
  signal?: AbortSignal;
  timeoutSec?: number;
}): Promise<PlanningAdvice | undefined> {
  const { request, clauses, brief } = options;
  const answer = await askModelOnce({
    registry: options.registry,
    model: options.model,
    pi: options.pi,
    purpose: "planning-oracle",
    prompt: oraclePrompt({ request, clauses, ...(brief ? { brief } : {}) }),
    reasoning: "high",
    timeoutSec: options.timeoutSec ?? PLANNING_ORACLE_TIMEOUT_SEC,
    signal: options.signal,
  });
  if ("unavailable" in answer) return answer;
  const advice = oracleAdvice(answer.text, clauses.length);
  return advice ? { note: oracleNote(advice, clauses), advice } : undefined;
}
