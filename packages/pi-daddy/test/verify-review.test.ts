/**
 * The verify review (AGENTS.md decisions of 2026-12-03 and 2026-12-11): when it is on, a delivered change gets one
 * independent check at the end, armed by the change itself. It is on by the `verify` switch and in Ambitious for a
 * change of 2 or more files or 60 or more changed lines, and for any change when the user's request asks for a
 * review; Standard otherwise has none. The review rounds the model may start itself follow the stated size in both
 * modes. These are limits and arming rules; nothing here shows that a live session costs less or keeps its quality.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { execFileSync } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentBeforeSettleEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  beginReviewedRequest,
  finalReviewAssignment,
  finalReviewHold,
  finalReviewTask,
  noteReviewRequest,
  readRequestStart,
  settleReviewedRequest,
  signoffFollowsDelivery,
  startIndependentReview,
} from "../extensions/final-review.ts";
import { beginRequestSnapshot, changeSinceSnapshot } from "../extensions/request-snapshot.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import { initializeWorkMode, registerWorkMode, setWorkMode } from "../extensions/work-mode.ts";
import {
  asksForReview,
  REVIEW_MIN_FILES,
  REVIEW_MIN_LINES,
  REVIEW_ROUNDS_BY_SIZE,
  reviewRoundLimit,
  reviewRoundRefusal,
  standardWorkMode,
} from "../src/kernel/work-mode.ts";
import type { VerifyRule } from "../extensions/final-review.ts";
import { nativeOutcome } from "./final-review-harness.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const boundary = { outcome: "completed", entries: [], continue: false } as unknown as AgentBeforeSettleEvent;
const typeOf = (result: { entries?: unknown[] } | undefined) =>
  (result?.entries?.at(-1) as { customType?: string })?.customType;
const contentOf = (result: { entries?: unknown[] } | undefined) =>
  String((result?.entries?.at(-1) as { content?: unknown })?.content);
const lines = (count: number, tag = "v") =>
  Array.from({ length: count }, (_, index) => `${tag}${index}`).join("\n") + "\n";
/** What a session needs for Daddy to ask it for a verify review: delegation, depth and a `review` definition. */
const reviewer = {
  mayDelegate: true,
  maxDepth: 3,
  definitions: new Map([["review", { allowedTools: "read, grep, find, ls" }]]),
};
const owner = (extra: object = reviewer) => ({ depth: 0, ...extra }) as unknown as GrantsSession;

