import { EventEmitter } from "node:events";
import { registerWorkMode } from "../extensions/work-mode.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { taskControlRequest } from "../src/products/dashboard-task-controls.ts";
import { createTaskDispatchController } from "../extensions/task-dispatch-controller.ts";
import { exchange, nativeOutcome } from "./final-review-harness.ts";
import { randomUUID } from "node:crypto";
import { capturedFileReads, ChildFinalCapture } from "../src/executors/child-final.ts";
import { successfulFileReads } from "../src/executors/child-file-reads.ts";
import { completelyReadFiles, finalReviewFiles } from "../extensions/final-review-files.ts";
import {
  beginReviewedRequest,
  claimSignoffReview,
  currentSignoff,
  finalReviewAssignment,
  finalReviewHold,
  finalReviewTask,
  forgetReviewedRequest,
  noteReviewRequest,
  releaseSignoffClaim,
  settleReviewedRequest,
  settleTaskReview,
  signoffPassed,
  startIndependentReview,
} from "../extensions/final-review.ts";
import { signoffCallInstruction, signoffFixFirst } from "../extensions/review-records.ts";
import { beginReviewEvidence, noteToolEnd, noteToolStart } from "../extensions/review-evidence.ts";
import type { GrantsSession } from "../extensions/session.ts";
import type { DelegationOutcome } from "../extensions/execute-child.ts";
import { reviewCandidateBase } from "../extensions/review-candidate.ts";
import type { AgentBeforeSettleEvent } from "@earendil-works/pi-coding-agent";
import { tempDir, cleanupTempDirs } from "./tmp.ts";
after(cleanupTempDirs);

const boundary = { outcome: "completed", entries: [], continue: false } as unknown as AgentBeforeSettleEvent;
const owner = () => ({ depth: 0 }) as GrantsSession;
const typeOf = (result: ReturnType<typeof settleReviewedRequest>) =>
  (result?.entries?.at(-1) as { customType?: string })?.customType;
async function checkout() {
  const dir = await tempDir("final-review-");
  execFileSync("git", ["init", "--quiet"], { cwd: dir });
  await writeFile(join(dir, "app"), "before");
  execFileSync("git", ["add", "app"], { cwd: dir });
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base"], {
    cwd: dir,
  });
  return dir;
}
test("a parent review slot requires a current, unlaunched sign-off claim with read access", async (t) => {
  const cwd = await checkout(),
    session = owner(),
    directory = await tempDir("review-task-");
  const bus = new EventEmitter();
  const host = { cwd, sessionId: "s" };
  bus.on("pi.task-history.v1.scope", (req) =>
    req.accept({ projectId: "p", taskId: "t", revision: 1, assertCurrent: async () => {} }),
  );
  const controller = createTaskDispatchController(
    { emit: bus.emit.bind(bus) } as never,
    () => host,
    () => directory,
  );
  t.after(() => controller.close());
  session.taskDispatch = controller;
  const command = taskControlRequest(
    { taskDispatch: await controller.snapshot(), observation: { ...host, generation: "g" } } as never,
    "task budget with-review 1",
  );
  assert.ok(typeof command !== "string");
  await controller.change(command.edit, () => {});
  beginReviewedRequest(session, cwd);
  await writeFile(join(cwd, "app"), "changed");
  noteReviewRequest(session, "review-perf", cwd);
  assert.equal(typeOf(await settleTaskReview(session, boundary)), "pi-daddy-final-review");
  const assignment = (id: string) => finalReviewAssignment(session, "review", cwd, id)!;
  const admit = controller.capture()!;
  await assert.rejects(admit.assertAvailable(), /reserved/);
  await admit.assertAvailable(true);
  await assert.rejects(
    admit("ordinary", undefined, () => currentSignoff(session, assignment("absent"), ["tool:read"])),
    /reserved/,
  );
  assert.equal(claimSignoffReview(session, cwd, "dropped"), "open");
  const dropped = assignment("dropped");
  releaseSignoffClaim(session, "dropped", "dismissed", true);
  assert.ok(!currentSignoff(session, dropped, ["tool:read"]));
  assert.equal(claimSignoffReview(session, cwd, "signed"), "open");
  const review = assignment("signed");
  assert.ok(!currentSignoff(session, review, ["tool:read", "tool:edit"]));
  assert.ok(!currentSignoff(session, review, ["tool:ls"]));
  assert.ok(!currentSignoff(owner(), review, ["tool:read"]));
  const valid = () => currentSignoff(session, review, ["tool:read", "tool:find"]);
  assert.ok(valid());
  await assert.rejects(admit("writer", cwd, valid), /reserved/);
  const approved = await admit("approved", undefined, valid);
  assert.ok(!signoffPassed(session));
  const running = startIndependentReview(session, "review", cwd, ["tool:read"], "approved", review)!;
  running.launched();
  assert.ok(!valid());
  running.finish(await nativeOutcome(cwd, ["app"]));
  approved.finish("settled");
  assert.equal(typeOf(await settleTaskReview(session, boundary)), "pi-daddy-final-review-passed");
  await writeFile(join(cwd, "app"), "later change");
  const held = await settleTaskReview(session, boundary);
  assert.equal(typeOf(held), "pi-daddy-final-review-blocked");
  assert.equal(held?.continue, false);
  assert.match(JSON.stringify(held?.entries), /shared attempt allowance is exhausted/);
  assert.match(JSON.stringify(held?.entries), /changed after the last independent review/);
  const settled = (await controller.snapshot())!;
  assert.equal(settled.admitted, 1);
  assert.equal(settled.outstanding, 0);
  assert.equal(settled.reviewReserved, undefined);
});

test("a known limit blocks the first sign-off prompt without granting a claim or hiding it after release", async () => {
  const cwd = await checkout(),
    session = owner();
  let calls = 0,
    reason: string | undefined = "Task dispatch is stopped. Inspect task controls before resuming.";
  session.taskDispatch = {
    reviewBlock: async () => {
      calls++;
      return reason;
    },
  } as NonNullable<GrantsSession["taskDispatch"]>;
  beginReviewedRequest(session, cwd);
  assert.equal(await settleTaskReview(session, boundary), undefined);
  assert.equal(calls, 0);
  await writeFile(join(cwd, "app"), "changed");
  noteReviewRequest(session, "review", cwd);
  const stopped = await settleTaskReview(session, boundary);
  assert.equal(typeOf(stopped), "pi-daddy-final-review-blocked");
  assert.equal(stopped?.continue, false);
  assert.equal(finalReviewHold(session, cwd), undefined);
  assert.ok(!signoffPassed(session));
  reason = undefined;
  const retry = await settleTaskReview(session, boundary);
  assert.equal(typeOf(retry), "pi-daddy-final-review");
  assert.equal(retry?.continue, true);
  assert.equal(finalReviewHold(session, cwd), "open");
  session.taskDispatch.reviewBlock = async () => {
    forgetReviewedRequest(session);
    return undefined;
  };
  const changed = await settleTaskReview(session, boundary);
  assert.equal(typeOf(changed), "pi-daddy-final-review-blocked");
  assert.equal(changed?.continue, false);
  assert.ok(!JSON.stringify(changed).includes(cwd));
});

