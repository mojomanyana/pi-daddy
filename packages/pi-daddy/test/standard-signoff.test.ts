/**
 * Standard gives a delivered change one independent check, the final sign-off review (AGENTS.md decision of
 * 2026-12-03, "Standard: one independent check, the sign-off, armed by the delivered change"). What forces it: in the
 * 2026-12 benchmark runs a complex task cost plain Pi about 7 model calls and Standard 17 to 18, in the sequence
 * build, review, fix, sign-off review, fix, fix check, and two same-model reviews of one task contradicted each other.
 * These are limits and arming rules; nothing here shows that a live session costs less or keeps its quality.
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
  STANDARD_REVIEW_ROUNDS_BY_SIZE,
  standardReviewRoundLimit,
  standardReviewRoundRefusal,
  standardWorkMode,
} from "../src/kernel/work-mode.ts";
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
/** What a session needs for Daddy to ask it for a sign-off review: delegation, depth and a `review` definition. */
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
/** A Standard request of the owning parent, started as work-mode.ts starts it. */
function standardRequest(session: GrantsSession, cwd: string) {
  beginReviewedRequest(session, cwd, beginRequestSnapshot(session, cwd), true);
}

// Breaks if STANDARD_REVIEW_ROUNDS_BY_SIZE or standardReviewRoundLimit (src/kernel/work-mode.ts) allows a round at
// small, medium or unsized again, if asksForReview is widened to substrings or dropped, or if the refusal stops
// saying what happens instead (the model then retries its review).
test("Standard's round table, the explicit-review rule and the refusal text", () => {
  assert.deepEqual(STANDARD_REVIEW_ROUNDS_BY_SIZE, { small: 0, medium: 0, large: 1 });
  assert.deepEqual(REVIEW_ROUNDS_BY_SIZE, { small: 0, medium: 1, large: 2 }, "Ambitious keeps its table");
  assert.equal(reviewRoundLimit(undefined), 2, "and two rounds when unsized");
  assert.deepEqual([REVIEW_MIN_FILES, REVIEW_MIN_LINES], [2, 60]);
  for (const size of ["small", "medium", undefined] as const) {
    assert.equal(standardReviewRoundLimit(size, false), 0, `${size}: no round`);
    assert.equal(standardReviewRoundLimit(size, true), 1, `${size}: one round when the user asks for a review`);
  }
  assert.equal(standardReviewRoundLimit("large", false), 1);
  assert.equal(standardReviewRoundLimit("large", true), 1, "an explicit request does not add a second round");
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
  const first = standardReviewRoundRefusal("delegate", 0);
  assert.match(first, /^delegate did not run: in Standard a delivered change gets one independent check/);
  assert.match(first, /Daddy asks for one final sign-off review when the change is large enough/);
  assert.match(first, /2 or more files, or 60 or more changed lines\); do not start your own/);
  assert.match(first, /Do not call this again: finish the work/);
  assert.doesNotMatch(first, /state the new size/, "the refusal does not invite a larger size");
  const spent = standardReviewRoundRefusal("quick_review", 1);
  assert.match(spent, /already had 1 review round, all Standard allows[\s\S]*list its remaining findings/);
  assert.match(spent, /Daddy asks for one final sign-off review when the change is large enough/);
});

// Breaks if changeSinceSnapshot (extensions/request-snapshot.ts) stops counting a kind of change (edited, new,
// deleted, committed, staged), counts the user's work from before the request, or counts context lines.
test("the delivered change is measured from the request-start snapshot in files and changed lines", async () => {
  const { cwd, git } = await checkout();
  const session = owner();
  // Uncommitted work from before the request: an edit and a new file. Neither is the request's delivery.
  await writeFile(join(cwd, "lib.ts"), lines(80, "lib") + "wip\n");
  await writeFile(join(cwd, "NOTES.md"), lines(70, "note"));
  const start = beginRequestSnapshot(session, cwd)!;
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
  assert.equal(beginRequestSnapshot(owner(), bare), undefined, "no Git: no snapshot");
});

