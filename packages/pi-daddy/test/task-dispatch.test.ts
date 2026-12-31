import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, mkdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TaskDispatch, isDispatchEdit } from "../src/governance/task-dispatch.ts";
import { claimTaskWriter } from "../extensions/task-worktree-writer.ts";
import { createTaskDispatchController } from "../extensions/task-dispatch-controller.ts";
import { taskControlRequest } from "../src/products/dashboard-task-controls.ts";
import type { DashboardSessionSnapshot } from "../src/products/dashboard-session-client.ts";

test("different native owners race across processes for one shared slot; reopening preserves reservations", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "daddy-task-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TaskDispatch(root, "p", "t");
  store.change("budget", 1, 0);
  const url = new URL("../src/governance/task-dispatch.ts", import.meta.url).href;
  const run = promisify(execFile);
  const script = `const [url,dir,owner]=process.argv.slice(1);const {TaskDispatch}=await import(url);
  try{new TaskDispatch(dir,"p","t").admit({owner,executionId:"native",sessionId:"s",cwd:dir}); console.log("accepted")}
  catch(e){if(!e.message.includes("allowance is exhausted"))throw e;console.log("capped")}`;
  const results = await Promise.all(
    ["scout", "harness"].map((owner) =>
      run(process.execPath, ["--input-type=module", "--eval", script, url, root, owner]),
    ),
  );
  assert.deepEqual(results.map((r) => r.stdout.trim()).sort(), ["accepted", "capped"]);
  let snapshot = store.snapshot(1);
  assert.equal(snapshot.admitted, 1);
  const winner = snapshot.counts.scout.admitted ? "scout" : "harness";
  const newSession = new TaskDispatch(root, "p", "t");
  newSession.settle(winner, "native", "settled");
  newSession.change("budget", null, snapshot.revision);
  snapshot = store.snapshot(1);
  store.change("budget", 0, snapshot.revision, "jev");
  assert.throws(() => store.admit({ owner: "jev", executionId: "native", cwd: root, sessionId: "next" }), /allowance/);
  assert.throws(
    () => newSession.admit({ owner: winner, executionId: "native", cwd: root, sessionId: "next" }),
    /already reserved/,
  );
  assert.equal(store.snapshot(2).admitted, 1);
});

