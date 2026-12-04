/**
 * The session records the two review gates leave are the ones `extensions/review-records.ts` names (AGENTS.md
 * decision of 2026-12-03). The ambition benchmark's reviewer check reads a gate's conclusion from them
 * (`benchmarks/ambition/review-observe.mjs`), so each case below goes through the gate itself.
 *
 * Production changes that break it: `extensions/final-review.ts` writing a hold, a blocked message or a receipt
 * under another name, or giving a sign-off outcome a reason other than the one named for it (a verdict of FAIL
 * read as "no verdict", say); `extensions/work-mode.ts` building the cold review's blocker message any other way
 * than `coldReviewBlockerContent`, so that `coldReviewFeedback` no longer gives back the reviewer's text.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { after } from "node:test";
import type { AgentBeforeSettleEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  beginReviewedRequest,
  finalReviewAssignment,
  noteReviewRequest,
  recordColdReviewBlocker,
  settleReviewedRequest,
  startIndependentReview,
} from "../extensions/final-review.ts";
import {
  COLD_REVIEW_BLOCKERS_MESSAGE,
  FINAL_REVIEW_BLOCKED_MESSAGE,
  FINAL_REVIEW_PASSED_ENTRY,
  FINAL_REVIEW_REQUIRED_MESSAGE,
  FINAL_REVIEW_UNCONFIRMED_MESSAGE,
  SIGNOFF_REASONS,
  coldReviewBlockerContent,
  coldReviewFeedback,
} from "../extensions/review-records.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import { initializeWorkMode, registerWorkMode } from "../extensions/work-mode.ts";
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

test("each sign-off outcome reaches the session under its named record and reason", async () => {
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
  // A cold review's blocker afterwards replaces the reason; the reader must not take it for the sign-off's own.
  recordColdReviewBlocker(failed.session);
  assert.equal(last(settleReviewedRequest(failed.session, boundary))?.details?.reason, SIGNOFF_REASONS.coldBlocker);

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

test("the cold review's blocker message gives back the reviewer's text exactly", async (t) => {
  const feedback = "VERDICT: FAIL\n- [BLOCKER] app: the first flaw\n\n- [BLOCKER] app: a second, after a blank line\n";
  assert.equal(coldReviewFeedback(coldReviewBlockerContent("workspace (/w)", feedback)), feedback);
  assert.equal(coldReviewFeedback(coldReviewBlockerContent("workspace (/w)", "x")), "x");
  for (const other of [
    "",
    "VERDICT: FAIL",
    "Independent cold diff review (w) found blockers:\n\nx\n\nDo something else.",
  ])
    assert.equal(coldReviewFeedback(other), undefined, JSON.stringify(other));

  // Through the gate: Ambitious with Deeper proof reviews every change, and the reviewer answers with blockers.
  const cwd = await checkout();
  const session = {
    episodeId: "review-records",
    ownerBound: true,
    depth: 0,
    reloadLifecycle: { root: {} },
  } as unknown as GrantsSession;
  const hooks = new Map<string, (...args: any[]) => any>();
  const records: { type: string; customType: string; data: unknown }[] = [];
  const pi = {
    appendEntry: (customType: string, data: unknown) => records.push({ type: "custom", customType, data }),
    on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler),
    registerCommand() {},
  } as unknown as ExtensionAPI;
  const answer = "VERDICT: FAIL\n- [BLOCKER] app: says delivered\n\nMinimal fix: say done.";
  const ctx = {
    cwd,
    sessionManager: { getSessionId: () => "review-records", getEntries: () => records, getBranch: () => records },
    ui: { notify() {} },
    model: { provider: "fixture", id: "active" },
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id }),
      streamSimple: () => ({ result: async () => ({ content: [{ type: "text", text: answer }], stopReason: "stop" }) }),
    },
  } as unknown as ExtensionContext;
  const saved = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = await tempDir("review-records-agent-");
  t.after(async () => {
    if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = saved;
    await closeSessionAutoMode(session);
  });
  await initializeSessionAutoMode(session, {}, "review-records");
  registerWorkMode(pi, session);
  records.push({
    type: "custom",
    customType: "pi-daddy:work-mode:v1",
    data: { version: 1, selection: { mode: "ambitious", emphases: ["depth"] } },
  });
  initializeWorkMode(pi, session, ctx, "startup", {});
  hooks.get("before_agent_start")!({ prompt: "Change the word in app", systemPromptOptions: {} }, ctx);
  await writeFile(join(cwd, "app"), "delivered\n");
  const decision = await hooks.get("agent_before_settle")!({ outcome: "completed", entries: [] }, ctx);
  const message = last(decision);
  assert.deepEqual([message?.type, message?.customType], ["custom_message", COLD_REVIEW_BLOCKERS_MESSAGE]);
  assert.equal(coldReviewFeedback(message!.content!), answer);
  assert.equal(decision.continue, true);
});
