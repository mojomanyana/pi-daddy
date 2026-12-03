/**
 * The session records the two review gates leave, named in one place (AGENTS.md decision of 2026-12-03).
 *
 * `extensions/final-review.ts` (the final sign-off), `extensions/work-mode.ts` and `extensions/review-deadline.ts`
 * (the automatic cold review) write them; nothing here decides anything. They are named here because a reader outside this package depends on them: the
 * ambition benchmark's reviewer check (`benchmarks/ambition/review-observe.mjs`) runs both gates for real and reads
 * from these records what each gate concluded, instead of judging a reviewer's text by a rule of its own. Changing
 * a name or a reason changes what that reader sees, and `test/review-records.test.ts` fails when what a gate writes
 * no longer matches what is named here.
 *
 * No imports, so a reader loads this file alone.
 */

/** Custom message: a settle hold asking the owning parent for a final sign-off review. `details.reason` says why. */
export const FINAL_REVIEW_REQUIRED_MESSAGE = "pi-daddy-final-review";
/** Custom message: the request settled without an accepted sign-off. `details.reason` says why. */
export const FINAL_REVIEW_BLOCKED_MESSAGE = "pi-daddy-final-review-blocked";
/** Custom entry: the delivered candidate carries an accepted sign-off; its data is the receipt. */
export const FINAL_REVIEW_PASSED_ENTRY = "pi-daddy-final-review-passed";
/** Custom message: the automatic cold review's blockers, sent back to the session (`coldReviewBlockerContent`). */
export const COLD_REVIEW_BLOCKERS_MESSAGE = "pi-daddy-cold-review";
/**
 * Custom entry: a cold or escalation review that started and gave no verdict; its data names the purpose and the
 * reason (`extensions/review-deadline.ts`, which writes it and re-exports this name).
 */
export const REVIEW_UNAVAILABLE_ENTRY = "pi-daddy-cold-review-unavailable";

/**
 * Why a request has no accepted sign-off: the `details.reason` of the hold and of the blocked message.
 *
 *   missing            no sign-off review has run for the delivered candidate
 *   coldBlocker        an automatic cold review reported a blocker after the request became subject to sign-off
 *   noVerdict          a sign-off review ran and did not return a completed `VERDICT: PASS` or `VERDICT: FAIL`
 *                      (the reviewer failed, was stopped, or answered anything else, `VERDICT: UNVERIFIED` included)
 *   incompleteReads    it returned a verdict without reading every delivered file through its end
 *   candidateChanged   the checkout changed, or could not be identified, while it was being reviewed
 *   blockers           a complete sign-off review returned `VERDICT: FAIL`
 */
export const SIGNOFF_REASONS = {
  missing: "an independent review of the delivered candidate is missing",
  coldBlocker: "a later independent cold review reported a blocker",
  noVerdict: "a full read-only review has not returned a completed affirmative verdict",
  incompleteReads:
    "the reviewer lacked complete native reads of the delivered files or their original deletion evidence",
  candidateChanged: "the candidate changed or could not be verified during its review",
  blockers: "the final sign-off review reported blockers",
} as const;

const COLD_REVIEW_INSTRUCTION =
  "Fix these verified issues, re-run tests to prove they pass, then provide your final reply. Keep changes that " +
  "were already uncommitted before this request (the user's work in progress) unless the request asks to change them.";

/** What the session is sent when the automatic cold review reports blockers: the reviewer's text between two lines. */
export function coldReviewBlockerContent(scopeLabel: string, feedback: string): string {
  return [
    `Independent cold diff review (${scopeLabel}) found concrete blocker(s) against the user's requirements:`,
    "",
    feedback,
    "",
    COLD_REVIEW_INSTRUCTION,
  ].join("\n");
}

/** The reviewer's text out of `coldReviewBlockerContent`'s result, or undefined when `content` is not one. */
export function coldReviewFeedback(content: string): string | undefined {
  const start = content.indexOf("\n\n");
  const closing = "\n\n" + COLD_REVIEW_INSTRUCTION;
  if (start < 0 || !content.endsWith(closing) || start + 2 > content.length - closing.length) return undefined;
  return content.slice(start + 2, content.length - closing.length);
}