// Breaks if armByDelivery (extensions/final-review.ts) is removed or stops being called by settleReviewedRequest
// (Standard would then get no independent check at all, since its review rounds are gone), if its threshold moves,
// or if it arms on an aborted run, on work that predates the request, or outside Standard.
test("Standard arms sign-off by the delivered change: two files or sixty changed lines, nothing below", async () => {
  const fixture = async () => {
    const { cwd, git } = await checkout();
    const session = owner();
    standardRequest(session, cwd);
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
  standardRequest(dirty, cwd);
  await writeFile(join(cwd, "app.ts"), lines(80, "app") + "a\n");
  assert.equal(settleReviewedRequest(dirty, boundary), undefined, "a one-line change beside 160 lines of WIP");
});

// Breaks if: feature `nosignoff` stops switching the sign-off off, switches it off when it is not named (the default,
// an empty list, `all`), or leaves the refusal of a worker's own review promising a sign-off that will not come. It
// exists to measure the guards without the review (2026-12-08); it is no default.
test("with nosignoff named, a delivered change owes no sign-off review; otherwise the rule stands", async (t) => {
  const before = process.env.PI_DADDY_FEATURES;
  t.after(() => {
    if (before === undefined) delete process.env.PI_DADDY_FEATURES;
    else process.env.PI_DADDY_FEATURES = before;
  });
  const large = async () => {
    const { cwd } = await checkout();
    const session = owner();
    standardRequest(session, cwd);
    await writeFile(join(cwd, "app.ts"), lines(80, "app") + lines(200, "added"));
    await writeFile(join(cwd, "lib.ts"), lines(80, "lib") + "b\n");
    return { cwd, session };
  };
  for (const named of ["nosignoff", "editcheck,brief,answer,nosignoff"]) {
    process.env.PI_DADDY_FEATURES = named;
    const off = await large();
    assert.equal(settleReviewedRequest(off.session, boundary), undefined, `${named}: no hold`);
    assert.equal(finalReviewHold(off.session, off.cwd), undefined);
    assert.equal(finalReviewAssignment(off.session, "review", off.cwd), undefined, "and no review to assign");
  }
  for (const named of ["", "all", "editcheck,brief,answer,fixfirst"]) {
    process.env.PI_DADDY_FEATURES = named;
    const on = await large();
    assert.equal(typeOf(settleReviewedRequest(on.session, boundary)), "pi-daddy-final-review", `"${named}": held`);
  }
  // Where sign-off cannot follow the delivery (here: no Git, so no start snapshot) a review that ran arms it. With
  // the switch named, a Standard request owes none there either (2026-12-10): in the switch's first live run a
  // worker's own quick_review armed a sign-off in two of nine sessions. Ambitious keeps its rule under the switch.
  const unversioned = async (standard: boolean, by: "noted" | "started") => {
    const bare = await tempDir("standard-signoff-off-");
    const session = owner();
    beginReviewedRequest(session, bare, beginRequestSnapshot(session, bare), standard);
    assert.equal(signoffFollowsDelivery(session), false);
    await writeFile(join(bare, "a.ts"), lines(80));
    if (by === "noted") noteReviewRequest(session, "review", bare);
    else startIndependentReview(session, "review", bare, ["tool:read"], "exec:worker-review");
    return settleReviewedRequest(session, boundary);
  };
  for (const by of ["noted", "started"] as const) {
    process.env.PI_DADDY_FEATURES = "editcheck,brief,answer,nosignoff";
    assert.equal(await unversioned(true, by), undefined, `switch named, Standard, review ${by}: no hold`);
    assert.ok(await unversioned(false, by), `switch named, not Standard, review ${by}: the rule stands`);
    process.env.PI_DADDY_FEATURES = "editcheck,brief,answer";
    assert.ok(await unversioned(true, by), `switch not named, Standard, review ${by}: the rule stands`);
  }
  // A worker that starts its own review is told the truth in either case.
  const plain = standardReviewRoundRefusal("delegate", 0);
  const off = standardReviewRoundRefusal("delegate", 0, true);
  assert.match(plain, /Daddy asks for one final sign-off review/);
  assert.match(off, /the sign-off review is switched off in this session/);
  assert.doesNotMatch(off, /Daddy asks|Daddy starts it/);
  assert.match(off, /finish the work, run the covering tests and give your final reply/);
  assert.doesNotMatch(standardReviewRoundRefusal("quick_review", 1, true), /Daddy asks|sign-off/);
  assert.match(standardReviewRoundRefusal("quick_review", 1, true), /already had 1 review round/);
  assert.equal(standardReviewRoundRefusal("delegate", 0, false), plain, "unchanged when the switch is not on");
});

// Breaks if signoffFollowsDelivery (extensions/final-review.ts) stops requiring what the rule relies on. Without a
// start snapshot the delivery cannot be told from work that was already there (a dirty checkout would be held on a
// question); without a `review` child the hold asks for a call that cannot run and the request ends BLOCKED.
test("the rule needs a start snapshot and a reviewer it can ask; without either Standard keeps the older rule", async () => {
  const { cwd } = await checkout();
  const change = async () => {
    await writeFile(join(cwd, "app.ts"), lines(80, "app") + `${Math.random()}\n`);
    await writeFile(join(cwd, "lib.ts"), lines(80, "lib") + `${Math.random()}\n`);
  };
  const able = owner();
  standardRequest(able, cwd);
  assert.equal(signoffFollowsDelivery(able), true);
  const unable: [string, object][] = [
    ["no review definition", { ...reviewer, definitions: new Map([["build", { allowedTools: "read, edit" }]]) }],
    ["a review skill that declares no allowed-tools", { ...reviewer, definitions: new Map([["review", {}]]) }],
    ["no tool:delegate", { ...reviewer, mayDelegate: false }],
    ["spawning disabled", { ...reviewer, maxDepth: 0 }],
  ];
  for (const [label, extra] of unable) {
    const session = owner(extra);
    standardRequest(session, cwd);
    assert.equal(signoffFollowsDelivery(session), false, label);
    await change();
    assert.equal(settleReviewedRequest(session, boundary), undefined, `${label}: a large change is not held`);
    noteReviewRequest(session, "review", cwd);
    assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review", `${label}: a review arms`);
  }
  // Ambitious, and any request not marked Standard: unchanged, armed by a review and never by the delivery.
  const ambitious = owner();
  beginReviewedRequest(ambitious, cwd, beginRequestSnapshot(ambitious, cwd));
  assert.equal(signoffFollowsDelivery(ambitious), false);
  await change();
  assert.equal(settleReviewedRequest(ambitious, boundary), undefined, "Ambitious: no hold by delivery");
  noteReviewRequest(ambitious, "review-perf", cwd);
  assert.equal(typeOf(settleReviewedRequest(ambitious, boundary)), "pi-daddy-final-review", "Ambitious: review arms");
  // No snapshot (here: no Git): the older rule, and its fail-closed result once a review ran.
  const bare = await tempDir("standard-signoff-bare-");
  const unversioned = owner();
  standardRequest(unversioned, bare);
  assert.equal(signoffFollowsDelivery(unversioned), false);
  await writeFile(join(bare, "a.ts"), lines(80));
  await writeFile(join(bare, "b.ts"), lines(80));
  assert.equal(settleReviewedRequest(unversioned, boundary), undefined, "no Git: no hold by delivery");
  noteReviewRequest(unversioned, "review", bare);
  assert.equal(typeOf(settleReviewedRequest(unversioned, boundary)), "pi-daddy-final-review-blocked");
  // A child session has no reviewed request at all.
  const child = owner({ ...reviewer, depth: 1 });
  standardRequest(child, cwd);
  assert.equal(signoffFollowsDelivery(child), false);
  assert.equal(settleReviewedRequest(child, boundary), undefined);
});

// Breaks if noteReviewRequest or startIndependentReview (extensions/final-review.ts) arms sign-off in Standard again:
// a requested review of a small change would be followed by a second, sign-off review of the same small change.
test("in Standard a review during the work does not arm sign-off; only the delivered change does", async () => {
  const { cwd } = await checkout();
  const session = owner();
  standardRequest(session, cwd);
  await writeFile(join(cwd, "app.ts"), lines(80, "app") + "a\n");
  noteReviewRequest(session, "review", cwd);
  assert.equal(startIndependentReview(session, "review-security", cwd, ["tool:read"], "advisory"), undefined);
  assert.equal(settleReviewedRequest(session, boundary), undefined, "a reviewed one-line change settles");
  await writeFile(join(cwd, "lib.ts"), lines(80, "lib") + "b\n");
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review", "the second file arms it");
});

// Breaks if a delivery-armed hold stops using the sign-off rules that already existed: the complete review, the fix
// check of only the changed files after a FAIL, the change check after a PASS, and BLOCKED after two failures.
test("after arming, the existing sign-off rules apply: fix check, change check, two failures settle BLOCKED", async () => {
  const fixture = async () => {
    const { cwd } = await checkout();
    const session = owner();
    standardRequest(session, cwd);
    await writeFile(join(cwd, "app.ts"), lines(80, "app") + "a\n");
    await writeFile(join(cwd, "lib.ts"), lines(80, "lib") + "b\n");
    assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review");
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
  assert.equal(typeOf(settleReviewedRequest(fixed.session, boundary)), "pi-daddy-final-review");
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

/** The owning parent with the real hooks of registerWorkMode, able to be asked for a sign-off review. */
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
    ...(tools ? { getActiveTools: () => tools } : {}),
  } as unknown as ExtensionAPI;
  const reviews: string[] = [];
  const ctx = {
    sessionManager: { getSessionId: () => "signoff-native", getEntries: () => records, getBranch: () => records },
    ui: { notify: () => {} },
    cwd,
    model: { provider: "fixture", id: "active" },
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id }),
      streamSimple: (model: { id: string }) => {
        reviews.push(model.id);
        return { result: async () => ({ content: [{ type: "text", text: "VERDICT: PASS" }] }) };
      },
    },
  } as unknown as ExtensionContext;
  await initializeSessionAutoMode(session, {}, "signoff-native");
  t.after(() => closeSessionAutoMode(session));
  registerWorkMode(pi, session);
  initializeWorkMode(pi, session, ctx, "startup", {});
  return {
    cwd,
    session,
    reviews,
    start: (prompt = "Build the limiter") =>
      hooks.get("before_agent_start")!({ prompt, systemPromptOptions: { sections: {} } }, ctx),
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
const withStrongModel = (t: { after: (fn: () => unknown) => void }, dir: string) => {
  const previous = { ...process.env };
  t.after(() => {
    for (const key of ["PI_ECO_MODEL_STRONG", "PI_CODING_AGENT_DIR", "PI_DADDY_AUTO_REVIEW"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.PI_CODING_AGENT_DIR = dir;
  process.env.PI_ECO_MODEL_STRONG = "fixture/strong";
  delete process.env.PI_DADDY_AUTO_REVIEW;
};
const reviewCalls: [string, unknown][] = [
  ["delegate", { agent: "review" }],
  ["delegate", { agent: "review-security" }],
  ["delegate_all", { children: [{ agent: "build" }, { agent: "review-perf" }] }],
  ["delegate_chain", { steps: [{ agent: "build" }, { agent: "review" }] }],
  ["quick_review", { role: "review" }],
];

// Breaks if the tool_call hook (extensions/review-budget.ts) applies REVIEW_ROUNDS_BY_SIZE to Standard again (one
// round at medium, two when unsized), if the automatic cold review runs below large, or if the settle hook stops
// arming sign-off whatever size the model stated. This is the sequence the benchmark paid for twice: a
// model-initiated review, then the sign-off review.
test("Standard at small, medium or unsized: no review round, no cold review, one sign-off hold for a real change", async (t) => {
  const f = await hooked(t);
  withStrongModel(t, f.cwd);
  for (const size of ["Size: small (one file)", "Size: medium", undefined]) {
    f.start();
    if (size) f.say(size);
    for (const [tool, input] of reviewCalls) {
      const refused = f.call(tool, input);
      assert.equal(refused?.block, true, `${size}: ${tool} ${JSON.stringify(input)}`);
      assert.match(refused.reason, /Daddy asks for one final sign-off review when the change is large enough/);
      assert.match(refused.reason, /do not start your own/);
    }
    assert.equal(f.call("delegate", { agent: "build" }), undefined, "other work is not a review");
    assert.equal(f.call("quick_review", { role: "architect" }), undefined);
    await f.deliver(["app.ts", "lib.ts"]);
    const hold = await f.settle();
    assert.equal(typeOf(hold), "pi-daddy-final-review", `${size}: the delivered change is held for sign-off`);
    assert.equal(hold.continue, true);
    assert.equal(f.call("delegate", { agent: "review" }), undefined, "the sign-off review Daddy asked for runs");
    assert.equal(f.call("quick_review", { role: "review" })?.block, true, "any other review is still refused");
    f.settled();
  }
  assert.deepEqual(f.reviews, [], "no automatic cold review below large");
  // A small change, whatever the size says: no hold, no review of any kind. The reply reports work: a bare size line
  // with no tool run would be sent on (decision 2026-12-05).
  f.start();
  f.say("Size: large. Changed app.ts.");
  await f.deliver(["app.ts"]);
  assert.equal(await f.settle(), undefined, "one file, two changed lines");
  assert.deepEqual(f.reviews, []);
});

// Breaks if STANDARD_REVIEW_ROUNDS_BY_SIZE.large changes, or if the cold review stops using that one round.
test("Standard at large: one review round, which the automatic cold review uses when the model did not", async (t) => {
  const f = await hooked(t);
  withStrongModel(t, f.cwd);
  f.start();
  f.say("Size: large");
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "one round at large");
  const second = f.call("delegate", { agent: "review-perf" });
  assert.equal(second?.block, true);
  assert.match(second.reason, /already had 1 review round, all Standard allows/);
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(typeOf(await f.settle()), "pi-daddy-final-review");
  assert.deepEqual(f.reviews, [], "the model's review was the round: no cold review");
  f.settled();
  f.start();
  f.say("Size: large. Changed app.ts and lib.ts.");
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(typeOf(await f.settle()), "pi-daddy-final-review", "then the sign-off hold, in the same settle");
  assert.deepEqual(f.reviews, ["strong"], "no model review: the cold review is the round");
  assert.equal(f.call("quick_review", { role: "review" })?.block, true, "and it spent it");
});

// Breaks if the budget stops reading the user's own words (asksForReview on the typed input in
// extensions/work-mode.ts and review-budget.ts), reads Pi's expanded workflow prompt instead (every /principal-feature
// request would then count as asking for a review), or lets the cold review use the allowance.
test("a request that itself asks for a review gets one round at any size; a workflow prompt's wording does not", async (t) => {
  const f = await hooked(t);
  withStrongModel(t, f.cwd);
  f.start("Build the limiter, then get a review of it");
  f.say("Size: medium");
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "the review the user asked for");
  const second = f.call("quick_review", { role: "review" });
  assert.equal(second?.block, true, "one, not two");
  assert.match(second.reason, /already had 1 review round/);
  f.settled();
  // Pi expands `/principal-feature <task>` into Principal's workflow text, which says "review" throughout.
  const expanded =
    "Execute this workflow for: add paging\n4. **Independent review when warranted.** Run a cold review.";
  f.typed("/principal-feature add paging");
  f.start(expanded);
  assert.equal(f.call("delegate", { agent: "review" })?.block, true, "the template's wording is not the user asking");
  f.settled();
  f.typed("/principal-review-branch main");
  f.start("Review the current branch diff against main.");
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "the user typed a review command");
  f.settled();
  f.start(expanded);
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "no typed text seen: the prompt itself is read");
  f.settled();
  f.typed("please review this");
  f.start("Fix the pagination bug");
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "the typed text is this request's");
  f.settled();
  f.start("Fix the pagination bug");
  assert.equal(f.call("delegate", { agent: "review" })?.block, true, "and is not carried to the next request");
  f.settled();
  // The allowance is for a review the model starts on the user's word, not for the automatic cold review.
  f.start("Build the limiter, then get a review of it");
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(typeOf(await f.settle()), "pi-daddy-final-review");
  assert.deepEqual(f.reviews, [], "no cold review at medium or unsized, even when the user asked for a review");
});