test("only a fully observed dedicated reviewer binds a pass, and later edits or a sibling's outcome revoke it", async () => {
  const cwd = await checkout(),
    session = owner();
  beginReviewedRequest(session, cwd);
  await writeFile(join(cwd, "app"), "new");
  await writeFile(join(cwd, "test"), "assert");
  assert.equal(settleReviewedRequest(session, boundary), undefined);
  noteReviewRequest(session, "review-perf", cwd);
  assert.equal(finalReviewAssignment(session, "review", cwd), undefined);
  assert.equal(startIndependentReview(session, "review", cwd, ["tool:read"], "ordinary"), undefined);
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review");
  const assignment = () => finalReviewAssignment(session, "review", cwd);
  const start = () => startIndependentReview(session, "review", cwd, ["tool:read"], "signed", assignment())!;
  start().finish(await nativeOutcome(cwd, ["app"]));
  assert.ok(assignment(), "a successful implementation-only review cannot clear an unseen new test");
  const bad = start();
  const native = await nativeOutcome(cwd, ["app", "test"]);
  bad.finish({ ...native, final: { ...native.final! } });
  assert.ok(assignment(), "a copied final has no native read authority");
  start().finish(native);
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review-passed");
  assert.equal(assignment(), undefined);
  await writeFile(join(cwd, "test"), "new test");
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review");
  const inFlight = start();
  await writeFile(join(cwd, "test"), "temporary");
  await writeFile(join(cwd, "test"), "new test");
  inFlight.finish(await nativeOutcome(cwd, ["app", "test"]));
  assert.ok(assignment());
  const late = start();
  // A sibling review dispatched alongside it returns no verdict first, which invalidates the candidate.
  start().finish(await nativeOutcome(cwd, ["app", "test"], "no verdict"));
  late.finish(await nativeOutcome(cwd, ["app", "test"]));
  // The superseded verdict issues no receipt. It was this request's second complete sign-off review, so the hold is
  // spent and settles blocked instead of asking for a third.
  assert.equal(finalReviewHold(session, cwd), "spent");
  assert.equal(assignment(), undefined);
  assert.equal(
    typeOf(settleReviewedRequest(session, boundary)),
    "pi-daddy-final-review-blocked",
    "a late return cannot clear what was recorded since dispatch",
  );
  beginReviewedRequest(session, cwd);
  noteReviewRequest(session, "review", cwd);
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review");
  start().finish(await nativeOutcome(cwd, ["app", "test"]));
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review-passed");
});
test("failed, reused and out-of-scope reviews cannot clear a bounded, operator-visible hold", async () => {
  const cwd = await checkout(),
    foreign = await checkout(),
    session = owner();
  beginReviewedRequest(session, cwd);
  await writeFile(join(cwd, "app"), "delivered");
  noteReviewRequest(session, "review", foreign);
  assert.equal(settleReviewedRequest(session, boundary), undefined);
  noteReviewRequest(session, "review", cwd);
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review");
  const asn = finalReviewAssignment(session, "review", cwd)!;
  assert.equal(startIndependentReview(session, "review", foreign, ["tool:read"], "x", asn), undefined);
  const final = await nativeOutcome(cwd, ["app"]);
  const attempts: Partial<DelegationOutcome>[] = [
    { ok: false },
    { control: "failed" },
    { truncated: true },
    { observation: { state: "incomplete", reasons: ["lost"] } },
    { operation: { reused: true } as DelegationOutcome["operation"] },
  ];
  for (const delta of attempts) {
    startIndependentReview(session, "review", cwd, ["tool:read"], "x", asn)!.finish({ ...final, ...delta });
    assert.ok(finalReviewAssignment(session, "review", cwd));
  }
  startIndependentReview(session, "review", cwd, ["tool:read", "tool:bash"], "x", asn)!.finish(final);
  startIndependentReview(session, "review", cwd, ["tool:read"], "x", asn)!.finish(
    await nativeOutcome(cwd, ["app"], "VERDICT: UNVERIFIED"),
  );
  for (let i = 0; i < 2; i++) assert.equal(settleReviewedRequest(session, boundary)?.continue, true);
  const blocked = settleReviewedRequest(session, boundary);
  assert.equal(blocked?.continue, false);
  assert.equal(typeOf(blocked), "pi-daddy-final-review-blocked");
  assert.equal((blocked?.entries?.at(-1) as { display: boolean }).display, true);
  forgetReviewedRequest(session);
  beginReviewedRequest(session, cwd);
  assert.equal(settleReviewedRequest(session, boundary), undefined);
});
test("coverage combines observed native read chunks and rejects failed or clipped gaps", async () => {
  const cwd = await checkout();
  await writeFile(join(cwd, "app"), "a\nb\nc\nd");
  const partial = successfulFileReads([
    ...exchange("app", "first", { limit: 2 }, false, "a\nb"),
    ...exchange("app", "last", { offset: 4 }, false, "d"),
  ]);
  assert.equal(completelyReadFiles(cwd, partial).size, 0);
  const clipped = exchange("app", "clip");
  Object.assign(clipped[1], { details: { truncation: { truncated: true, outputLines: 2 } } });
  assert.equal(completelyReadFiles(cwd, successfulFileReads(clipped)).size, 0);
  const rest = successfulFileReads(exchange("app", "rest", { offset: 3 }, false, "c\nd"));
  assert.equal(completelyReadFiles(cwd, [...partial, ...rest]).has("app"), true);
  assert.equal(successfulFileReads(exchange("app", "failure", {}, true)).length, 0);
  assert.equal(capturedFileReads({ state: "unavailable", reason: "truncated" }).length, 0);
});
test("deleted material is presented from the original Git tree, and uninspectable changes fail closed", async () => {
  const cwd = await checkout();
  const base = reviewCandidateBase(cwd);
  assert.ok(base);
  execFileSync("git", ["rm", "app"], { cwd });
  assert.deepEqual(JSON.parse(finalReviewFiles(cwd, base)!.material).deletedPreimages, [
    { path: "app", before: "before" },
  ]);
});