test("a shared allowance protects one parent review across owners, restarts and stale dashboard edits", (t) => {
  const root = mkdtempSync(join(tmpdir(), "daddy-review-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const reopen = () => new TaskDispatch(root, "p", "t"),
    store = reopen();
  const target = {
    taskDispatch: store.snapshot(3),
    observation: { cwd: root, sessionId: "s", generation: "g" },
  } as DashboardSessionSnapshot;
  const ask = (text: string) => taskControlRequest(target, "task budget with-review " + text);
  for (const text of ["0", "off", "-1", "1.2", "9007199254740993"]) assert.equal(typeof ask(text), "string");
  const action = ask("2");
  assert.ok(typeof action !== "string" && isDispatchEdit(action.edit));
  assert.equal(action.edit.owner, "with-review");
  for (const limit of [null, undefined, 0, -1, 1.5]) assert.ok(!isDispatchEdit({ ...action.edit, limit }));
  assert.ok(!isDispatchEdit({ ...action.edit, finalReview: true }));
  store.change("budget", action.edit.limit!, 0, action.edit.owner);
  reopen().change("budget", 2, 0, "with-review");
  const revision = store.snapshot(3).revision;
  const id = { executionId: "one", taskId: "t", sessionId: "s", cwd: root };
  store.admit({ ...id, owner: "scout", taskId: "child" });
  const attempt = { ...id, owner: "pi-daddy" as const };
  for (const owner of ["scout", "harness", "jev"] as const)
    assert.throws(() => reopen().admit({ ...id, owner }, () => true), /reserved for final review/);
  assert.throws(() => store.admit({ ...attempt, taskId: "child" }, () => true), /reserved/);
  assert.throws(() => store.admit(attempt, () => false), /reserved/);
  assert.throws(() => store.admit(attempt), /reserved/);
  assert.equal(reopen().snapshot(3, "child").reviewReserved, true);
  assert.match(reopen().reviewBlock(false)!, /reserved/);
  assert.equal(reopen().reviewBlock(true), undefined);
  assert.throws(() => store.change("budget", 1, revision, "with-review"), /one shared/);
  assert.throws(() => store.change("budget", 0, revision, "pi-daddy"), /one shared/);
  reopen().admit(attempt, () => true);
  assert.throws(() => store.change("budget", 2, revision, "with-review"), /policy changed/);
  assert.throws(() => store.admit({ ...attempt, executionId: "again" }, () => true), /exhausted/);
  store.settle("pi-daddy", "one", "not-started", "t");
  store.settle("scout", "one", "settled", "child");
  const final = reopen().snapshot(4);
  assert.equal(final.limit, 2);
  assert.equal(final.admitted, 2);
  assert.equal(final.outstanding, 0);
  assert.equal(final.reviewReserved, undefined);
  assert.ok(
    reopen()
      .page(0, 10)
      .events.some((e) => e.label === "Final review attempt admitted"),
  );
});

test("review protects the owner cap, respects pause and can be released without extra attempts", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "daddy-review-controls-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const s = new TaskDispatch(dir, "p", "t");
  const rev = () => s.snapshot(0).revision;
  s.change("budget", 0, rev(), "pi-daddy");
  assert.throws(() => s.change("budget", 3, rev(), "with-review"), /one shared/);
  s.change("budget", 1, rev(), "pi-daddy");
  s.change("budget", 3, rev(), "with-review");
  assert.throws(() => s.assertAvailable("pi-daddy"), /reserved/);
  s.assertAvailable("scout");
  const attempt = { owner: "pi-daddy" as const, taskId: "t", executionId: "e", cwd: dir, sessionId: "s" };
  for (const mode of ["pause", "cancel"] as const) {
    s.change(mode, null, rev());
    assert.throws(() => s.admit(attempt, () => true), /stopped/);
    s.change("resume", null, rev());
    assert.throws(() => s.admit(attempt), /reserved/);
  }
  s.change("budget", 3, rev());
  s.admit(attempt);
  assert.throws(() => s.assertAvailable("pi-daddy", true), /exhausted/);
  assert.equal(s.snapshot(1).admitted, 1);
  assert.equal(s.snapshot(1).reviewReserved, undefined);
});

test("a paused or cancelled task retains pending work until its owner settles it, and stale edits cannot reopen it", (t) => {
  const root = mkdtempSync(join(tmpdir(), "daddy-policy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const first = new TaskDispatch(root, "p", "t"),
    second = new TaskDispatch(root, "p", "t");
  first.admit({ owner: "pi-daddy", executionId: "one", sessionId: "s", cwd: root });
  first.change("pause", null, 0);
  assert.equal(second.snapshot(3).state, "pausing");
  assert.throws(() => second.admit({ owner: "scout", executionId: "next", sessionId: "s", cwd: root }), /stopped/);
  assert.throws(() => second.change("resume", null, 0), /changed/);
  first.change("cancel", null, first.snapshot(3).revision);
  assert.equal(second.snapshot(3).state, "cancelling");
  assert.throws(() => second.change("resume", null, second.snapshot(3).revision), /settling/);
  first.settle("pi-daddy", "one", "settled");
  assert.equal(second.snapshot(4).state, "cancelled");
  second.change("resume", null, second.snapshot(4).revision);
  assert.equal(first.snapshot(4).state, "open");
});

test("working copies permit simultaneous writers on separate roots; subfolders of a single copy share one slot", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "daddy-writers-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const a = join(root, "a"),
    b = join(root, "b");
  const git = promisify(execFile);
  await git("git", ["init", "-q", a]);
  await git("git", [
    "-C",
    a,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "-c",
    "core.hooksPath=/dev/null",
    "commit",
    "--allow-empty",
    "-qm",
    "fixture",
  ]);
  await git("git", ["-C", a, "-c", "core.hooksPath=/dev/null", "worktree", "add", "--quiet", "--detach", b, "HEAD"]);
  mkdirSync(join(a, "sub"));
  const host = { sessionId: "owner", cwd: a, privateSessionField: "runtime-only" };
  const release = await claimTaskWriter(root, a, host, "one");
  const inode = statSync(a, { bigint: true });
  const journal = new TaskDispatch(root, "working-copy", `${inode.dev}.${inode.ino}`, true);
  assert.deepEqual(journal.outstanding(), [{ owner: "pi-daddy", executionId: "one", sessionId: "owner", cwd: a }]);
  await assert.rejects(claimTaskWriter(root, join(a, "sub"), { ...host, sessionId: "other" }, "two"), /already owns/);
  const other = await claimTaskWriter(root, b, host, "elsewhere");
  other("settled");
  release("settled");
  const next = await claimTaskWriter(root, join(a, "sub"), host, "three");
  next("not-started");
});

// Breaks if a person whose Pi was killed is refused without the way out, or if the folder that is named is not the one.
test("the refusal names the folder to delete", async (t) => {
  const profile = mkdtempSync(join(tmpdir(), "daddy-left-behind-"));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const host = { cwd: profile, sessionId: "next" };
  await claimTaskWriter(profile, profile, { ...host, sessionId: "killed" }, "left-behind");
  await assert.rejects(claimTaskWriter(profile, profile, host, "refused"), {
    message:
      "A writer already owns this working copy. Reuse its result or select a separate registered worktree. " +
      "If no other Pi window works here, an earlier Pi was killed: close all Pi windows and delete the folder " +
      "pi-daddy/task-writers in the Pi profile.",
  });
  rmSync(join(profile, "pi-daddy", "task-writers"), { recursive: true });
  const release = await claimTaskWriter(profile, profile, host, "after-deleting");
  release("not-started");
});

test("a conflicting Bookie scope declines background replay and still blocks new work", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "daddy-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const host = { cwd: dir, sessionId: "resumed" };
  const handlers = new Map<string, (request: any) => void>();
  const events = {
    on: (key: string, handler: (request: any) => void) => {
      handlers.set(key, handler);
      return () => handlers.delete(key);
    },
    emit: (key: string, request: any) => handlers.get(key)?.(request),
  };
  let conflict = true;
  handlers.set("pi.task-history.v1.scope", (req) => {
    req.accept({ projectId: "project", taskId: "task", revision: 1, assertCurrent: async () => {} });
    if (conflict) req.unavailable();
  });
  const controller = createTaskDispatchController(
    events as never,
    () => host,
    () => dir,
  );
  t.after(() => controller.close());
  let reads = 0;
  const replay = () =>
    events.emit("pi.task-history.v1.replay", {
      version: 1,
      owner: "pi-daddy",
      ...host,
      projectId: "project",
      taskId: "task",
      after: 0,
      limit: 1,
      accept: () => {
        reads++;
      },
    });
  replay();
  assert.equal(reads, 0);
  await assert.rejects(controller.captureInline()!(), /scope is temporarily unavailable/);
  assert.match((await controller.reviewBlock())!, /could not be confirmed/);
  conflict = false;
  assert.equal(await controller.reviewBlock(), undefined);
  replay();
  assert.equal(reads, 1);
});

test("optional task broker distinguishes absent, revoked, stale and admitted scope, and late receipt cannot rerun work", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "daddy-scope-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const host = { cwd: dir, sessionId: "s" };
  let task: string | undefined,
    revoked = false;
  const bus = new Map<string, (data: any) => void>();
  const events = {
    on: (k: string, fn: (data: any) => void) => {
      bus.set(k, fn);
      return () => bus.delete(k);
    },
    emit: (k: string, msg: any) => bus.get(k)?.(msg),
  };
  bus.set("pi.task-history.v1.scope", (r) => {
    if (revoked) {
      r.unavailable();
      return;
    }
    if (task) {
      const selected = task;
      r.accept({
        projectId: "p",
        taskId: task,
        revision: 1,
        assertCurrent: async () => {
          if (revoked || selected !== task) throw Error("revoked");
        },
      });
    }
  });
  const controller = createTaskDispatchController(
    events as never,
    () => host,
    () => dir,
  );
  t.after(() => controller.close());
  function bind() {
    let bound: any;
    events.emit("pi.task-dispatch.v1.bind", {
      version: 1,
      owner: "scout",
      ...host,
      accept: (fn: any) => {
        bound = fn;
      },
    });
    return bound;
  }
  assert.equal(bind(), undefined);
  task = "first";
  const prior = bind();
  task = "second";
  await assert.rejects(prior({ operationId: "same" }), /revoked/);
  const attached = bind();
  const run = await attached({ operationId: "same" });
  run.finish("unknown");
  await assert.rejects(attached({ operationId: "same" }), /already reserved/);
  assert.equal((await controller.snapshot())?.outstanding, 1);
  await attached.reconcile({ operationId: "same", cleanup: "settled" });
  assert.equal((await controller.snapshot())?.outstanding, 0);
  let readPage: (() => Promise<ReturnType<TaskDispatch["page"]>>) | undefined;
  events.emit("pi.task-history.v1.replay", {
    version: 1,
    owner: "pi-daddy",
    ...host,
    projectId: "p",
    taskId: task,
    after: 0,
    limit: 1,
    accept: (fn: () => Promise<ReturnType<TaskDispatch["page"]>>) => {
      readPage = fn;
    },
  });
  assert.ok(readPage);
  const page = await readPage();
  assert.equal(page.after, 0);
  assert.equal(page.next, 1);
  assert.equal(page.more, true);
  assert.equal(page.events[0].state, "admitted");
  assert.ok(!JSON.stringify(page).includes(dir));
  assert.ok(!JSON.stringify(page).includes('"same"'));
  assert.deepEqual(await readPage(), page);
  const last = new TaskDispatch(dir, "p", "second").page(page.next, 1);
  assert.equal(last.more, false);
  assert.equal(last.events[0].state, "settled");
  assert.equal(last.events[0].operationId, page.events[0].operationId);
  const shown = await controller.snapshot();
  const action = taskControlRequest(
    { taskDispatch: shown, observation: { ...host, generation: "g" } } as DashboardSessionSnapshot,
    "task budget 2",
  );
  assert.ok(typeof action !== "string");
  assert.equal(action.edit.owner, "task");
  await controller.change({ ...action.edit, limit: 1 }, () => {});
  await controller.captureInline()!();
  const policy = (await controller.snapshot())!;
  await controller.change(
    {
      action: "pause",
      expected: { projectId: "p", taskId: "second", selectionRevision: 1, revision: policy.revision },
    },
    () => {},
  );
  await assert.rejects(controller.captureInline()!(), /stopped/);

  revoked = true;
  await assert.rejects(readPage(), /revoked/);
  assert.match((await controller.reviewBlock())!, /stopped/, "the pause holds where the task can no longer be asked");
  await assert.rejects(bind()({ operationId: "next" }), /stopped/);
  await assert.rejects(
    controller.change(action.edit, () => {}),
    /unavailable/,
  );
});

