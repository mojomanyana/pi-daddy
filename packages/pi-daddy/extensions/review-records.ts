/**
 * The session records the verify review leaves, named in one place (AGENTS.md decisions of 2026-12-03 and
 * 2026-12-11).
 *
 * `extensions/final-review.ts` writes them; nothing here decides anything. They are named here because a reader
 * outside this package depends on them: the ambition benchmark (`benchmarks/ambition/observe.mjs` and its reviewer
 * check, `review-observe.mjs`) reads from these records what the review concluded, instead of judging a reviewer's
 * text by a rule of its own. Changing a name or a reason changes what that reader sees, and
 * `test/review-records.test.ts` fails when what the review writes no longer matches what is named here. The names
 * keep their sign-off wording from before 2.0.0, when this review was Standard's final sign-off, so earlier runs
 * read the same. The automatic cold review's records were removed with it.
 *
 * No imports, so a reader loads this file alone.
 */

/** Custom message: a settle hold asking the owning parent for a final sign-off review. `details.reason` says why. */
export const FINAL_REVIEW_REQUIRED_MESSAGE = "pi-daddy-final-review";
/** Custom message: the request settled without an accepted sign-off. `details.reason` says why. */
export const FINAL_REVIEW_BLOCKED_MESSAGE = "pi-daddy-final-review-blocked";
/** Custom entry: the delivered candidate carries an accepted sign-off; its data is the receipt. */
export const FINAL_REVIEW_PASSED_ENTRY = "pi-daddy-final-review-passed";
/**
 * Custom message: the request settled after its sign-off reviews read every delivered file and found no blocker but
 * could not confirm everything the request asks, after one round to produce evidence (decision 2026-12-04). Not an
 * acceptance: no receipt is written. `details.unconfirmed` lists what was not confirmed.
 */
export const FINAL_REVIEW_UNCONFIRMED_MESSAGE = "pi-daddy-final-review-unconfirmed";
/**
 * Why a request has no accepted sign-off: the `details.reason` of the hold and of the blocked message.
 *
 *   missing            no sign-off review has run for the delivered candidate
 *   noVerdict          a sign-off review ran and did not return a completed `VERDICT: PASS`, `VERDICT: FAIL` or
 *                      `VERDICT: UNVERIFIED` on its first line (the reviewer failed, was stopped, answered anything
 *                      else, or passed while listing blockers)
 *   incompleteReads    it returned a verdict without reading every delivered file through its end
 *   candidateChanged   the checkout changed, or could not be identified, while it was being reviewed
 *   blockers           a complete sign-off review returned `VERDICT: FAIL`
 *   unconfirmed        a complete sign-off review returned `VERDICT: UNVERIFIED`: no blocker, something unconfirmed
 */
export const SIGNOFF_REASONS = {
  missing: "an independent review of the delivered candidate is missing",
  noVerdict: "a full read-only review has not returned a completed affirmative verdict",
  incompleteReads:
    "the reviewer lacked complete native reads of the delivered files or their original deletion evidence",
  candidateChanged: "the candidate changed or could not be verified during its review",
  blockers: "the final sign-off review reported blockers",
  unconfirmed: "the final sign-off review found no blocker but could not confirm everything the request asks",
} as const;

/**
 * How a settle hold tells the owning parent to make the sign-off call; `settleReviewedRequest` writes it into the
 * hold's content. The call is spelled out argument by argument because the earlier wording ("use available
 * read-only tools, including "read"") was read as an invitation to pass a `tools` list, which is refused before
 * launch (live smoke run of 2026-12-03).
 *
 *   complete   the first sign-off review of a request
 *   fix        after a complete sign-off review reported blockers
 *   change     after a sign-off review passed and the delivery changed again
 *   evidence   after a complete sign-off review found no blocker but could not confirm something (2026-12-04)
 */
export function signoffCallInstruction(kind: "complete" | "fix" | "change" | "evidence"): string {
  return (
    (kind === "fix" ? "Then make this call, once" : "Make this call now, once") +
    ': delegate with agent "review" and a task, and no other argument. Do not pass tools, ' +
    "workspace, model or anything else: the reviewer's tools are fixed by its definition, so a tools list is " +
    "refused, and the sign-off review runs in the current checkout. In the task, give the reviewer the applicable " +
    "original requirements and " +
    (kind === "complete"
      ? "ask them to inspect the complete delivered implementation and tests, including new files. "
      : kind === "fix"
        ? "say what you changed to resolve the blockers the last sign-off review reported, or, for a blocker that " +
          "does not meet the definition of a blocker, why it is not one (you may contest each blocker once; the " +
          "check rules on it); Daddy limits the check to the files changed since it. "
        : kind === "evidence"
          ? "say what you ran to confirm what the last sign-off review could not confirm; Daddy shows the reviewer " +
            "every command you ran in this request, and limits the check to those items and the files changed since. "
          : "say what you changed since the sign-off review that passed; Daddy limits the check to the files " +
            "changed since it. ") +
    "A call refused before a review starts does not use up a sign-off review: correct it and call again. "
  );
}

/**
 * Fix-first wording of the sign-off hold (AGENTS.md decisions of 2026-12-06 and 2026-12-11). What forced it: in
 * the quality smoke run of 2026-12-06 every Standard session whose sign-off answered FAIL (4 of 4, Luna at medium)
 * changed nothing afterwards and settled BLOCKED, saying "Per your instruction, I did not change the code". The hold
 * said to make the review call "now" and to report notes "instead of fixing the notes", and nowhere said to fix a
 * blocker. These three texts say it: after a FAIL, with the reviewer's own words shown again; in the first hold, for
 * the verdict to come; and in the rule about notes.
 */
export const SIGNOFF_BLOCKERS_SHOWN = 1_500;
export function signoffFixFirst(review: string | undefined): string {
  const text = review?.trim() ?? "";
  const shown = text.length > SIGNOFF_BLOCKERS_SHOWN ? `${text.slice(0, SIGNOFF_BLOCKERS_SHOWN)}\n[...]` : text;
  return (
    (shown ? `The review said:\n${shown}\n` : "") +
    "Fix each blocker in the code now and run the command that shows it fixed; do not call the review again " +
    "before you have. A blocker that does not meet the definition of a blocker you may contest once instead of " +
    "fixing it. "
  );
}
export const SIGNOFF_FAIL_RULE =
  "If the review answers VERDICT: FAIL, do not stop there and do not call it again at once: fix each blocker it " +
  "names, run what shows it fixed, and then reply. ";
export const SIGNOFF_NOTES_RULE =
  "Blockers are to be fixed; notes are not: report the reviews' notes (at most 5, one line each) and any request " +
  "conflict in your final reply. ";
