/**
 * One review budget per root request of the owning parent, in Standard and Ambitious (AGENTS.md decisions of
 * 2026-11-30 and 2026-12-02). It lives from before_agent_start until agent_settled: Pi's settle continuations
 * (agent_before_settle → continue) belong to the same request and keep it.
 *
 * - Review rounds follow the stated size (REVIEW_ROUNDS_BY_SIZE): a review delegate, a parallel review call, a
 *   `quick_review` in the review role and the automatic cold review each count as one. A cold review that gave no
 *   verdict (timeout, provider error, no model) is not a round (decision 2026-12-02).
 * - The sign-off review a settle hold asks for is not a round; every call that starts one counts toward
 *   MAX_SIGNOFF_REVIEWS (final-review.ts), verdict or not.
 * - After a sign-off review passed, any other review call is refused: a later change gets a check of only what
 *   changed through the next sign-off.
 * - Ambitious also bounds delegated children by the stated size.
 */
import { claimSignoffReview, signoffPassed } from "./final-review.ts";
import type { GrantsSession } from "./session.ts";
import {
  ambitiousEffortRefusal,
  delegationUnits,
  reviewAfterPassRefusal,
  reviewRoundLimit,
  reviewRoundRefusal,
  startsReviewRound,
  statedTaskSize,
  type TaskSize,
} from "../src/kernel/work-mode.ts";

export const SIGNOFF_SPENT_REFUSAL =
  "delegate did not run: every final sign-off review this request allows has run. Do not change the delivery " +
  "further; report the remaining blockers to the user. The delivery settles as unverified.";

type Refusal = { block: true; reason: string };

export function createReviewBudget(session: GrantsSession) {
  // The size the model (or the prompt) last stated, Ambitious child units started, review rounds started.
  let size: TaskSize | undefined;
  let units = 0;
  let rounds = 0;
  return {
    begin(prompt: string) {
      size = statedTaskSize(prompt);
      units = 0;
      rounds = 0;
    },
    reset() {
      size = undefined;
      units = 0;
      rounds = 0;
    },
    noteText(text: string) {
      size = statedTaskSize(text) ?? size;
    },
    /** The decision for one tool call of the owning parent: a refusal, or undefined to let it run. */
    toolCall(toolName: string, input: unknown, cwd: string | undefined, ambitious: boolean): Refusal | undefined {
      if (delegationUnits(toolName, input) === undefined) return;
      // A pending final sign-off asks for exactly this call (the predicate run-delegation.ts uses to attach the
      // assignment). It is no round and no Ambitious child, but it is claimed against MAX_SIGNOFF_REVIEWS.
      const args = (input ?? {}) as { agent?: unknown; workspace?: unknown };
      const signoff = toolName === "delegate" && args.agent === "review" && !args.workspace && cwd;
      const hold = signoff ? claimSignoffReview(session, cwd) : undefined;
      if (hold === "open") return;
      if (hold === "spent") return { block: true, reason: SIGNOFF_SPENT_REFUSAL };
      const review = startsReviewRound(toolName, input);
      if (review && signoffPassed(session)) return { block: true, reason: reviewAfterPassRefusal(toolName) };
      if (review && rounds >= reviewRoundLimit(size))
        return { block: true, reason: reviewRoundRefusal(toolName, rounds, size) };
      if (ambitious) {
        const reason = ambitiousEffortRefusal(size, units, toolName, input);
        if (reason) return { block: true, reason };
        units += delegationUnits(toolName, input)!;
      }
      if (review) rounds++;
    },
    /** The automatic cold review is a round: it runs only while one is left and no sign-off review has passed. */
    coldReviewMayRun(): boolean {
      return rounds < reviewRoundLimit(size) && !signoffPassed(session);
    },
    /** Called only for a cold review that gave a verdict: one that could not finish is no round (2026-12-02). */
    countColdReview() {
      rounds++;
    },
  };
}
