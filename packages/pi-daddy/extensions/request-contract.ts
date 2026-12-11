/**
 * The owning parent's record of its request's contract (AGENTS.md decisions of 2026-12-05 and 2026-12-11): the user's
 * own `Done when:` lines, when the request has them, and the latest verify review's judgement of each line. Text
 * handling is in src/kernel/contract.ts. The worker-written list and PI_DADDY_CONTRACT were removed on 2026-12-11.
 * Child sessions keep no contract: their parent's reviews judge it.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { contractForReview, contractLines, contractStatuses, type ContractStatus } from "../src/kernel/contract.ts";
import { reviewSection } from "./review-rules.ts";
import type { GrantsSession } from "./session.ts";

/** Custom entry, one per request that has a contract. Not sent to the model. */
export const CONTRACT_ENTRY = "pi-daddy-contract";

interface Contract {
  lines: string[];
  statuses: (ContractStatus | undefined)[];
}
const contracts = new WeakMap<GrantsSession, Contract>();

/** A new request of the owning parent: its own `Done when:` list, if it has one, is the contract. */
export function beginContract(
  pi: Partial<Pick<ExtensionAPI, "appendEntry">>,
  session: GrantsSession,
  prompt: string,
): void {
  contracts.delete(session);
  if (session.depth !== 0 || session.ownExecutionId) return;
  const lines = contractLines(prompt);
  if (!lines) return;
  contracts.set(session, { lines, statuses: lines.map(() => undefined) });
  try {
    pi.appendEntry?.(CONTRACT_ENTRY, { v: 1, source: "user", version: 1, lines });
  } catch (error) {
    console.error("pi-daddy: the request's contract could not be recorded", error);
  }
}

/** The contract as a verify review is given it, or undefined. */
export function contractReviewText(session: GrantsSession): string | undefined {
  const contract = contracts.get(session);
  return contract ? contractForReview(contract.lines) : undefined;
}

/** The lines a review answer judged NOT MET, in order (a verify review reads them as blockers). */
export function contractLinesNotMet(session: GrantsSession, answer: string): string[] {
  const contract = contracts.get(session);
  if (!contract) return [];
  const judged = contractStatuses(reviewSection(answer, "CONTRACT"), contract.lines.length);
  return contract.lines.filter((_, i) => judged[i] === "not met");
}

/**
 * A complete verify review's verdict on the delivery: the lines it judged take that status. A PASS means no blocker
 * and nothing unconfirmed, so a line an earlier review left not met or unconfirmed is met after it.
 */
export function noteContractReview(session: GrantsSession, verdict: "PASS" | "FAIL" | "UNVERIFIED", answer: string) {
  const contract = contracts.get(session);
  if (!contract) return;
  const judged = contractStatuses(reviewSection(answer, "CONTRACT"), contract.lines.length);
  contract.statuses = contract.statuses.map((was, i) => judged[i] ?? (verdict === "PASS" && was ? "met" : was));
}

/** The request's contract for its health line; undefined when it has none. */
export interface ContractSummary {
  lines: number;
  met: number;
  notMet: number;
  unconfirmed: number;
  judged: boolean;
}
export function contractSummary(session: GrantsSession): ContractSummary | undefined {
  const contract = contracts.get(session);
  if (!contract) return undefined;
  const count = (status: ContractStatus) => contract.statuses.filter((s) => s === status).length;
  return {
    lines: contract.lines.length,
    met: count("met"),
    notMet: count("not met"),
    unconfirmed: count("unconfirmed"),
    judged: contract.statuses.some((s) => s !== undefined),
  };
}

export function forgetContract(session: GrantsSession): void {
  contracts.delete(session);
}
