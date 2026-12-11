/**
 * The session records the verify review leaves are the ones `extensions/review-records.ts` names (AGENTS.md
 * decisions of 2026-12-03 and 2026-12-11). The ambition benchmark reads the review's conclusion from them
 * (`benchmarks/ambition/observe.mjs`, `review-observe.mjs`), so each case below goes through the gate itself.
 *
 * Production changes that break it: `extensions/final-review.ts` writing a hold, a blocked message or a receipt
 * under another name, or giving an outcome a reason other than the one named for it (a verdict of FAIL read as "no
 * verdict", say).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { after } from "node:test";
import type { AgentBeforeSettleEvent } from "@earendil-works/pi-coding-agent";
import {
  beginReviewedRequest,
  finalReviewAssignment,
  noteReviewRequest,
  settleReviewedRequest,
  startIndependentReview,
} from "../extensions/final-review.ts";
import {
  FINAL_REVIEW_BLOCKED_MESSAGE,
  FINAL_REVIEW_PASSED_ENTRY,
  FINAL_REVIEW_REQUIRED_MESSAGE,
  FINAL_REVIEW_UNCONFIRMED_MESSAGE,
  SIGNOFF_REASONS,
} from "../extensions/review-records.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { nativeOutcome } from "./final-review-harness.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const boundary = { outcome: "completed", entries: [], continue: false } as unknown as AgentBeforeSettleEvent;
type Record = { type?: string; customType?: string; details?: { reason?: string }; content?: string };
const last = (result: { entries?: unknown[] } | undefined) => result?.entries?.at(-1) as Record | undefined;

async function checkout() {
  const dir = await tempDir("review-records-");
  execFileSync("git", ["init", "--quiet"], { cwd: dir });
  await writeFile(join(dir, "app"), "before\n");
  execFileSync("git", ["add", "app"], { cwd: dir });
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-qm", "base"], {
    cwd: dir,
  });
  return dir;
}

test("each verify review outcome reaches the session under its named record and reason", async () => {
  /** A request that delivered a change and asked for a review, held for sign-off; then one sign-off review. */
  const signoff = async (verdict: string, read = true) => {
    const cwd = await checkout();
    const session = { depth: 0 } as GrantsSession;
    beginReviewedRequest(session, cwd);
    await writeFile(join(cwd, "app"), "delivered\n");
    noteReviewRequest(session, "review", cwd);
    const hold = last(settleReviewedRequest(session, boundary));
    assert.deepEqual([hold?.type, hold?.customType], ["custom_message", FINAL_REVIEW_REQUIRED_MESSAGE]);
    assert.equal(hold?.details?.reason, SIGNOFF_REASONS.missing);
    const assignment = finalReviewAssignment(session, "review", cwd)!;
    const review = startIndependentReview(session, "review", cwd, ["tool:read"], "exec:signoff", assignment)!;
    review.finish(await nativeOutcome(cwd, read ? ["app"] : [], verdict));
    return { session, cwd, after: last(settleReviewedRequest(session, boundary)) };
  };

  const passed = (await signoff("VERDICT: PASS")).after;
  assert.deepEqual([passed?.type, passed?.customType], ["custom", FINAL_REVIEW_PASSED_ENTRY]);

  const failed = await signoff("VERDICT: FAIL\n- [BLOCKER] app: wrong word");
  assert.equal(failed.after?.customType, FINAL_REVIEW_REQUIRED_MESSAGE);
  assert.equal(failed.after?.details?.reason, SIGNOFF_REASONS.blockers);

  for (const answer of ["Looks fine to me.", "VERDICT: PASS\nBLOCKERS:\n- [app:1] wrong word"])
    assert.equal((await signoff(answer)).after?.details?.reason, SIGNOFF_REASONS.noVerdict, answer);
  // A complete UNVERIFIED asks for a round to produce evidence; a second one settles reviewed and unconfirmed.
  const unverified = await signoff("VERDICT: UNVERIFIED\nUNCONFIRMED:\n- I could not run the tests.");
  assert.equal(unverified.after?.customType, FINAL_REVIEW_REQUIRED_MESSAGE);
  assert.equal(unverified.after?.details?.reason, SIGNOFF_REASONS.unconfirmed);
  const again = startIndependentReview(
    unverified.session,
    "review",
    unverified.cwd,
    ["tool:read"],
    "exec:again",
    finalReviewAssignment(unverified.session, "review", unverified.cwd)!,
  )!;
  again.finish(await nativeOutcome(unverified.cwd, ["app"], "VERDICT: UNVERIFIED\nUNCONFIRMED:\n- still not run"));
  const settled = last(settleReviewedRequest(unverified.session, boundary));
  assert.deepEqual([settled?.type, settled?.customType], ["custom_message", FINAL_REVIEW_UNCONFIRMED_MESSAGE]);
  for (const verdict of ["VERDICT: PASS", "VERDICT: FAIL\n- [BLOCKER] app"])
    assert.equal((await signoff(verdict, false)).after?.details?.reason, SIGNOFF_REASONS.incompleteReads, verdict);

  // Three holds without an accepted sign-off, then the request settles blocked under the blocked message's name.
  const unreviewed = await signoff("no verdict at all");
  settleReviewedRequest(unreviewed.session, boundary);
  const blocked = last(settleReviewedRequest(unreviewed.session, boundary));
  assert.deepEqual(
    [blocked?.customType, blocked?.details?.reason],
    [FINAL_REVIEW_BLOCKED_MESSAGE, SIGNOFF_REASONS.noVerdict],
  );
});