// Breaks if the rule for a folder without a task holds only in a window whose records Daddy has open. On Linux only one
// of two windows with the same conversation has them, and on a Mac none has.
test("without records of its own a window follows the same rule for sub-agents where no task is known", () => {
  const task = (r: any) => r.accept({ projectId: "p", taskId: "t", revision: 1, assertCurrent: async () => {} });
  const refusal = (bookie: (r: any) => void, beginsNoTask: boolean, window?: { cwd: string; sessionId: string }) =>
    createTaskDispatchController(
      { on: () => () => {}, emit: (_: string, r: any) => bookie(r) } as never,
      () => undefined,
      () => "unused",
      undefined,
      undefined,
      () => beginsNoTask,
      () => window,
    ).capture()?.onlyReading;
  const window = { cwd: "/as/typed", sessionId: "s" };
  const known = (r: any) => assert.deepEqual({ cwd: r.cwd, sessionId: r.sessionId }, window);
  assert.match(
    String(refusal((r) => (known(r), r.unavailable()), false, window)),
    /but not change files/,
    "home folder",
  );
  assert.match(String(refusal(() => {}, true, window)), /but not change files/, "Auto off");
  assert.equal(refusal(task, true, window), undefined, "Auto off, the task switched on by hand");
  assert.equal(
    refusal(() => {}, false, window),
    undefined,
    "without Bookie",
  );
  assert.equal(
    refusal(() => {}, true),
    undefined,
    "a sub-agent that starts one itself",
  );
});