async function checkout() {
  const cwd = await tempDir("standard-signoff-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd });
  git("init", "--quiet");
  await writeFile(join(cwd, "app.ts"), lines(80, "app"));
  await writeFile(join(cwd, "lib.ts"), lines(80, "lib"));
  git("add", ".");
  git("commit", "-qm", "base");
  return { cwd, git };
}
/** A request of the owning parent with verify on by `rule`, as work-mode.ts starts it and before its first change. */
function verifyRequest(session: GrantsSession, cwd: string, rule: VerifyRule = "size") {
  beginReviewedRequest(session, cwd, "unread", rule);
  return readRequestStart(session);
}

// Breaks if REVIEW_ROUNDS_BY_SIZE or reviewRoundLimit (src/kernel/work-mode.ts) allows a round at small or medium
// again, or none where no size was stated, if asksForReview is widened to substrings or dropped, or if the refusal
// stops saying what happens instead (the model then retries its review).
test("the round table, the explicit-review rule and the refusal text", () => {
  assert.deepEqual(REVIEW_ROUNDS_BY_SIZE, { small: 0, medium: 0, large: 1 });
  assert.deepEqual([REVIEW_MIN_FILES, REVIEW_MIN_LINES], [2, 60]);
  for (const size of ["small", "medium"] as const) {
    assert.equal(reviewRoundLimit(size, false), 0, `${size}: no round`);
    assert.equal(reviewRoundLimit(size, true), 1, `${size}: one round when the user asks for a review`);
  }
  // Nothing asks the model for a size any more, so one it did not state is not held against its review.
  assert.equal(reviewRoundLimit(undefined, false), 1, "no size stated: one round");
  assert.equal(reviewRoundLimit(undefined, true), 1);
  assert.equal(reviewRoundLimit("large", false), 1);
  assert.equal(reviewRoundLimit("large", true), 1, "an explicit request does not add a second round");
  for (const asking of [
    "Fix the limiter and get a review of it",
    "REVIEW my change",
    "Have a reviewer look at it",
    "I want this reviewed before I merge",
    "/principal-review-branch main",
    "/skill:review",
    "Re-review after the fix",
  ])
    assert.equal(asksForReview(asking), true, asking);
  for (const other of [
    "Fix the pagination bug",
    "Add a preview pane",
    "Rename review_queue.ts to queue.ts",
    "/principal-feature add paging",
    "",
  ])
    assert.equal(asksForReview(other), false, other);
  const verified = reviewRoundRefusal("delegate", 0, true);
  assert.match(verified, /^delegate did not run: a review during the work is for large work, or one when the user/);
  assert.match(verified, /Daddy asks for one final verify review of the delivered change; do not start your own/);
  assert.match(verified, /Do not call this again: finish the work/);
  assert.doesNotMatch(verified, /state the new size/, "the refusal does not invite a larger size");
  const plain = reviewRoundRefusal("delegate", 0, false);
  assert.doesNotMatch(plain, /Daddy asks/, "no verify review promised where none will come");
  assert.match(plain, /finish the work, run the covering tests and give your final reply/);
  const spent = reviewRoundRefusal("quick_review", 1, true);
  assert.match(spent, /already had 1 review round, all it allows[\s\S]*list its remaining findings/);
  assert.match(spent, /Daddy asks for one final verify review/);
});

// Breaks if changeSinceSnapshot (extensions/request-snapshot.ts) stops counting a kind of change (edited, new,
// deleted, committed, staged), counts the user's work from before the request, or counts context lines.
test("the delivered change is measured from the request-start snapshot in files and changed lines", async () => {
  const { cwd, git } = await checkout();
  const session = owner();
  // Uncommitted work from before the request: an edit and a new file. Neither is the request's delivery.
  await writeFile(join(cwd, "lib.ts"), lines(80, "lib") + "wip\n");
  await writeFile(join(cwd, "NOTES.md"), lines(70, "note"));
  const start = (await beginRequestSnapshot(session, cwd))!;
  assert.deepEqual(changeSinceSnapshot(start, cwd), { files: 0, lines: 0 });
  await writeFile(join(cwd, "app.ts"), lines(80, "app").replace("app3\n", "changed\n"));
  assert.deepEqual(changeSinceSnapshot(start, cwd), { files: 1, lines: 2 }, "one line replaced: one out, one in");
  await writeFile(join(cwd, "new.ts"), lines(5));
  git("add", "new.ts");
  assert.deepEqual(changeSinceSnapshot(start, cwd), { files: 2, lines: 7 }, "a staged new file counts");
  git("commit", "-qam", "during the request");
  assert.deepEqual(changeSinceSnapshot(start, cwd), { files: 2, lines: 7 }, "committing changes nothing measured");
  await rm(join(cwd, "NOTES.md"));
  assert.deepEqual(changeSinceSnapshot(start, cwd), { files: 3, lines: 77 }, "deleting the user's note is a change");
  const bare = await tempDir("standard-signoff-nogit-");
  assert.equal(await beginRequestSnapshot(owner(), bare), undefined, "no Git: no snapshot");
});

// Breaks if armByDelivery (extensions/final-review.ts) is removed or stops being called by settleReviewedRequest, if
// its threshold moves, or if it arms on an aborted run or on work that predates the request.
test("verify by size arms on the delivered change: two files or sixty changed lines, nothing below", async () => {
  const fixture = async () => {
    const { cwd, git } = await checkout();
    const session = owner();
    await verifyRequest(session, cwd);
    return { cwd, git, session };
  };
  const small = await fixture();
  await writeFile(join(small.cwd, "app.ts"), lines(80, "app").replace("app3\n", "changed\n"));
  assert.equal(settleReviewedRequest(small.session, boundary), undefined, "one file, two lines: no hold");
  assert.equal(finalReviewHold(small.session, small.cwd), undefined);
  assert.equal(finalReviewAssignment(small.session, "review", small.cwd), undefined, "and no review");

  const twoFiles = await fixture();
  await writeFile(join(twoFiles.cwd, "app.ts"), lines(80, "app") + "a\n");
  await writeFile(join(twoFiles.cwd, "lib.ts"), lines(80, "lib") + "b\n");
  const hold = settleReviewedRequest(twoFiles.session, boundary);
  assert.equal(typeOf(hold), "pi-daddy-final-review");
  assert.equal(hold?.continue, true);
  assert.match(
    contentOf(hold),
    /this request changed 2 files \(2 lines added or removed\) and no independent review has seen/,
  );
  assert.match(contentOf(hold), /delegate with agent "review" and a task, and no other argument/);
  assert.equal(finalReviewHold(twoFiles.session, twoFiles.cwd), "open");

  const under = await fixture();
  await writeFile(join(under.cwd, "app.ts"), lines(80, "app") + lines(59, "added"));
  assert.equal(settleReviewedRequest(under.session, boundary), undefined, "one file, 59 changed lines: no hold");
  const sixty = await fixture();
  await writeFile(join(sixty.cwd, "app.ts"), lines(80, "app") + lines(60, "added"));
  assert.equal(typeOf(settleReviewedRequest(sixty.session, boundary)), "pi-daddy-final-review", "one file, 60 lines");

  const deleted = await fixture();
  deleted.git("rm", "-q", "app.ts", "lib.ts");
  assert.equal(typeOf(settleReviewedRequest(deleted.session, boundary)), "pi-daddy-final-review", "two deleted");
  const committed = await fixture();
  await writeFile(join(committed.cwd, "app.ts"), lines(80, "app") + "a\n");
  await writeFile(join(committed.cwd, "added.ts"), "export const added = 1;\n");
  committed.git("add", ".");
  committed.git("commit", "-qm", "delivered");
  assert.equal(typeOf(settleReviewedRequest(committed.session, boundary)), "pi-daddy-final-review", "committed");

  // An interrupted or failed run is not a delivery to sign off: it settles as it did before this rule.
  for (const outcome of ["aborted", "error"]) {
    const stopped = await fixture();
    await writeFile(join(stopped.cwd, "app.ts"), lines(80, "app") + "a\n");
    await writeFile(join(stopped.cwd, "lib.ts"), lines(80, "lib") + "b\n");
    assert.equal(settleReviewedRequest(stopped.session, { ...boundary, outcome } as never), undefined, outcome);
  }

  // The user's uncommitted work from before the request is not the delivery, however large.
  const { cwd } = await checkout();
  await writeFile(join(cwd, "lib.ts"), lines(80, "lib") + lines(90, "wip"));
  await writeFile(join(cwd, "NOTES.md"), lines(70, "note"));
  const dirty = owner();
  await verifyRequest(dirty, cwd);
  await writeFile(join(cwd, "app.ts"), lines(80, "app") + "a\n");
  assert.equal(settleReviewedRequest(dirty, boundary), undefined, "a one-line change beside 160 lines of WIP");
});

// Breaks if a request that asks for a review stops getting the verify review of whatever it delivered, if one that
// delivered nothing is held, or if verify off arms anything: not the delivery, not a review that ran (decision
// 2026-12-11: Standard's sign-off review fixed none of 11 wrong deliveries in the runs read that day).
test("verify any holds any delivered change; verify off holds none, whatever ran", async () => {
  const { cwd } = await checkout();
  const asked = owner();
  await verifyRequest(asked, cwd, "any");
  assert.equal(settleReviewedRequest(asked, boundary), undefined, "nothing delivered: no hold");
  await writeFile(join(cwd, "app.ts"), lines(80, "app").replace("app3\n", "changed\n"));
  const hold = settleReviewedRequest(asked, boundary);
  assert.equal(typeOf(hold), "pi-daddy-final-review", "one file, two lines");
  assert.match(
    contentOf(hold),
    /the request asks for a review, this request changed 1 file \(2 lines added or removed\)/,
  );

  const other = await checkout();
  const off = owner();
  await verifyRequest(off, other.cwd, "off");
  assert.equal(signoffFollowsDelivery(off), false);
  await writeFile(join(other.cwd, "app.ts"), lines(80, "app") + lines(200, "added"));
  await writeFile(join(other.cwd, "lib.ts"), lines(80, "lib") + "b\n");
  assert.equal(settleReviewedRequest(off, boundary), undefined, "a large change: no hold");
  noteReviewRequest(off, "review", other.cwd);
  startIndependentReview(off, "review", other.cwd, ["tool:read"], "exec:worker-review");
  assert.equal(settleReviewedRequest(off, boundary), undefined, "a review that ran arms nothing either");
  assert.equal(finalReviewAssignment(off, "review", other.cwd), undefined, "and there is no review to assign");
  const bare = await tempDir("verify-off-bare-");
  const unversioned = owner();
  await verifyRequest(unversioned, bare, "off");
  await writeFile(join(bare, "a.ts"), lines(80));
  noteReviewRequest(unversioned, "review", bare);
  assert.equal(settleReviewedRequest(unversioned, boundary), undefined, "no Git and verify off: no hold");
});

// Breaks if signoffFollowsDelivery (extensions/final-review.ts) stops requiring what the rule relies on. Without a
// start snapshot the delivery cannot be told from work that was already there (a dirty checkout would be held on a
// question); without a `review` child the hold asks for a call that cannot run and the request ends BLOCKED.
test("the rule needs a start snapshot and a reviewer it can ask; without either a review that ran arms it", async () => {
  const { cwd } = await checkout();
  const change = async () => {
    await writeFile(join(cwd, "app.ts"), lines(80, "app") + `${Math.random()}\n`);
    await writeFile(join(cwd, "lib.ts"), lines(80, "lib") + `${Math.random()}\n`);
  };
  const able = owner();
  await verifyRequest(able, cwd);
  assert.equal(signoffFollowsDelivery(able), true);
  const unable: [string, object][] = [
    ["no review definition", { ...reviewer, definitions: new Map([["build", { allowedTools: "read, edit" }]]) }],
    ["a review skill that declares no allowed-tools", { ...reviewer, definitions: new Map([["review", {}]]) }],
    ["no tool:delegate", { ...reviewer, mayDelegate: false }],
    ["spawning disabled", { ...reviewer, maxDepth: 0 }],
  ];
  for (const [label, extra] of unable) {
    const session = owner(extra);
    await verifyRequest(session, cwd);
    assert.equal(signoffFollowsDelivery(session), false, label);
    await change();
    assert.equal(settleReviewedRequest(session, boundary), undefined, `${label}: a large change is not held`);
    noteReviewRequest(session, "review", cwd);
    assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review", `${label}: a review arms`);
  }
  // No snapshot (here: no Git): the older rule, and its fail-closed result once a review ran.
  const bare = await tempDir("standard-signoff-bare-");
  const unversioned = owner();
  await verifyRequest(unversioned, bare);
  assert.equal(signoffFollowsDelivery(unversioned), false);
  await writeFile(join(bare, "a.ts"), lines(80));
  await writeFile(join(bare, "b.ts"), lines(80));
  assert.equal(settleReviewedRequest(unversioned, boundary), undefined, "no Git: no hold by delivery");
  noteReviewRequest(unversioned, "review", bare);
  assert.equal(typeOf(settleReviewedRequest(unversioned, boundary)), "pi-daddy-final-review-blocked");
  // A child session has no reviewed request at all.
  const child = owner({ ...reviewer, depth: 1 });
  await verifyRequest(child, cwd);
  assert.equal(signoffFollowsDelivery(child), false);
  assert.equal(settleReviewedRequest(child, boundary), undefined);
});

// Breaks if noteReviewRequest or startIndependentReview (extensions/final-review.ts) arms the verify review where the
// delivery can be measured: a review of a small change would be followed by a second review of the same change.
test("where the delivery is measured, a review during the work does not arm the verify review; the change does", async () => {
  const { cwd } = await checkout();
  const session = owner();
  await verifyRequest(session, cwd);
  await writeFile(join(cwd, "app.ts"), lines(80, "app") + "a\n");
  noteReviewRequest(session, "review", cwd);
  assert.equal(startIndependentReview(session, "review-security", cwd, ["tool:read"], "advisory"), undefined);
  assert.equal(settleReviewedRequest(session, boundary), undefined, "a reviewed one-line change settles");
  await writeFile(join(cwd, "lib.ts"), lines(80, "lib") + "b\n");
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review", "the second file arms it");
});

// Breaks if an armed hold stops using the sign-off rules: the complete review with the instruction to fix a FAIL, the
// fix check of only the changed files after a FAIL with the review's words shown and fix-first wording (decision
// 2026-12-06, built in since 2026-12-11), the change check after a PASS, and BLOCKED after two failures.
test("after arming: fix first, fix check, change check, two failures settle BLOCKED", async () => {
  const fixture = async () => {
    const { cwd } = await checkout();
    const session = owner();
    await verifyRequest(session, cwd);
    await writeFile(join(cwd, "app.ts"), lines(80, "app") + "a\n");
    await writeFile(join(cwd, "lib.ts"), lines(80, "lib") + "b\n");
    const first = settleReviewedRequest(session, boundary);
    assert.equal(typeOf(first), "pi-daddy-final-review");
    assert.match(contentOf(first), /If the review answers VERDICT: FAIL, do not stop there/);
    assert.match(contentOf(first), /Blockers are to be fixed; notes are not/);
    const review = async (paths: string[], verdict = "VERDICT: PASS") => {
      const assignment = finalReviewAssignment(session, "review", cwd)!;
      startIndependentReview(session, "review", cwd, ["tool:read"], "signoff", assignment)!.finish(
        await nativeOutcome(cwd, paths, verdict),
      );
      return assignment;
    };
    return { cwd, session, review };
  };
  const failing = "VERDICT: FAIL\n- [BLOCKER] app.ts: empty input crashes";
  const passes = await fixture();
  const complete = await passes.review(["app.ts", "lib.ts"]);
  assert.deepEqual(JSON.parse(complete.files!.material).readInFull, ["app.ts", "lib.ts"], "the complete delivery");
  assert.match(finalReviewTask(complete), /DADDY FINAL SIGN-OFF ASSIGNMENT/);
  assert.equal(typeOf(settleReviewedRequest(passes.session, boundary)), "pi-daddy-final-review-passed");
  await writeFile(join(passes.cwd, "app.ts"), lines(80, "app") + "tidied\n");
  assert.equal(typeOf(settleReviewedRequest(passes.session, boundary)), "pi-daddy-final-review");
  const change = finalReviewAssignment(passes.session, "review", passes.cwd)!;
  assert.equal(change.changeCheck, true, "after a PASS a later change gets a change check");
  assert.deepEqual(JSON.parse(change.files!.material).readInFull, ["app.ts"]);

  const fixed = await fixture();
  await fixed.review(["app.ts", "lib.ts"], failing);
  await writeFile(join(fixed.cwd, "app.ts"), lines(80, "app") + "fixed\n");
  const fixHold = settleReviewedRequest(fixed.session, boundary);
  assert.equal(typeOf(fixHold), "pi-daddy-final-review");
  assert.match(contentOf(fixHold), /The review said:\nVERDICT: FAIL[\s\S]*Fix each blocker in the code now/);
  assert.match(contentOf(fixHold), /Then make this call, once/);
  const fix = finalReviewAssignment(fixed.session, "review", fixed.cwd)!;
  assert.equal(fix.fixCheck, failing, "after a FAIL the fix gets a fix check");
  assert.deepEqual(JSON.parse(fix.files!.material).readInFull, ["app.ts"], "of only the changed files");
  await fixed.review(["app.ts"]);
  assert.equal(typeOf(settleReviewedRequest(fixed.session, boundary)), "pi-daddy-final-review-passed");

  const blocked = await fixture();
  await blocked.review(["app.ts", "lib.ts"], failing);
  await writeFile(join(blocked.cwd, "app.ts"), lines(80, "app") + "still wrong\n");
  await blocked.review(["app.ts"], failing);
  assert.equal(finalReviewHold(blocked.session, blocked.cwd), "spent");
  const end = settleReviewedRequest(blocked.session, boundary);
  assert.equal(typeOf(end), "pi-daddy-final-review-blocked");
  assert.match(contentOf(end), /all 2 sign-off reviews/);
});

/** The owning parent with the real hooks of registerWorkMode, able to be asked for a verify review. */
async function hooked(t: { after: (fn: () => unknown) => void }, extra: object = reviewer, tools?: string[]) {
  const { cwd } = await checkout();
  const session = {
    episodeId: "standard-signoff",
    ownerBound: true,
    depth: 0,
    reloadLifecycle: { root: {} },
    ...extra,
  } as unknown as GrantsSession;
  const hooks = new Map<string, (...args: any[]) => any>();
  const records: unknown[] = [];
  const pi = {
    appendEntry: (customType: string, data: unknown) => records.push({ type: "custom", customType, data }),
    on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler),
    registerCommand: () => {},
    ...(tools
      ? {
          getActiveTools: () => [...tools],
          setActiveTools: (names: string[]) => tools.splice(0, tools.length, ...names),
          getAllTools: () => [{ name: "delegate" }, { name: "read" }],
        }
      : {}),
  } as unknown as ExtensionAPI;
  const ctx = {
    sessionManager: { getSessionId: () => "signoff-native", getEntries: () => records, getBranch: () => records },
    ui: { notify: () => {} },
    cwd,
    model: { provider: "fixture", id: "active" },
  } as unknown as ExtensionContext;
  await initializeSessionAutoMode(session, {}, "signoff-native");
  t.after(() => closeSessionAutoMode(session));
  registerWorkMode(pi, session);
  initializeWorkMode(pi, session, ctx, "startup", {});
  return {
    cwd,
    session,
    // The map above keeps one `tool_call` hook, the review limits. The hook ahead of it reads the start of the request
    // before any call that can change something (request-start.test.ts); `deliver` stands for such calls.
    start: (prompt = "Build the limiter") => {
      hooks.get("before_agent_start")!({ prompt, systemPromptOptions: { sections: {} } }, ctx);
      return readRequestStart(session);
    },
    typed: (text: string) => hooks.get("input")!({ type: "input", text, source: "interactive" }, ctx),
    say: (text: string) =>
      hooks.get("message_end")!({ message: { role: "assistant", content: [{ type: "text", text }] } }),
    call: (toolName: string, input: unknown = {}) =>
      hooks.get("tool_call")!({ type: "tool_call", toolCallId: "c", toolName, input }, ctx),
    settle: () => hooks.get("agent_before_settle")!({ ...boundary }, ctx),
    settled: () => hooks.get("agent_settled")!(),
    deliver: async (files: string[]) => {
      for (const file of files) await writeFile(join(cwd, file), lines(80, file) + `${Math.random()}\n`);
    },
  };
}
/** PI_DADDY_FEATURES for the test, so the operator's saved settings play no part. */
const features = (t: { after: (fn: () => unknown) => void }, names: string) => {
  const previous = process.env.PI_DADDY_FEATURES;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_DADDY_FEATURES;
    else process.env.PI_DADDY_FEATURES = previous;
  });
  process.env.PI_DADDY_FEATURES = names;
};
const reviewCalls: [string, unknown][] = [
  ["delegate", { agent: "review" }],
  ["delegate", { agent: "review-security" }],
  ["delegate_all", { children: [{ agent: "build" }, { agent: "review-perf" }] }],
  ["quick_review", { role: "review" }],
];