test("terminal evaluation and stale review persist together and plain print fails; temporary holds preserve review budget", async (t) => {
  const cwd = await checkout(),
    session = owner();
  const hooks = new Map<string, (...args: any[]) => any>(),
    events = new EventEmitter();
  registerWorkMode(
    { on: (name: string, fn: (...args: any[]) => any) => hooks.set(name, fn), events, registerCommand() {} } as never,
    session,
  );
  const settle = hooks.get("agent_before_settle")!;
  const ctx = { cwd, mode: "print", hasUI: false };
  const earlier = { type: "custom", customType: "earlier", data: "kept" };
  const ev = { ...boundary, entries: [earlier] };
  const old = process.exitCode;
  t.after(() => {
    process.exitCode = old;
  });
  let diagnostic = "";
  t.mock.method(process.stderr, "write", (chunk: string) => {
    diagnostic += chunk;
    return true;
  });
  beginReviewedRequest(session, cwd);
  await writeFile(join(cwd, "app"), "delivered");
  noteReviewRequest(session, "review", cwd);
  assert.equal(typeOf(await settle(ev, ctx)), "pi-daddy-final-review");
  const assignment = finalReviewAssignment(session, "review", cwd)!;
  startIndependentReview(session, "review", cwd, ["tool:read"], "genuine", assignment)!.finish(
    await nativeOutcome(cwd, ["app"]),
  );
  events.emit("skill-harness:eval-result:v1", { skill: "pack", scenarios: [{ id: "check", verdict: "FAIL" }] });
  await writeFile(join(cwd, "app"), "after sign-off");
  for (let i = 0; i < 3; i++) {
    const hold = await settle(ev, ctx);
    assert.equal(hold.continue, true);
    assert.equal(typeOf(hold), "pi-daddy-skill-harness-gate");
  }
  assert.equal(diagnostic, "");
  assert.equal(process.exitCode, old);
  const terminal = await settle(ev, ctx);
  assert.equal(terminal.continue, false);
  assert.deepEqual(
    terminal.entries.map((entry: any) => entry.customType),
    ["earlier", "pi-daddy-skill-harness-unresolved", "pi-daddy-final-review-blocked"],
  );
  assert.equal(terminal.entries.at(-1).display, true);
  assert.equal(process.exitCode, 1);
  assert.match(diagnostic, /pack:check/);
  assert.match(diagnostic, /changed after the last independent review/);
  assert.equal(terminal.entries.at(-1).details.continuations, 1);
  // Even an earlier unchanged affirmative cannot issue a pass alongside the terminal evaluation.
  beginReviewedRequest(session, cwd);
  noteReviewRequest(session, "review", cwd);
  settleReviewedRequest(session, boundary);
  startIndependentReview(
    session,
    "review",
    cwd,
    ["tool:read"],
    "current",
    finalReviewAssignment(session, "review", cwd),
  )!.finish(await nativeOutcome(cwd, ["app"]));
  const unchanged = await settle(ev, { ...ctx, mode: "rpc" });
  assert.equal(typeOf(unchanged), "pi-daddy-final-review-blocked");
  assert.doesNotMatch(unchanged.entries.at(-1).content, /changed after|was not obtained/);
  forgetReviewedRequest(session);
  assert.equal(typeOf(await settle(ev, { ...ctx, mode: "rpc" })), "pi-daddy-skill-harness-unresolved");
});

test("persisted null read bounds require the actual native file text and preserve clipped ranges", async () => {
  const cwd = await checkout();
  const body = "one\nβeta\nthree\n";
  await writeFile(join(cwd, "app"), body);
  // Wire shape from completed Pi reads: the assistant retains limit:null, while the successful native result has no details.
  const result = (args: Record<string, unknown>, text: string, details?: unknown) => {
    const messages = exchange("app", "r", args);
    Object.assign(messages[1], { content: [{ type: "text", text }], ...(details ? { details } : {}) });
    return successfulFileReads(messages);
  };
  const covers = (...ranges: ReturnType<typeof result>[]) => completelyReadFiles(cwd, ranges.flat()).has("app");
  assert.equal(covers(result({ offset: 1, limit: null }, body)), true);
  assert.equal(covers(result({ offset: null, limit: null }, body)), true);
  assert.equal(covers(result({ offset: 1, limit: null }, "[4 more lines in file. Use offset=1 to continue.]")), false);
  assert.equal(covers(result({ offset: 1, limit: null }, body.trimEnd())), false);
  assert.equal(covers(result({ offset: 1, limit: null }, "one\nBETA\nthree\n")), false);
  const prefix = result({ offset: null, limit: 2 }, "one\nβeta\n\n[2 more lines in file. Use offset=3 to continue.]");
  const tail = result({ offset: 3, limit: null }, "three\n");
  assert.equal(covers(prefix), false);
  assert.equal(covers(tail), false);
  assert.equal(covers(prefix, tail), true);
  const clipped = result(
    { offset: 1, limit: null },
    "one\nβeta\n\n[Showing lines 1-2 of 4. Use offset=3 to continue.]",
    { truncation: { truncated: true, outputLines: 2 } },
  );
  assert.equal(covers(clipped), false);
  assert.equal(covers(clipped, tail), true);
  assert.equal(covers(result({ offset: 1, limit: 0 }, body)), false);
});

test("native shorthand never certifies a different literal path, even when both files hold identical bytes", async () => {
  const cwd = await checkout();
  const capture = (name: string, text: string, args: Record<string, unknown> = {}) =>
    completelyReadFiles(cwd, successfulFileReads(exchange(name, "native", args, false, text)));
  await writeFile(join(cwd, "name"), "other");
  await writeFile(join(cwd, "@name"), "intended");
  assert.deepEqual([...capture("@name", "other")], []);
  assert.deepEqual([...capture("./@name", "other", { offset: 1, limit: 100 })], []);
  assert.deepEqual([...capture("./@name", "intended")], ["@name"]);
  assert.deepEqual([...capture(join(cwd, "@name"), "intended", { offset: 1, limit: 100 })], ["@name"]);
  await writeFile(join(cwd, "@name"), "other");
  assert.deepEqual([...capture("@name", "other", { offset: 1, limit: 100 })], []);
  await writeFile(join(cwd, "~"), "literal");
  assert.deepEqual([...capture("~", "literal")], []);
  assert.deepEqual([...capture("./~", "literal")], ["~"]);
  await writeFile(join(cwd, "two\u00a0words"), "same");
  await writeFile(join(cwd, "two words"), "same");
  assert.deepEqual([...capture("two\u00a0words", "same")], []);
});