// Breaks if the Standard rule leaks into Ambitious (extensions/review-budget.ts must ask signoffFollowsDelivery, and
// work-mode.ts must mark only Standard requests), or into a Standard owner that has no reviewer to ask.
test("Ambitious keeps its rounds and its arming; a Standard owner without a reviewer keeps the older budget", async (t) => {
  const f = await hooked(t);
  // No automatic cold review in this test: in Ambitious it would arm sign-off, as it always has.
  withStrongModel(t, f.cwd);
  process.env.PI_DADDY_AUTO_REVIEW = "0";
  setWorkMode(f.session, { mode: "ambitious", emphases: ["speed"] }, "session");
  f.start();
  f.say("Size: medium");
  assert.equal(f.call("delegate", { agent: "build" }), undefined);
  await f.deliver(["app.ts", "lib.ts"]);
  assert.equal(await f.settle(), undefined, "Ambitious: a delivery alone arms nothing");
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "Ambitious medium: one review round");
  const second = f.call("delegate", { agent: "review-perf" });
  assert.match(second.reason, /`Size: medium` allows 1 review round per request[\s\S]*state the new size/);
  f.settled();
  f.start();
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "Ambitious unsized: a first round");
  assert.equal(f.call("quick_review", { role: "review" }), undefined, "and a second");
  f.settled();
  setWorkMode(f.session, standardWorkMode(), "session");
  f.start();
  assert.equal(f.call("delegate", { agent: "review" })?.block, true, "back in Standard: refused");
  f.settled();
  const alone = await hooked(t, { mayDelegate: true, maxDepth: 3, definitions: new Map() });
  alone.start();
  assert.equal(alone.call("quick_review", { role: "review" }), undefined, "no reviewer to ask: two rounds unsized");
  assert.equal(alone.call("quick_review", { role: "review" }), undefined);
  assert.match(alone.call("quick_review", { role: "review" }).reason, /a request allows 2 review rounds/);
  await alone.deliver(["app.ts", "lib.ts"]);
  assert.equal(await alone.settle(), undefined, "and a delivery alone is not held");
  // The same when the operator's tool selection leaves out `delegate`, the tool a sign-off hold asks for.
  const narrowed = await hooked(t, reviewer, ["read", "edit", "quick_review"]);
  narrowed.start();
  assert.equal(narrowed.call("quick_review", { role: "review" }), undefined, "`delegate` inactive: the older budget");
  await narrowed.deliver(["app.ts", "lib.ts"]);
  assert.equal(await narrowed.settle(), undefined, "and no hold that could not be answered");
  const selected = await hooked(t, reviewer, ["read", "edit", "delegate"]);
  selected.start();
  assert.equal(selected.call("delegate", { agent: "review" })?.block, true, "`delegate` active: the Standard rule");
});