// Breaks if Standard asks for a verify review again without the switch or a request for one (decision 2026-12-11),
// if the `verify` switch stops arming it by the delivered change, or if a review the model starts below large runs.
// Where no size was stated, one review of its own runs and a second does not.
test("Standard: no verify review by default; with the switch, one hold for a large enough change", async (t) => {
  const f = await hooked(t);
  features(t, "");
  for (const size of ["Size: small (one file)", "Size: medium"]) {
    await f.start();
    f.say(`${size}. Wrote the code.`);
    for (const [tool, input] of reviewCalls) {
      const refused = f.call(tool, input);
      assert.equal(refused?.block, true, `${size}: ${tool} ${JSON.stringify(input)}`);
      assert.doesNotMatch(refused.reason, /Daddy asks/, "no verify review is promised");
    }
    assert.equal(f.call("delegate", { agent: "build" }), undefined, "other work is not a review");
    assert.equal(f.call("quick_review", { role: "architect" }), undefined);
    await f.deliver(["app.ts", "lib.ts"]);
    assert.equal(await f.settle(), undefined, `${size}: no hold`);
    f.settled();
  }
  await f.start();
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "no size stated: one review of its own");
  assert.match(f.call("quick_review", { role: "review" }).reason, /already had 1 review round/);
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(await f.settle(), undefined, "no size stated: no hold");
  f.settled();
  process.env.PI_DADDY_FEATURES = "verify";
  await f.start();
  f.say("Size: medium. Wrote the code.");
  assert.match(f.call("delegate", { agent: "review" }).reason, /Daddy asks for one final verify review/);
  await f.deliver(["app.ts", "lib.ts"]);
  const hold = await f.settle();
  assert.equal(typeOf(hold), "pi-daddy-final-review", "the switch holds the delivered change");
  assert.equal(hold.continue, true);
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "the verify review Daddy asked for runs");
  assert.equal(f.call("quick_review", { role: "review" })?.block, true, "any other review is still refused");
  f.settled();
  await f.start();
  f.say("Size: large. Changed app.ts.");
  await f.deliver(["app.ts"]);
  assert.equal(await f.settle(), undefined, "one file, two changed lines: below the size");
});