// Breaks if settleReviewedRequest stops returning early for a request that delivered nothing (deliveredNothing in
// extensions/final-review.ts), or if that check ignores any one kind of delivery: an edited, new, deleted or
// re-moded file, or a commit that moves HEAD without changing the tree.
test("sign-off gates only a delivery: an unchanged checkout settles normally, every kind of change still holds", async () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd });
  const armed = async () => {
    const cwd = await checkout(),
      session = owner();
    beginReviewedRequest(session, cwd);
    noteReviewRequest(session, "review", cwd);
    return { cwd, session };
  };
  const quiet = await armed();
  assert.equal(settleReviewedRequest(quiet.session, boundary), undefined, "a read-only question needs no sign-off");
  assert.equal(settleReviewedRequest(quiet.session, boundary, "terminal"), undefined, "nor beside a terminal blocker");
  assert.equal(finalReviewAssignment(quiet.session, "review", quiet.cwd), undefined, "and starts no continuation");
  const changes: [string, (cwd: string) => Promise<unknown> | unknown][] = [
    ["edited", (cwd) => writeFile(join(cwd, "app"), "after")],
    ["new", (cwd) => writeFile(join(cwd, "added"), "x")],
    ["deleted", (cwd) => git(cwd, "rm", "-q", "app")],
    // Native Windows files have no Unix execute bit. Set the same Git mode in the index there.
    [
      "re-moded",
      (cwd) =>
        process.platform === "win32" ? git(cwd, "update-index", "--chmod=+x", "app") : chmod(join(cwd, "app"), 0o755),
    ],
    ["empty commit", (cwd) => git(cwd, "commit", "-q", "--allow-empty", "-m", "empty")],
    ["edit committed", async (cwd) => (await writeFile(join(cwd, "app"), "after"), git(cwd, "commit", "-qam", "edit"))],
  ];
  for (const [label, change] of changes) {
    const { cwd, session } = await armed();
    await change(cwd);
    assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review", label);
    assert.equal(
      typeOf(settleReviewedRequest(session, boundary, "terminal")),
      "pi-daddy-final-review-blocked",
      label + " beside a terminal blocker",
    );
  }
  // A checkout whose start tree cannot be pinned is never treated as unchanged.
  const bare = await tempDir("final-review-nogit-"),
    session = owner();
  beginReviewedRequest(session, bare);
  noteReviewRequest(session, "review", bare);
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review-blocked");
});

// Breaks if startIndependentReview stops recording a complete FAIL as findings (the next assignment would again ask
// for a complete review, the loop the 2026-11-30 benchmark timed out in), if finalReviewAssignment stops basing a fix
// check on the tree that review saw, or if settleReviewedRequest stops blocking once MAX_SIGNOFF_REVIEWS have run.
test("after a complete sign-off review reports blockers, one more review checks only the fix, then the hold is spent", async () => {
  const fixture = async () => {
    const cwd = await checkout(),
      session = owner();
    await writeFile(join(cwd, "lib"), "library");
    execFileSync("git", ["add", "lib"], { cwd });
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-qm", "lib"], { cwd });
    beginReviewedRequest(session, cwd);
    await writeFile(join(cwd, "app"), "delivered");
    await writeFile(join(cwd, "lib"), "library changed");
    noteReviewRequest(session, "review", cwd);
    assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review");
    const review = async (paths: string[], verdict: string) => {
      const assignment = finalReviewAssignment(session, "review", cwd)!;
      const run = startIndependentReview(session, "review", cwd, ["tool:read"], "signoff", assignment)!;
      run.finish(await nativeOutcome(cwd, paths, verdict));
      return assignment;
    };
    return { cwd, session, review };
  };
  const failing = "VERDICT: FAIL\n- [BLOCKER] app: empty input crashes";
  const { cwd, session, review } = await fixture();
  const complete = await review(["app", "lib"], failing);
  assert.equal(complete.fixCheck, undefined, "the first sign-off review is complete");
  assert.deepEqual(JSON.parse(complete.files!.material).readInFull, ["app", "lib"]);
  assert.equal(finalReviewHold(session, cwd), "open");
  await writeFile(join(cwd, "app"), "delivered and fixed");
  const fix = finalReviewAssignment(session, "review", cwd)!;
  assert.equal(fix.fixCheck, failing, "the fix check carries the blockers it must verify");
  assert.deepEqual(JSON.parse(fix.files!.material).readInFull, ["app"], "and covers only what changed since");
  assert.match(
    finalReviewTask(fix),
    /FIX CHECK[\s\S]*Do not raise findings about code that did not change[\s\S]*empty input/,
  );
  await review(["app"], failing);
  assert.equal(finalReviewHold(session, cwd), "spent");
  assert.equal(finalReviewAssignment(session, "review", cwd), undefined);
  const blocked = settleReviewedRequest(session, boundary);
  assert.equal(typeOf(blocked), "pi-daddy-final-review-blocked", "no third sign-off review is asked for");
  assert.match((blocked?.entries?.at(-1) as { content: string }).content, /all 2 sign-off reviews/);
  // The fix check can pass the request.
  const second = await fixture();
  await second.review(["app", "lib"], failing);
  await writeFile(join(second.cwd, "app"), "delivered and fixed");
  await second.review(["app"], "VERDICT: PASS");
  assert.equal(typeOf(settleReviewedRequest(second.session, boundary)), "pi-daddy-final-review-passed");
});

// Breaks if startIndependentReview stops keeping the tree a passing sign-off review saw (the next assignment after a
// later change would again be a complete review: floor-area, estimate-async and critical-path in the 2026-12-01
// release benchmark ran up to five reviews per request) or finalReviewTask stops limiting that check to what changed.
test("after a passing sign-off review, a later change gets a check of only the changed files", async () => {
  const cwd = await checkout(),
    session = owner();
  await writeFile(join(cwd, "lib"), "library");
  execFileSync("git", ["add", "lib"], { cwd });
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-qm", "lib"], { cwd });
  beginReviewedRequest(session, cwd);
  await writeFile(join(cwd, "app"), "delivered");
  await writeFile(join(cwd, "lib"), "library changed");
  noteReviewRequest(session, "review", cwd);
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review");
  const complete = finalReviewAssignment(session, "review", cwd)!;
  assert.equal(complete.changeCheck, undefined, "the first sign-off review is complete");
  startIndependentReview(session, "review", cwd, ["tool:read"], "s1", complete)!.finish(
    await nativeOutcome(cwd, ["app", "lib"]),
  );
  assert.equal(signoffPassed(session), true);
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review-passed");
  await writeFile(join(cwd, "app"), "delivered, tidied after the pass");
  const hold = settleReviewedRequest(session, boundary);
  assert.equal(typeOf(hold), "pi-daddy-final-review");
  assert.match((hold?.entries?.at(-1) as { content: string }).content, /Daddy limits the check to the files changed/);
  const change = finalReviewAssignment(session, "review", cwd)!;
  assert.equal(change.changeCheck, true);
  assert.equal(change.fixCheck, undefined);
  assert.deepEqual(JSON.parse(change.files!.material).readInFull, ["app"], "only what changed since the pass");
  assert.match(finalReviewTask(change), /CHANGE CHECK[\s\S]*already passed[\s\S]*Do not raise findings about code/);
  assert.doesNotMatch(finalReviewTask(change), /inspect the complete delivered code/);
  startIndependentReview(session, "review", cwd, ["tool:read"], "s2", change)!.finish(
    await nativeOutcome(cwd, ["app"]),
  );
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review-passed");
});