test("declared tasks consume their root's shared allowance and expose only their original facts in replay", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "daddy-root-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = new TaskDispatch(dir, "project", "root");
  root.change("budget", 1, 0);
  root.admit({ owner: "harness", taskId: "first-child", executionId: "fixture", sessionId: "session", cwd: dir });
  root.settle("harness", "fixture", "settled", "first-child");
  assert.equal(root.snapshot(2, "sibling").inherited, true);
  assert.throws(
    () => root.admit({ owner: "pi-daddy", taskId: "sibling", executionId: "other", sessionId: "s", cwd: dir }),
    /shared.*exhausted/,
  );
  const own = root.page(0, 3, "first-child");
  assert.deepEqual(
    own.events.map((e) => e.state),
    ["admitted", "settled"],
  );
  assert.equal(own.next, 3);
  assert.equal(own.more, false);
  assert.deepEqual(root.page(0, 3, "sibling").events, []);
  assert.deepEqual(
    root.page(0, 3).events.map((e) => e.state),
    ["budget"],
  );
  const separate = new TaskDispatch(dir, "project", "independent");
  separate.admit({ owner: "pi-daddy", executionId: "other", sessionId: "s", cwd: dir });
  assert.equal(separate.snapshot(1).admitted, 1);
});

test("shared preview counts a whole group and Scout against one parent without billing or releasing pending work", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "daddy-share-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const host = { cwd: dir, sessionId: "local" };
  const bus = new Map<string, (r: any) => void>();
  const events = {
    on: (key: string, fn: (r: any) => void) => {
      bus.set(key, fn);
      return () => bus.delete(key);
    },
    emit: (key: string, r: any) => bus.get(key)?.(r),
  };
  let live = true,
    observe = true,
    selected = "child";
  bus.set("principal:observation-check:v1", (r) => {
    if (observe) r.allow();
  });
  bus.set("pi.task-history.v1.scope", (r) => {
    const taskId = selected;
    r.accept({
      projectId: "private-project",
      taskId,
      budgetRootTaskId: "parent",
      revision: 1,
      async assertCurrent() {
        if (!live || selected !== taskId) throw Error("revoked");
      },
    });
  });
  const controller = createTaskDispatchController(
    events as never,
    () => host,
    () => dir,
  );
  t.after(() => controller.close());
  const store = new TaskDispatch(dir, "private-project", "parent");
  const rev = () => store.snapshot(1).revision;
  store.change("budget", 4, rev(), "with-review");
  store.change("budget", 3, rev(), "pi-daddy");
  store.change("budget", 1, rev(), "scout");
  let check: any, read: any;
  events.emit("pi.task-dispatch.v1.bind", {
    version: 1,
    ...host,
    owner: "pi-daddy",
    preview: (fn: any) => {
      check = fn;
    },
    capacity: (fn: any) => {
      read = fn;
    },
  });
  assert.equal(await check(3), false);
  assert.equal(await check(2), true);
  for (const n of [0, -1, 1.5, 9, NaN, "1", null]) assert.equal(await check(n), false);
  assert.deepEqual(await read(), {
    state: "open",
    sharedLeft: 4,
    workersLeft: 2,
    scoutLeft: 1,
    outstanding: 0,
    reviewReserved: true,
    inherited: true,
  });
  assert.equal(store.snapshot(1).admitted, 0);
  const other = new TaskDispatch(dir, "private-project", "parent");
  other.admit({ ...host, owner: "scout", taskId: "child", executionId: "private-attempt" });
  const worker = await controller.capture()!("worker");
  worker.finish("settled");
  assert.equal(await check(2), false);
  assert.equal(await check(1), true);
  assert.deepEqual(await read(), {
    state: "open",
    sharedLeft: 2,
    workersLeft: 1,
    scoutLeft: 0,
    outstanding: 1,
    reviewReserved: true,
    inherited: true,
  });
  other.change("pause", null, rev());
  assert.equal((await read()).state, "pausing");
  assert.equal((await read()).workersLeft, 0);
  assert.equal(await check(), false);
  assert.equal(store.outstanding().length, 1);
  other.settle("scout", "private-attempt", "settled", "child");
  assert.equal((await read()).state, "paused");
  other.change("resume", null, rev());
  observe = false;
  assert.equal(await read(), undefined);
  observe = true;
  live = false;
  assert.equal(await check(1), false);
  assert.equal(await read(), undefined);
  live = true;
  selected = "new-task";
  assert.equal(await check(1), false);
  assert.equal(await read(), undefined);
  assert.equal(store.snapshot(1).admitted, 2);
});