// Breaks if the budget stops reading the user's own words (asksForReview on the typed input in
// extensions/work-mode.ts and review-budget.ts), reads Pi's expanded workflow prompt instead (every /principal-feature
// request would then count as asking for a review), or a request that asks stops getting the verify review.
test("a request that itself asks for a review gets one round and the verify review; a workflow prompt does not", async (t) => {
  const f = await hooked(t);
  features(t, "");
  await f.start("Build the limiter, then get a review of it");
  f.say("Size: medium");
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "the review the user asked for");
  const second = f.call("quick_review", { role: "review" });
  assert.equal(second?.block, true, "one, not two");
  assert.match(second.reason, /already had 1 review round/);
  await f.deliver(["app.ts"]);
  assert.equal(typeOf(await f.settle()), "pi-daddy-final-review", "any delivered change is held");
  f.settled();
  // Pi expands `/principal-feature <task>` into Principal's workflow text, which says "review" throughout.
  const expanded =
    "Execute this workflow for: add paging\n4. **Independent review when warranted.** Run a cold review.";
  f.typed("/principal-feature add paging");
  await f.start(expanded);
  f.say("Size: medium");
  assert.equal(f.call("delegate", { agent: "review" })?.block, true, "the template's wording is not the user asking");
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(await f.settle(), undefined, "and asks for no verify review");
  f.settled();
  f.typed("/principal-review-branch main");
  await f.start("Review the current branch diff against main.");
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "the user typed a review command");
  f.settled();
  await f.start(expanded);
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "no typed text seen: the prompt itself is read");
  f.settled();
  f.typed("please review this");
  await f.start("Fix the pagination bug");
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "the typed text is this request's");
  f.settled();
  await f.start("Fix the pagination bug");
  f.say("Size: small");
  assert.equal(f.call("delegate", { agent: "review" })?.block, true, "and is not carried to the next request");
  f.settled();
});