// Breaks if claimSignoffReview stops counting sign-off review calls that return no usable verdict: the 2026-12-01
// release benchmark's model could repeat a pending sign-off review without bound inside one continuation.
test("sign-off review calls count toward the cap whether or not they return a verdict", async () => {
  const cwd = await checkout(),
    session = owner();
  beginReviewedRequest(session, cwd);
  await writeFile(join(cwd, "app"), "delivered");
  noteReviewRequest(session, "review", cwd);
  assert.equal(claimSignoffReview(session, cwd), undefined, "no hold yet: an ordinary review, not a sign-off");
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review");
  for (let call = 1; call <= 2; call++) {
    assert.equal(claimSignoffReview(session, cwd), "open", `sign-off call ${call}`);
    const assignment = finalReviewAssignment(session, "review", cwd);
    assert.ok(assignment, "the claimed call carries the sign-off assignment");
    startIndependentReview(session, "review", cwd, ["tool:read"], "partial", assignment)!.finish(
      await nativeOutcome(cwd, [], "VERDICT: PASS"),
    );
  }
  assert.equal(claimSignoffReview(session, cwd), "spent");
  const blocked = settleReviewedRequest(session, boundary);
  assert.equal(typeOf(blocked), "pi-daddy-final-review-blocked");
  assert.match((blocked?.entries?.at(-1) as { content: string }).content, /all 2 sign-off reviews/);
});

const TOOLS_REFUSAL =
  'delegation refused: agent "review" was named with a tools list; a definition\'s allowed-tools is its whole grant. ' +
  "Drop the tools argument. Nothing was launched.";
const CONFLICT = 'Operation identity conflict with retained request: operation "signoff" is recorded not-started';
const contentOf = (result: ReturnType<typeof settleReviewedRequest>) =>
  (result?.entries?.at(-1) as { content: string }).content;
/** A held request whose two-file delivery awaits sign-off, and one sign-off call as the hooks and the tool make it. */
async function heldRequest(prompt?: string) {
  const cwd = await checkout(),
    session = owner();
  beginReviewedRequest(session, cwd, undefined, "size", prompt);
  await writeFile(join(cwd, "app"), "delivered");
  await writeFile(join(cwd, "lib"), "library");
  noteReviewRequest(session, "review", cwd);
  const hold = settleReviewedRequest(session, boundary);
  assert.equal(typeOf(hold), "pi-daddy-final-review");
  /** tool_call claims; the tool is refused before launch with `refusal`, or launches a child that ends as `ran`. */
  const call = async (id: string, end: { refusal: string } | { paths: string[]; verdict: string }) => {
    const claimed = claimSignoffReview(session, cwd, id);
    if (claimed !== "open") return claimed;
    if ("refusal" in end) {
      releaseSignoffClaim(session, id, end.refusal, true);
      return claimed;
    }
    const assignment = finalReviewAssignment(session, "review", cwd, id)!;
    const attempt = startIndependentReview(session, "review", cwd, ["tool:read"], id, assignment)!;
    attempt.launched();
    attempt.finish(await nativeOutcome(cwd, end.paths, end.verdict));
    releaseSignoffClaim(session, id, end.verdict, false);
    return assignment;
  };
  return { cwd, session, hold, call };
}

// Breaks if releaseSignoffClaim stops giving back the claim of a call that launched nothing, or claimSignoffReview
// goes back to spending MAX_SIGNOFF_REVIEWS on every call (extensions/final-review.ts). Live smoke run 2026-12-03:
// a refused tools list and an operation identity conflict spent both sign-off reviews and no review child ever ran;
// in two other sessions the refused call left no room for the fix check after a correct FAIL.
test("a sign-off call that launched no review child is no sign-off attempt: refusals, FAIL, fix check, PASS", async () => {
  const { cwd, session, call } = await heldRequest();
  assert.equal(await call("c1", { refusal: TOOLS_REFUSAL }), "open");
  assert.equal(await call("c2", { refusal: CONFLICT }), "open");
  assert.equal(finalReviewHold(session, cwd), "open", "two calls that launched nothing spent no sign-off review");
  const complete = await call("c3", { paths: ["app", "lib"], verdict: "VERDICT: FAIL\n- [BLOCKER] app: empty input" });
  assert.equal(typeof complete === "object" && complete.fixCheck, undefined, "the first launched one is complete");
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review");
  await writeFile(join(cwd, "app"), "delivered, empty input handled");
  const fix = await call("c4", { paths: ["app"], verdict: "VERDICT: PASS" });
  assert.match(String(typeof fix === "object" && fix.fixCheck), /empty input/, "the second is the fix check");
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review-passed");
});

// Breaks if releaseSignoffClaim gives back a claim whose review child was launched (the 2026-12-02 rule: a child
// that ran and returned no acceptable verdict spent a sign-off review), or if launched() stops marking the claim.
test("a launched sign-off review child that returns no acceptable verdict still spends a sign-off review", async () => {
  const { cwd, session, call } = await heldRequest();
  for (const id of ["c1", "c2"]) assert.equal(typeof (await call(id, { paths: [], verdict: "no verdict" })), "object");
  assert.equal(await call("c3", { refusal: TOOLS_REFUSAL }), "spent");
  assert.equal(finalReviewHold(session, cwd), "spent");
  assert.match(contentOf(settleReviewedRequest(session, boundary)), /^BLOCKED[\s\S]*all 2 sign-off reviews/);
});