test("parallel sessions cannot re-admit an unresolved Scout search, even with different call ids", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "daddy-scout-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const task = new TaskDispatch(dir, "project", "selected");
  task.change("budget", 5, 0, "with-review");
  const run = promisify(execFile);
  const url = new URL("../src/governance/task-dispatch.ts", import.meta.url).href;
  const child = `
 const [url,dir,id]=process.argv.slice(1);const {TaskDispatch}=await import(url);
 try{new TaskDispatch(dir,"project","selected").admit({owner:"scout",executionId:id,taskId:"selected",sessionId:id,cwd:dir,scoutKey:"a".repeat(64)});console.log("admitted")}
 catch(e){if(e.code!=="SCOUT_PENDING")throw e;console.log("held")}`;
  const result = await Promise.all(
    ["first", "second"].map((id) => run(process.execPath, ["--input-type=module", "--eval", child, url, dir, id])),
  );
  assert.deepEqual(result.map((r) => r.stdout.trim()).sort(), ["admitted", "held"]);
  const [pending] = task.outstanding();
  assert.equal(task.snapshot(1).admitted, 1);
  const again = new TaskDispatch(dir, "project", "selected");
  const next = { ...pending, executionId: "changed", sessionId: "fresh" };
  assert.throws(() => again.admit(next), /pending/i);
  assert.throws(() => again.admit({ ...next, scoutKey: "private" }), /identity/);
  assert.throws(() => again.admit({ ...next, owner: "jev" }), /identity/);
  again.admit({ ...next, scoutKey: "b".repeat(64) });
  assert.equal(again.snapshot(1).outstanding, 2);
  task.settle("scout", pending.executionId, "settled", "selected");
  again.admit({ ...next, executionId: "later" });
  assert.equal(again.snapshot(1).admitted, 3);
  assert.equal(again.snapshot(1).reviewReserved, true);
  assert.ok(!JSON.stringify(again.page(0, 10)).includes("a".repeat(64)));
});