// Breaks if a refused review is started or demanded anyway: by the model, by Ambitious or by the `verify` switch.
test("a request that refuses a review gets none; one that only uses the word may have one and is not held", async (t) => {
  const f = await hooked(t);
  for (const [mode, names] of [
    ["standard", ""],
    ["standard", "verify"],
    ["ambitious", ""],
  ] as const) {
    features(t, names);
    setWorkMode(f.session, mode === "ambitious" ? { mode, emphases: [] } : standardWorkMode(), "session");
    await f.start("Fix the limiter, no review needed");
    for (const [tool, input] of reviewCalls)
      assert.equal(f.call(tool, input)?.block, true, `${mode} ${names}: ${tool}`);
    f.say("Size: large");
    assert.equal(f.call("delegate", { agent: "review" })?.block, true, "not for large work either");
    await f.deliver(["app.ts", "lib.ts"]);
    assert.equal(await f.settle(), undefined, `${mode} ${names}: no hold`);
    f.settled();
  }
  features(t, "");
  setWorkMode(f.session, standardWorkMode(), "session");
  await f.start("Fix the reviews page");
  f.say("Size: small. Wrote the code.");
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(await f.settle(), undefined, "a page about reviews: no hold");
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "but a review is allowed");
  f.settled();
});

// Breaks if the change goes through without the review that these words demand.
test("the delivery of a request that requires a review is held for one", async (t) => {
  const f = await hooked(t);
  features(t, "");
  await f.start("Fix the typo. I require a code review.");
  f.say("Size: small. Fixed the typo.");
  await f.deliver(["app.ts"]);
  const hold = await f.settle();
  assert.equal(typeOf(hold), "pi-daddy-final-review");
  assert.equal(hold.continue, true);
  assert.equal(finalReviewHold(f.session, f.cwd), "open");
});

