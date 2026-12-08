/**
 * One review budget per root request of the owning parent, in Standard and Ambitious (AGENTS.md decisions of
 * 2026-11-30, 2026-12-02 and 2026-12-03). It lives from before_agent_start until agent_settled: Pi's settle
 * continuations (agent_before_settle → continue) belong to the same request and keep it.
 *
 * - A review delegate, a parallel review call, a `quick_review` in the review role and the automatic cold review
 *   each count as one review round. A cold review that gave no verdict (timeout, provider error, no model) is not a
 *   round (decision 2026-12-02).
 * - Ambitious: rounds follow the stated size (REVIEW_ROUNDS_BY_SIZE), and delegated children are bounded by it too.
 * - Standard (decision 2026-12-03): a delivered change gets one independent check, the final sign-off review that
 *   Daddy asks for when the change is large enough (final-review.ts). Rounds follow STANDARD_REVIEW_ROUNDS_BY_SIZE:
 *   none at small, medium or unsized, one at large; and one at any size when the user's own request asks for a
 *   review. The automatic cold review never uses that last allowance. When sign-off cannot follow the delivery
 *   (signoffFollowsDelivery), Standard keeps Ambitious's round table.
 * - The sign-off review a settle hold asks for is not a round; every call that launches a review child counts
 *   toward MAX_SIGNOFF_REVIEWS (final-review.ts), verdict or not. A call that ended before one was launched (a
 *   refused tools list, an operation identity conflict, a grant refusal) gives its claim back when the call ends and
 *   counts toward MAX_UNLAUNCHED_SIGNOFF_CALLS instead (2026-12-03).
 * - After a sign-off review passed, any other review call is refused: a later change gets a check of only what
 *   changed through the next sign-off.
 */
import {
  claimSignoffReview,
  MAX_UNLAUNCHED_SIGNOFF_CALLS,
  releaseSignoffClaim,
  signoffFollowsDelivery,
  signoffPassed,
  unlaunchedSignoffRefusal,
} from "./final-review.ts";
import { featureOn } from "./features.ts";
import type { GrantsSession } from "./session.ts";
import {
  ambitiousEffortRefusal,
  asksForReview,
  delegationUnits,
  reviewAfterPassRefusal,
  reviewRoundLimit,
  reviewRoundRefusal,
  standardReviewRoundLimit,
  standardReviewRoundRefusal,
  startsReviewRound,
  statedTaskSize,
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
  // The size the model (or the prompt) last stated, Ambitious child units started, review rounds started, and
  // whether the user's own request asks for a review.
  let size: TaskSize | undefined;
  let units = 0;
  let rounds = 0;
  let requested = false;
  return {
    /**
     * `prompt` is the request as the model receives it; `typed` is what the user typed before Pi expanded a
     * `/skill:name` command or a prompt template, so a workflow prompt's own wording is not the user asking.
     */
    begin(prompt: string, typed: string = prompt) {
      size = statedTaskSize(prompt);
      units = 0;
      rounds = 0;
      requested = asksForReview(typed);
    },
    reset() {
      size = undefined;
      units = 0;
      rounds = 0;
      requested = false;
    },
    noteText(text: string) {
      size = statedTaskSize(text) ?? size;
    },
    /** The decision for one tool call of the owning parent: a refusal, or undefined to let it run. */
    toolCall(
      toolName: string,
      input: unknown,
      cwd: string | undefined,
      ambitious: boolean,
      callId?: string,
    ): Refusal | undefined {
      if (delegationUnits(toolName, input) === undefined) return;
      // A pending final sign-off asks for exactly this call (the predicate run-delegation.ts uses to attach the
      // assignment). It is no round and no Ambitious child, but it is claimed against MAX_SIGNOFF_REVIEWS; toolEnded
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
      if (review && signoffFollowsDelivery(session)) {
        if (rounds >= standardReviewRoundLimit(size, requested))
          return { block: true, reason: standardReviewRoundRefusal(toolName, rounds, featureOn("nosignoff")) };
      } else if (review && rounds >= reviewRoundLimit(size))
        return { block: true, reason: reviewRoundRefusal(toolName, rounds, size) };
      if (ambitious) {
        const reason = ambitiousEffortRefusal(size, units, toolName, input);
        if (reason) return { block: true, reason };
        units += delegationUnits(toolName, input)!;
      }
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
    /**
     * The automatic cold review is a round: it runs only while one is left and no sign-off review has passed. In
     * Standard it is a round of large work only, never the one a user's request for a review allows.
     */
    coldReviewMayRun(): boolean {
      const limit = signoffFollowsDelivery(session) ? standardReviewRoundLimit(size, false) : reviewRoundLimit(size);
      return rounds < limit && !signoffPassed(session);
    },
    /** Called only for a cold review that gave a verdict: one that could not finish is no round (2026-12-02). */
    countColdReview() {
      rounds++;
    },
  };
}
