/**
 * One review budget per root request of the owning parent (AGENTS.md decisions of 2026-11-30, 2026-12-03 and
 * 2026-12-11). It lives from before_agent_start until agent_settled: Pi's settle continuations
 * (agent_before_settle → continue) belong to the same request and keep it.
 *
 * - A review delegate, a parallel review call and a `quick_review` in the review role each count as one review round
 *   the model started itself. It may start one for large work (REVIEW_ROUNDS_BY_SIZE) or when it stated no size, and
 *   one at any size when the user's own request speaks of a review; none otherwise, and none when the user refused one
 *   (reviewWish). The same in Standard and Ambitious.
 * - The verify review a settle hold asks for is not a round; every call that launches a review child counts toward
 *   MAX_SIGNOFF_REVIEWS (final-review.ts), verdict or not. A call that ended before one was launched (a refused tools
 *   list, an operation identity conflict, a grant refusal) gives its claim back when the call ends and counts toward
 *   MAX_UNLAUNCHED_SIGNOFF_CALLS instead (2026-12-03).
 * - After a verify review passed, any other review call is refused: a later change gets a check of only what
 *   changed through the next verify review.
 */
import {
  claimSignoffReview,
  MAX_UNLAUNCHED_SIGNOFF_CALLS,
  releaseSignoffClaim,
  signoffFollowsDelivery,
  signoffPassed,
  unlaunchedSignoffRefusal,
} from "./final-review.ts";
import type { GrantsSession } from "./session.ts";
import {
  delegationUnits,
  reviewAfterPassRefusal,
  reviewRoundLimit,
  reviewRoundRefusal,
  reviewWish,
  startsReviewRound,
  statedTaskSize,
  type ReviewWish,
  type TaskSize,
} from "../src/kernel/work-mode.ts";

export const SIGNOFF_SPENT_REFUSAL =
  "delegate did not run: every final sign-off review this request allows has run. Do not change the delivery " +
  "further; report the remaining blockers to the user. The delivery settles as unverified.";

/** `told` is what the last sign-off review call that launched nothing was told. */
export const signoffUnlaunchedRefusal = (told: string | undefined) =>
  `delegate did not run: ${MAX_UNLAUNCHED_SIGNOFF_CALLS} sign-off review calls of this request ended before a review ` +
  "was launched, the most one request allows. Do not call again and do not change the delivery further; report to " +
  `the user that the delivery is unverified and why. The last call was told: ${told ?? "nothing"}`;

type Refusal = { block: true; reason: string };

export function createReviewBudget(session: GrantsSession) {
  // The size the model (or the prompt) last stated, review rounds started, and what the user's own request says about
  // a review.
  let size: TaskSize | undefined;
  let rounds = 0;
  let wish: ReviewWish = "none";
  const limit = () => (wish === "refused" ? 0 : reviewRoundLimit(size, wish !== "none"));
  return {
    /**
     * `prompt` is the request as the model receives it; `typed` is what the user typed before Pi expanded a
     * `/skill:name` command or a prompt template, so a workflow prompt's own wording is not the user asking.
     */
    begin(prompt: string, typed: string = prompt) {
      size = statedTaskSize(prompt);
      rounds = 0;
      wish = reviewWish(typed);
    },
    reset() {
      size = undefined;
      rounds = 0;
      wish = "none";
    },
    availability() {
      return {
        used: rounds,
        remaining: signoffPassed(session) ? 0 : Math.max(0, limit() - rounds),
      };
    },
    noteText(text: string) {
      size = statedTaskSize(text) ?? size;
    },
    /** The decision for one tool call of the owning parent: a refusal, or undefined to let it run. */
    toolCall(toolName: string, input: unknown, cwd: string | undefined, callId?: string): Refusal | undefined {
      if (delegationUnits(toolName, input) === undefined) return;
      // A pending final sign-off asks for exactly this call (the predicate run-delegation.ts uses to attach the
      // assignment). It is no round, but it is claimed against MAX_SIGNOFF_REVIEWS; toolEnded
      // gives the claim back when the call launched no review child.
      const args = (input ?? {}) as { agent?: unknown; workspace?: unknown };
      const signoff = toolName === "delegate" && args.agent === "review" && !args.workspace && cwd;
      const hold = signoff ? claimSignoffReview(session, cwd, callId) : undefined;
      if (hold === "open") return;
      if (hold === "spent") return { block: true, reason: SIGNOFF_SPENT_REFUSAL };
      if (hold === "unlaunched")
        return { block: true, reason: signoffUnlaunchedRefusal(unlaunchedSignoffRefusal(session)) };
      const review = startsReviewRound(toolName, input);
      if (review && signoffPassed(session)) return { block: true, reason: reviewAfterPassRefusal(toolName) };
      if (review && rounds >= limit())
        return { block: true, reason: reviewRoundRefusal(toolName, rounds, signoffFollowsDelivery(session)) };
      if (review) rounds++;
    },
    /** One tool call of the owning parent ended, with `result` and `isError` as Pi reports them (tool_execution_end). */
    toolEnded(callId: string | undefined, result: unknown, isError: boolean) {
      const content = (result as { content?: unknown } | undefined)?.content;
      const told = (Array.isArray(content) ? content : [])
        .map((part: { text?: unknown }) => (typeof part?.text === "string" ? part.text : ""))
        .join(" ");
      if (callId) releaseSignoffClaim(session, callId, told, isError);
    },
  };
}