// Breaks if the model may start a review, or Ambitious demands one, although the user wants no second agent for it.
test("a second agent that the user turned down for the review is neither started nor asked for", async (t) => {
  const f = await hooked(t);
  features(t, "");
  for (const mode of [standardWorkMode(), { mode: "ambitious" as const, emphases: [] }]) {
    setWorkMode(f.session, mode, "session");
    await f.start("Fix the typo. Do not use a second agent to review it.");
    for (const [tool, input] of reviewCalls) assert.equal(f.call(tool, input)?.block, true, `${mode.mode}: ${tool}`);
    f.say("Size: small. Fixed the typo.");
    await f.deliver(["app.ts", "lib.ts"]);
    assert.equal(await f.settle(), undefined, `${mode.mode}: no hold`);
    f.settled();
  }
});

// Breaks if a heading of the document that the request is about counts as the user's own word.
test("a heading of a document that speaks of a review does not hold the delivery", async (t) => {
  const f = await hooked(t);
  features(t, "");
  await f.start("Fix the typo in guide.md:\n\n# Review the document\n\nOpen teh file and sign it.");
  f.say("Size: small. Fixed the typo.");
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(await f.settle(), undefined);
  assert.equal(finalReviewHold(f.session, f.cwd), undefined);
});

// Breaks if Ambitious stops turning the verify review on, or if an owner that cannot answer a hold (no reviewer, or
// `delegate` not among its active tools) is held by its delivery.
test("Ambitious: the verify review of every change of size; an owner that cannot be asked is not held", async (t) => {
  const f = await hooked(t);
  features(t, "");
  setWorkMode(f.session, { mode: "ambitious", emphases: [] }, "session");
  await f.start();
  f.say("Size: medium. Wrote the code.");
  assert.equal(f.call("delegate", { agent: "review" })?.block, true, "Ambitious medium: no round of its own");
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(typeOf(await f.settle()), "pi-daddy-final-review", "Ambitious: the delivery is held");
  f.settled();
  await f.start();
  f.say("Size: small. Changed app.ts.");
  await f.deliver(["app.ts"]);
  assert.equal(await f.settle(), undefined, "a change below the size is not");
  f.settled();
  setWorkMode(f.session, standardWorkMode(), "session");
  await f.start();
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(await f.settle(), undefined, "back in Standard: no hold");
  f.settled();
  const alone = await hooked(t, { mayDelegate: true, maxDepth: 3, definitions: new Map() });
  setWorkMode(alone.session, { mode: "ambitious", emphases: [] }, "session");
  await alone.start();
  await alone.deliver(["app.ts", "lib.ts"]);
  assert.equal(await alone.settle(), undefined, "no reviewer to ask: a delivery alone is not held");
  // The same when the operator's tool selection leaves out `delegate`, the tool a hold asks for.
  const narrowed = await hooked(t, reviewer, ["read", "edit", "quick_review"]);
  setWorkMode(narrowed.session, { mode: "ambitious", emphases: [] }, "session");
  await narrowed.start();
  await narrowed.deliver(["app.ts", "lib.ts"]);
  assert.equal(await narrowed.settle(), undefined, "`delegate` inactive: no hold that could not be answered");
  const selected = await hooked(t, reviewer, ["read", "edit", "delegate"]);
  setWorkMode(selected.session, { mode: "ambitious", emphases: [] }, "session");
  await selected.start();
  await selected.deliver(["app.ts", "lib.ts"]);
  assert.equal(typeOf(await selected.settle()), "pi-daddy-final-review", "`delegate` active: held");
});

// Breaks if a request that may owe a review starts without `delegate` where Pi's tool_search would load it later: the
// final review was then never asked for, in Ambitious and with the switch too.
test("with tool_search on, a request that may owe a review starts with `delegate`; any other does not", async (t) => {
  features(t, "");
  const tools = ["read", "edit", "tool_search"];
  const f = await hooked(t, reviewer, tools);
  await f.start("Fix the pagination bug");
  assert.deepEqual(tools, ["read", "edit", "tool_search"], "Standard, no review asked for");
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(await f.settle(), undefined);
  f.settled();
  await f.start("Fix the pagination bug and have it reviewed");
  assert.ok(tools.includes("delegate"), "the user asks for a review");
  await f.deliver(["app.ts"]);
  assert.equal(typeOf(await f.settle()), "pi-daddy-final-review");
  f.settled();
  tools.splice(0, tools.length, "read", "edit", "tool_search");
  setWorkMode(f.session, { mode: "ambitious", emphases: [] }, "session");
  await f.start("Fix the pagination bug");
  assert.ok(tools.includes("delegate"), "Ambitious");
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(typeOf(await f.settle()), "pi-daddy-final-review");
});