// Breaks if finalReviewHold stops bounding calls that launched nothing (MAX_UNLAUNCHED_SIGNOFF_CALLS): the model
// could repeat a refused sign-off call without bound inside one continuation, the loop the 2026-12-02 cap closed.
test("three sign-off calls that launched nothing close the hold; the request settles BLOCKED naming the last", async () => {
  const { cwd, session, call } = await heldRequest();
  for (const id of ["c1", "c2"]) assert.equal(await call(id, { refusal: TOOLS_REFUSAL }), "open");
  assert.equal(await call("c3", { refusal: CONFLICT + "\n  (second line)" }), "open");
  assert.equal(await call("c4", { paths: ["app", "lib"], verdict: "VERDICT: PASS" }), "unlaunched");
  assert.equal(finalReviewAssignment(session, "review", cwd, "c4") !== undefined, true, "not spent, only closed");
  const blocked = settleReviewedRequest(session, boundary);
  assert.equal(typeOf(blocked), "pi-daddy-final-review-blocked");
  assert.equal(blocked?.continue, false);
  assert.equal(
    contentOf(blocked),
    "BLOCKED — Final independent review was not obtained: an independent review of the delivered candidate is " +
      "missing (3 sign-off review calls ended before a review was launched; the last was told: " +
      `${CONFLICT} (second line)). The delivered candidate is unverified.`,
  );
  assert.doesNotMatch(contentOf(blocked), /sign-off reviews of this request have run/);
});

// Breaks if launched() requires the launching call's ID to match an open claim: an ID that differs between Pi's
// tool_call event and the tool's execute would turn every launched review into a call that "launched nothing".
test("a launch whose call ID matches no claim keeps the oldest open claim spent, and an unclaimed call ends as a no-op", async () => {
  const { cwd, session } = await heldRequest();
  for (const id of ["c1", "c2"]) {
    assert.equal(claimSignoffReview(session, cwd, id), "open");
    const assignment = finalReviewAssignment(session, "review", cwd, "another-id")!;
    startIndependentReview(session, "review", cwd, ["tool:read"], id, assignment)!.launched();
    releaseSignoffClaim(session, id, "ended", true);
    releaseSignoffClaim(session, "never-claimed", "ended", true);
  }
  assert.equal(finalReviewHold(session, cwd), "spent");
});

// Breaks if releaseSignoffClaim gives back a claim for a call that answered without an error: only a failed call
// launched nothing for certain. A retained operation's result, or a stand-in tool that answers for the reviewer
// (test-integration/pi-sdk/review-budget.it.ts), would otherwise make the sign-off cap unbounded.
test("a sign-off call that answered without an error stays spent even when no child was seen launching", async () => {
  const { cwd, session } = await heldRequest();
  for (const id of ["c1", "c2"]) {
    assert.equal(claimSignoffReview(session, cwd, id), "open");
    releaseSignoffClaim(session, id, "VERDICT: FAIL\n- [BLOCKER] app: empty input", false);
  }
  assert.equal(finalReviewHold(session, cwd), "spent");
  assert.equal(claimSignoffReview(session, cwd, "c3"), "spent");
});

