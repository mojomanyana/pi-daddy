/**
 * The owning parent's record of its request's contract (AGENTS.md decision of 2026-12-05): the "done when" lines, the
 * version a later restatement makes, and the latest sign-off review's judgement of each line. Text handling is in
 * src/kernel/contract.ts.
 *
 * The lines are the user's when the request itself has a `Done when:` list. With PI_DADDY_CONTRACT=ask, an Ambitious
 * request with none also takes the worker's, from the list the guidance then asks for at medium or large size; a
 * worker's list restated with other lines is a new version, recorded beside the old one, and a user's list is never
 * replaced by the worker's. The worker's list is off by default since the 2026-12-05 run (AGENTS.md): a reviewer
 * checking the worker's own lines signed off work that missed a requirement the lines left out.
 * PI_DADDY_CONTRACT=0 turns the whole contract off. Child sessions keep no contract: their parent's reviews judge it.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { contractForReview, contractLines, contractStatuses, type ContractStatus } from "../src/kernel/contract.ts";
import { ENV_CONTRACT } from "../src/kernel/env-names.ts";
import { statedTaskSize, type TaskSize } from "../src/kernel/work-mode.ts";
import { reviewSection } from "./review-rules.ts";
import type { GrantsSession } from "./session.ts";

/** Custom entry, one per version of the request's contract. Not sent to the model. */
export const CONTRACT_ENTRY = "pi-daddy-contract";

interface Contract {
  source: "user" | "worker" | "request";
  lines: string[];
  version: number;
  statuses: (ContractStatus | undefined)[];
}
interface State {
  pi: Partial<Pick<ExtensionAPI, "appendEntry">>;
  askWorker: boolean;
  size?: TaskSize;
  contract?: Contract;
}
const states = new WeakMap<GrantsSession, State>();

/**
 * PI_DADDY_CONTRACT: `0` or `off` turns the contract off; `ask` (or `1`) also asks an Ambitious worker for its own
 * list; anything else, or unset, keeps the user's own list only.
 */
export function contractMode(env: NodeJS.ProcessEnv = process.env): "off" | "user" | "ask" {
  const value = env[ENV_CONTRACT]?.trim().toLowerCase();
  if (value === "0" || value === "off") return "off";
  return value === "ask" || value === "1" ? "ask" : "user";
}
/** Whether the Ambitious parent is asked for its own `Done when:` list (src/kernel/contract.ts, CONTRACT_GUIDANCE). */
export function contractAsked(env: NodeJS.ProcessEnv = process.env): boolean {
  return contractMode(env) === "ask";
}

function setContract(state: State, source: Contract["source"], lines: string[]): void {
  const version = (state.contract?.version ?? 0) + 1;
  state.contract = { source, lines, version, statuses: lines.map(() => undefined) };
  try {
    state.pi.appendEntry?.(CONTRACT_ENTRY, { v: 1, source, version, lines });
  } catch (error) {
    console.error("pi-daddy: the request's contract could not be recorded", error);
  }
}

/**
 * A new request of the owning parent: its own `Done when:` list is the contract; `askWorker` (an Ambitious request)
 * lets the worker's list be one when the request has none and the contract mode is `ask`.
 */
export function beginContract(pi: State["pi"], session: GrantsSession, prompt: string, askWorker: boolean): void {
  states.delete(session);
  if (contractMode() === "off" || session.depth !== 0 || session.ownExecutionId) return;
  const state: State = { pi, askWorker: askWorker && contractAsked() };
  states.set(session, state);
  const lines = contractLines(prompt);
  if (lines) setContract(state, "user", lines);
}

/**
 * The request's own sentences as its contract (feature `ledger`, extensions/quality.ts): used when the request has
 * no `Done when:` list of the user's, so both reviews judge the delivery against the request's words, line by line.
 */
export function setRequestClauses(session: GrantsSession, lines: readonly string[]): void {
  const state = states.get(session);
  if (state && !state.contract && lines.length) setContract(state, "request", [...lines]);
}

/** A reply of the owning parent: its stated size, and its `Done when:` list when the worker's list counts. */
export function noteContractText(session: GrantsSession, text: string): void {
  const state = states.get(session);
  if (!state) return;
  state.size = statedTaskSize(text) ?? state.size;
  if (!state.askWorker || state.contract?.source === "user") return;
  const lines = contractLines(text);
  if (!lines || (state.contract && lines.join("\n") === state.contract.lines.join("\n"))) return;
  setContract(state, "worker", lines);
}

/** The contract as a review is given it, or undefined; `askStatus` asks for a judgement of each line. */
export function contractReviewText(session: GrantsSession, askStatus: boolean): string | undefined {
  const contract = states.get(session)?.contract;
  return contract ? contractForReview(contract.lines, askStatus ? "signoff" : "cold", contract.source) : undefined;
}

/** The lines a review answer judged NOT MET, in order (a sign-off reads them as blockers). */
export function contractLinesNotMet(session: GrantsSession, answer: string): string[] {
  const contract = states.get(session)?.contract;
  if (!contract) return [];
  const judged = contractStatuses(reviewSection(answer, "CONTRACT"), contract.lines.length);
  return contract.lines.filter((_, i) => judged[i] === "not met");
}

/**
 * A complete sign-off review's verdict on the delivery: the lines it judged take that status. A PASS means no
 * blocker and nothing unconfirmed, so a line an earlier review left not met or unconfirmed is met after it.
 */
export function noteContractReview(session: GrantsSession, verdict: "PASS" | "FAIL" | "UNVERIFIED", answer: string) {
  const contract = states.get(session)?.contract;
  if (!contract) return;
  const judged = contractStatuses(reviewSection(answer, "CONTRACT"), contract.lines.length);
  contract.statuses = contract.statuses.map((was, i) => judged[i] ?? (verdict === "PASS" && was ? "met" : was));
}

/** The request's contract for its health line; undefined when there is nothing to say. */
export type ContractSummary =
  | { lines: number; source: Contract["source"]; met: number; notMet: number; unconfirmed: number; judged: boolean }
  | { lines: 0; expected: true };
export function contractSummary(session: GrantsSession): ContractSummary | undefined {
  const state = states.get(session);
  if (!state) return undefined;
  const contract = state.contract;
  if (!contract)
    return state.askWorker && (state.size === "medium" || state.size === "large")
      ? { lines: 0, expected: true }
      : undefined;
  const count = (status: ContractStatus) => contract.statuses.filter((s) => s === status).length;
  return {
    lines: contract.lines.length,
    source: contract.source,
    met: count("met"),
    notMet: count("not met"),
    unconfirmed: count("unconfirmed"),
    judged: contract.statuses.some((s) => s !== undefined),
  };
}

export function forgetContract(session: GrantsSession): void {
  states.delete(session);
}