// Breaks if settleReviewedRequest words the hold's call differently from signoffCallInstruction
// (extensions/review-records.ts), or if that wording again mentions tools the caller might pass: "use available
// read-only tools, including "read"" was answered with a tools list in all three live sessions of 2026-12-03.
test("the hold spells out the sign-off call: agent review, a task, no other argument, in all four variants", async () => {
  const first = await heldRequest();
  assert.equal(
    contentOf(first.hold),
    "Final independent review is required: an independent review of the delivered candidate is missing. " +
      'Make this call now, once: delegate with agent "review" and a task, and no other argument. Do not pass tools, ' +
      "workspace, model or anything else: the reviewer's tools are fixed by its definition, so a tools list is " +
      "refused, and the sign-off review runs in the current checkout. In the task, give the reviewer the applicable " +
      "original requirements and ask them to inspect the complete delivered implementation and tests, including new " +
      "files. A call refused before a review starts does not use up a sign-off review: correct it and call again. " +
      "A clean result starts with VERDICT: PASS. If the review answers VERDICT: FAIL, do not stop there and do not " +
      "call it again at once: fix each blocker it names, run what shows it fixed, and then reply. At most 2 sign-off " +
      "reviews run in this request; after the first, each checks only what changed or what is still unconfirmed. Do " +
      "not start any other review. Blockers are to be fixed; notes are not: report the reviews' notes (one line " +
      "each) and any request conflict in your final reply. Keep changes that were already uncommitted before this " +
      "request (the user's work in progress) unless the request asks to change them. If review is unavailable, " +
      "report delivery blocked.",
  );
  await first.call("c1", { paths: ["app", "lib"], verdict: "VERDICT: FAIL\n- [BLOCKER] app" });
  const fix = contentOf(settleReviewedRequest(first.session, boundary));
  assert.ok(fix.includes(signoffCallInstruction("fix")), fix);
  assert.match(fix, /say what you changed to resolve the blockers the last sign-off review reported/);
  const second = await heldRequest();
  await second.call("c1", { paths: ["app", "lib"], verdict: "VERDICT: PASS" });
  await writeFile(join(second.cwd, "app"), "delivered, tidied after the pass");
  const change = contentOf(settleReviewedRequest(second.session, boundary));
  assert.ok(change.includes(signoffCallInstruction("change")), change);
  assert.match(change, /say what you changed since the sign-off review that passed/);
  const third = await heldRequest();
  await third.call("c1", { paths: ["app", "lib"], verdict: "VERDICT: UNVERIFIED\nUNCONFIRMED:\n- empty input" });
  const evidence = contentOf(settleReviewedRequest(third.session, boundary));
  assert.ok(evidence.includes(signoffCallInstruction("evidence")), evidence);
  assert.match(evidence, /each line is a probe:\n- empty input\nRun each probe's command exactly as written/);
  assert.match(evidence, /At most 3 sign-off reviews run in this request/);
  for (const content of [contentOf(first.hold), fix, change, evidence]) {
    assert.match(content, /delegate with agent "review" and a task, and no other argument\. Do not pass tools,/);
    assert.doesNotMatch(content, /read-only tools|including "read"|workspace override/);
  }
});

// Breaks if the fix-first wording (decision 2026-12-06, built in since 2026-12-11) stops telling the worker to fix a
// reported blocker before the review is called again, drops the reviewer's own words from the hold, tells it to make
// the call "now" after a FAIL, or brings back "instead of fixing" where a small model read it as "fix nothing". In the
// smoke run of 2026-12-06 all four Standard sessions with a FAIL sign-off changed nothing and settled BLOCKED: "Per
// your instruction, I did not change the code".
test("a FAIL is answered by a hold that says to fix the blockers first", async () => {
  const verdict = "VERDICT: FAIL\n\nBLOCKERS\n- `app:9` accepts a ring that touches itself";
  const request = await heldRequest();
  const first = contentOf(settleReviewedRequest(request.session, boundary));
  await request.call("c1", { paths: ["app", "lib"], verdict });
  const fix = contentOf(settleReviewedRequest(request.session, boundary));
  assert.match(
    fix,
    /reported blockers\. The review said:\nVERDICT: FAIL\n\nBLOCKERS\n- `app:9` accepts a ring that touches itself\nFix each blocker in the code now and run the command that shows it fixed; do not call the review again before you have\./,
  );
  assert.match(fix, /contest once instead of fixing it\. Then make this call, once: delegate with agent "review"/);
  assert.doesNotMatch(fix, /Make this call now/);
  assert.match(first, /Make this call now, once: delegate/, "the first review is still called at once");
  assert.match(first, /VERDICT: PASS\. If the review answers VERDICT: FAIL, do not stop there/);
  for (const content of [first, fix]) {
    assert.match(content, /Blockers are to be fixed; notes are not: report the reviews' notes/);
    assert.doesNotMatch(content, /instead of fixing the notes/);
  }
  // A long review is shown whole, and the budget is unchanged: the hold only words what the worker does before the check.
  assert.ok(signoffFixFirst("x".repeat(50_000)).startsWith(`The review said:\n${"x".repeat(50_000)}\nFix each`));
  assert.match(fix, /At most 2 sign-off reviews run in this request/);
});

// Breaks if a complete UNVERIFIED goes back to counting as no verdict, if the round it asks for stops adding a sign-off
// review, or if the review after it stops being an evidence check of the unconfirmed items. AGENTS.md decision
// 2026-12-04: in the Luna run 11 of 16 Standard sessions that ended BLOCKED had correct work and an UNVERIFIED review.
test("a complete UNVERIFIED asks for evidence and adds one review; a PASS after it accepts the delivery", async () => {
  const { cwd, session, call } = await heldRequest();
  await call("c1", { paths: ["app", "lib"], verdict: "VERDICT: UNVERIFIED\nUNCONFIRMED:\n- empty input\nNOTES: none" });
  const hold = settleReviewedRequest(session, boundary);
  assert.equal(typeOf(hold), "pi-daddy-final-review");
  assert.match(contentOf(hold), /found no blocker but could not confirm[\s\S]*each line is a probe:\n- empty input/);
  assert.equal(finalReviewHold(session, cwd), "open");
  const check = await call("c2", { paths: ["app", "lib"], verdict: "VERDICT: PASS\nNOTES:\n- names could be shorter" });
  assert.equal(typeof check === "object" && check.evidenceCheck, "- empty input");
  assert.equal(typeof check === "object" && check.fixCheck, undefined);
  assert.match(
    finalReviewTask(check as NonNullable<ReturnType<typeof finalReviewAssignment>>),
    /\[DADDY FINAL SIGN-OFF EVIDENCE CHECK\][\s\S]*WHAT THE COMPLETE REVIEW COULD NOT CONFIRM[\s\S]*- empty input/,
  );
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review-passed");
});

// Breaks if the verify review (decisions 2026-12-10 and 2026-12-11) stops asking for what it asks: behaviour
// confirmed only by a run, a probe per behaviour no run shows, run as written in the evidence round, and judged from
// its run by the review after it. Also breaks if the first hold asks for runs before the call again (runs-first, tried
// in 1.8.8 and removed: about 35 s more per request, and still 77 percent of first reviews answered UNVERIFIED).
test("the review writes probes, the worker runs them as written, the next review judges the runs", async () => {
  const probe =
    '- "A null in any layer means remove that key" — run: node -e "console.log(JSON.stringify(require(\'./app\')))"' +
    " — expect: {}";
  const unverified = `VERDICT: UNVERIFIED\n\nBLOCKERS\nnone\n\nUNCONFIRMED\n${probe}\n\nNOTES\nnone`;
  const { session, call, hold: firstHold } = await heldRequest();
  const complete = await call("c1", { paths: ["app", "lib"], verdict: unverified });
  const first = finalReviewTask(complete as NonNullable<ReturnType<typeof finalReviewAssignment>>);
  const hold = contentOf(settleReviewedRequest(session, boundary));
  const check = await call("c2", { paths: ["app", "lib"], verdict: "VERDICT: PASS" });
  const second = finalReviewTask(check as NonNullable<ReturnType<typeof finalReviewAssignment>>);
  assert.doesNotMatch(contentOf(firstHold) + hold, /Before the call, run for each behaviour/);
  assert.match(contentOf(firstHold), /Make this call now, once/);
  // The complete review: how it answers and what a blocker is.
  assert.match(first, /Under UNCONFIRMED write one probe for each such behaviour/);
  assert.match(first, /reading the code confirms what is not behaviour/);
  assert.match(first, /an input the request covers: an input its words describe/);
  assert.doesNotMatch(first, /even if the request does not list that input/);
  // The evidence round: the probe comes back whole, to be run exactly as written.
  assert.ok(hold.includes(probe), "the probe reaches the worker whole");
  assert.match(hold, /Run each probe's command exactly as written, one at a time, and show its output/);
  // The review after it: an output that contradicts an expectation the request supports is a blocker.
  assert.match(second, /\[DADDY FINAL SIGN-OFF EVIDENCE CHECK\]/);
  assert.match(second, /A probe is a blocker only when what its run printed contradicts its expectation/);
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review-passed");
});

// Breaks if a verify review again judges only the worker's summary of the request, or the review after a probe round
// cannot see the probes' runs or gets the probe list cut at 2,000 characters (decision 2026-12-10, second).
test("every verify review sees the user's request word for word and the probes' runs in full", async () => {
  const request = "Write app so that an empty list prints nothing at all.\nShow me what you ran.";
  const command = (n: number) => `node -e "require('./app')([${n}]); ${"/* padding */ ".repeat(30)}"`;
  const probes = [1, 2, 3, 4, 5].map(
    (n) => `- "an empty list prints nothing at all" — run: \`${command(n)}\` — expect: ${n}`,
  );
  const unverified = `VERDICT: UNVERIFIED\n\nBLOCKERS\nnone\n\nUNCONFIRMED\n${probes.join("\n")}\n\nNOTES\nnone`;
  assert.ok(probes.join("\n").length > 2_000, "the list is longer than the old cut");
  const { session, call } = await heldRequest(request);
  beginReviewEvidence(session);
  const complete = await call("c1", { paths: ["app", "lib"], verdict: unverified });
  const first = finalReviewTask(complete as NonNullable<ReturnType<typeof finalReviewAssignment>>);
  settleReviewedRequest(session, boundary);
  // The worker runs the first four probes; the fifth never runs.
  for (const n of [1, 2, 3, 4]) {
    noteToolStart(session, `p${n}`, "bash", { command: command(n) });
    noteToolEnd(session, `p${n}`, { content: [{ type: "text", text: String(n) }] }, false);
  }
  const check = await call("c2", { paths: ["app", "lib"], verdict: "VERDICT: PASS" });
  const second = finalReviewTask(check as NonNullable<ReturnType<typeof finalReviewAssignment>>);
  for (const task of [first, second]) {
    assert.ok(task.includes("=== ORIGINAL REQUEST (the user's words"));
    assert.ok(task.includes(request));
  }
  assert.ok(second.includes(probes[4]), "the fifth probe, past 2,000 characters");
  assert.ok(second.includes("=== PROBE RUNS:"));
  assert.ok(
    second.includes(
      `--- probe 4 · run 4 of 4 · no write or edit tool ran in this request · exit 0 ---\n$ ${command(4)}\n4`,
    ),
  );
  assert.ok(second.includes("--- probe 5 · no recorded run of its command ---"));
});

// Breaks if a second complete UNVERIFIED ends BLOCKED again, or settles without saying what was not confirmed, or
// leaves an acceptance receipt. The decision: reviewed and unconfirmed is neither a pass nor a block.
test("a second complete UNVERIFIED settles the delivery as reviewed and unconfirmed, not BLOCKED", async () => {
  const { session, call } = await heldRequest();
  await call("c1", { paths: ["app", "lib"], verdict: "VERDICT: UNVERIFIED\nUNCONFIRMED:\n- empty input" });
  settleReviewedRequest(session, boundary);
  await call("c2", { paths: ["app", "lib"], verdict: "VERDICT: UNVERIFIED\nUNCONFIRMED:\n- leap years" });
  const settled = settleReviewedRequest(session, boundary);
  assert.equal(typeOf(settled), "pi-daddy-final-review-unconfirmed");
  assert.equal(settled?.continue, undefined);
  assert.equal(contentOf(settled), "Sign-off: reviewed, no blockers found; not confirmed by a run:\n- leap years");
  assert.ok(!settled!.entries!.some((entry: any) => entry.customType === "pi-daddy-final-review-passed"));
});

// Breaks if the round to produce evidence stops being free: the operator's amendment of 2026-12-04. Without the added
// review, an UNVERIFIED and then a FAIL left no review for the fix, and the delivery ended BLOCKED.
test("after the evidence round a FAIL still gets its fix check; a third non-pass then ends BLOCKED", async () => {
  const { cwd, session, call } = await heldRequest();
  await call("c1", { paths: ["app", "lib"], verdict: "VERDICT: UNVERIFIED\nUNCONFIRMED:\n- empty input" });
  settleReviewedRequest(session, boundary);
  await call("c2", { paths: ["app", "lib"], verdict: "VERDICT: FAIL\nBLOCKERS:\n- [app:1] empty input returns 1" });
  assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review");
  await writeFile(join(cwd, "app"), "delivered, empty input handled");
  const fix = await call("c3", { paths: ["app"], verdict: "VERDICT: FAIL\nBLOCKERS:\n- [app:1] still 1" });
  assert.match(String(typeof fix === "object" && fix.fixCheck), /empty input returns 1/);
  assert.equal(finalReviewHold(session, cwd), "spent");
  const blocked = settleReviewedRequest(session, boundary);
  assert.equal(typeOf(blocked), "pi-daddy-final-review-blocked");
  assert.match(contentOf(blocked), /all 3 sign-off reviews of this request have run/);
});

// Breaks if a PASS that also lists blockers is accepted, or an UNVERIFIED that lists blockers is not read as a FAIL.
test("a PASS that lists blockers is no verdict; an UNVERIFIED that lists blockers is a FAIL", async () => {
  const first = await heldRequest();
  await first.call("c1", { paths: ["app", "lib"], verdict: "VERDICT: PASS\nBLOCKERS:\n- [app:1] wrong total" });
  const noVerdict = settleReviewedRequest(first.session, boundary);
  assert.match(contentOf(noVerdict), /has not returned a completed affirmative verdict/);
  const second = await heldRequest();
  await second.call("c1", { paths: ["app", "lib"], verdict: "VERDICT: UNVERIFIED\nBLOCKERS:\n- [app:1] wrong total" });
  assert.match(
    contentOf(settleReviewedRequest(second.session, boundary)),
    /the final sign-off review reported blockers/,
  );
});

// Breaks if an UNVERIFIED from a review that did not read every delivered file counts as reviewed: only a complete
// review may settle a delivery as unconfirmed.
test("an UNVERIFIED without complete reads is no review", async () => {
  const { session, call } = await heldRequest();
  await call("c1", { paths: ["app"], verdict: "VERDICT: UNVERIFIED\nUNCONFIRMED:\n- empty input" });
  assert.match(contentOf(settleReviewedRequest(session, boundary)), /lacked complete native reads/);
});

// Breaks if the sign-off review stops being shown the delivery's diff (deliveryDiff in extensions/final-review-files.ts,
// added to finalReviewTask), or if a fix check is shown more than what changed since the review that failed. The
// reviewer check of 2026-12-04: the sign-off review, which read only the delivered files, passed an unrequested edit
// and two defects in changed lines that the cold review, given the diff, failed.
test("the sign-off review is shown the delivery's diff, and a fix check only what changed since the review", async () => {
  const { cwd, session, call } = await heldRequest();
  const first = finalReviewTask(finalReviewAssignment(session, "review", cwd)!);
  const shown = (task: string) => task.split("=== WHAT CHANGED")[1]?.split("\n\n")[0] ?? "";
  assert.match(first, /=== WHAT CHANGED \(git diff from the base of the listed files to the working copy/);
  assert.match(shown(first), /-before[\s\S]*\+delivered/);
  assert.match(shown(first), /\+library/, "a new file is in the diff");
  await call("c1", { paths: ["app", "lib"], verdict: "VERDICT: FAIL\nBLOCKERS:\n- [app:1] empty input returns 1" });
  settleReviewedRequest(session, boundary);
  await writeFile(join(cwd, "app"), "delivered, empty input handled");
  const fix = shown(finalReviewTask(finalReviewAssignment(session, "review", cwd)!));
  assert.match(fix, /-delivered[\s\S]*\+delivered, empty input handled/);
  assert.doesNotMatch(fix, /library/, "only what changed since the review that failed");
});
