import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { createTaskDispatchController } from "../extensions/task-dispatch-controller.ts";
import { taskInlineControl } from "../extensions/task-inline-control.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

test("task controls hold new root inline work and permit history, inspection and independently governed children", async () => {
  let checks = 0;
  let stopped = true;
  const session = {
    depth: 0,
    taskDispatch: {
      captureInline: () => async () => {
        checks++;
        if (stopped) throw Error("Task dispatch is stopped. Inspect task controls before resuming.");
      },
    },
  };
  for (const name of ["write", "edit", "bash", "powershell", "apply_patch"]) {
    assert.match((await taskInlineControl(name, session))!.reason, /paused or cancelled/);
  }
  for (const name of ["read", "ls", "find", "grep", "bookie_read", "delegate", "custom_edit"]) {
    assert.equal(await taskInlineControl(name, session), undefined);
  }
  assert.equal(await taskInlineControl("bash", { ...session, depth: 1, ownExecutionId: "child" }), undefined);
  assert.equal(checks, 5);
  stopped = false;
  assert.equal(await taskInlineControl("write", session), undefined);
  assert.equal(await taskInlineControl("write", { depth: 0 }), undefined);
  assert.equal(checks, 6);
});

/** The real controller over a Bookie that answers as `bookie.answer` says, for a window in `cwd`. */
async function windows() {
  const directory = await tempDir("task-pause-");
  const bookie = { answer: "ok" as "ok" | "unavailable" | "silent" | "changed" | "conflict" };
  const open = (cwd: string) => {
    const bus = new EventEmitter();
    bus.on("pi.task-history.v1.scope", (request) => {
      if (bookie.answer === "unavailable") return request.unavailable();
      if (bookie.answer === "silent") return;
      const assertCurrent = async () => {
        if (bookie.answer === "changed") throw Error("Selected task changed: private detail");
      };
      request.accept({ projectId: "p", taskId: "t", revision: 1, assertCurrent });
      if (bookie.answer === "conflict") request.unavailable();
    });
    const events = {
      emit: (name: string, data: unknown) => bus.emit(name, data),
      on: (name: string, listener: (data: unknown) => void) => {
        bus.on(name, listener);
        return () => bus.off(name, listener);
      },
    };
    const host = { cwd, sessionId: "s" };
    const said: string[] = [];
    const taskDispatch = createTaskDispatchController(
      events as never,
      () => host,
      () => directory,
      undefined,
      (message) => said.push(message),
    );
    const session = { depth: 0, taskDispatch };
    const edit = () => taskInlineControl("edit", session);
    /** Everything that asks before delegated work starts. Each rejects when that work is refused. */
    const starts = {
      subagent: async () => taskDispatch.capture()?.assertAvailable(),
      scout: async () => {
        let admit: ((input: { operationId: string }) => Promise<{ finish(state: string): void }>) | undefined;
        const accept = (bound: typeof admit) => (admit = bound);
        bus.emit("pi.task-dispatch.v1.bind", { version: 1, owner: "scout", ...host, accept });
        (await admit?.({ operationId: randomUUID() }))?.finish("settled");
      },
      continuation: async () => taskDispatch.captureDelivery().assertMayContinue(true),
      review: async () => {
        const held = await taskDispatch.reviewBlock();
        if (held) throw Error(held);
      },
    };
    const change = async (action: "pause" | "cancel" | "resume") => {
      const { revision } = (await taskDispatch.snapshot())!;
      const expected = { projectId: "p", taskId: "t", selectionRevision: 1, revision };
      await taskDispatch.change({ action, expected }, () => {});
    };
    return { edit, starts, change, said, taskDispatch };
  };
  const folder = (name: string) => {
    mkdirSync(join(directory, name));
    return join(directory, name);
  };
  return { bookie, open, folder, journals: join(directory, "pi-daddy", "task-dispatch") };
}

// Breaks if a task that cannot be looked up stops all work again (print mode, Auto off, the folder spelled
// differently), or if it hides that the user paused or cancelled this folder's task, also in a second window.
test("a task that cannot be looked up stops work only when this folder's last task was paused or cancelled", async () => {
  const { bookie, open, folder } = await windows();
  const project = folder("project");
  const first = open(project);
  bookie.answer = "unavailable";
  assert.equal(await first.edit(), undefined, "no task was ever seen here");
  bookie.answer = "ok";
  assert.equal(await first.edit(), undefined, "an open task");
  for (const answer of ["unavailable", "silent", "changed"] as const) {
    bookie.answer = answer;
    assert.equal(await first.edit(), undefined, `open task, ${answer}`);
  }
  for (const action of ["pause", "cancel"] as const) {
    bookie.answer = "ok";
    await first.change(action);
    for (const answer of ["ok", "unavailable", "silent", "changed"] as const) {
      bookie.answer = answer;
      for (const window of [first, open(project)])
        if (answer !== "silent" || window === first)
          assert.match((await window.edit())!.reason, /paused or cancelled/, `${action}, ${answer}`);
    }
    bookie.answer = "unavailable";
    assert.equal(await open(folder(`other-${action}`)).edit(), undefined, "another folder has its own task");
    if (action === "cancel") break;
    bookie.answer = "ok";
    await first.change("resume");
    bookie.answer = "unavailable";
    assert.equal(await first.edit(), undefined, "resumed");
  }
  assert.deepEqual(first.said, [], "nobody is told of a look-up that changes nothing");
});

// Breaks if a sub-agent, a Scout search or a requested review is refused again where Bookie cannot name the task (print
// mode, Auto off, the folder spelled differently, after /bookie-reattach), if one starts there although the user
// stopped the task, or if two answers at once pass for none.
test("delegated work and reviews go on without a task that cannot be looked up, unless the user stopped it", async () => {
  const { bookie, open, folder } = await windows();
  const project = folder("project");
  const first = open(project);
  const allowed = async (window: ReturnType<typeof open>, when: string) => {
    for (const [what, start] of Object.entries(window.starts)) await assert.doesNotReject(start(), `${what}, ${when}`);
  };
  const refused = async (window: ReturnType<typeof open>, why: RegExp, when: string) => {
    for (const [what, start] of Object.entries(window.starts)) await assert.rejects(start(), why, `${what}, ${when}`);
  };
  for (const answer of ["unavailable", "ok", "unavailable", "silent"] as const) {
    bookie.answer = answer;
    await allowed(first, answer);
  }
  bookie.answer = "ok";
  assert.equal((await first.taskDispatch.snapshot())!.admitted, 1, "only the search that had a task counts against it");
  bookie.answer = "conflict";
  await refused(first, /scope is temporarily unavailable|could not be confirmed/, "two answers");
  for (const action of ["pause", "cancel"] as const) {
    bookie.answer = "ok";
    await first.change(action);
    for (const answer of ["ok", "unavailable", "silent"] as const) {
      bookie.answer = answer;
      await refused(first, /dispatch is stopped/, `${action}, ${answer}`);
      if (answer !== "silent")
        await refused(open(project), /dispatch is stopped/, `${action}, ${answer}, a new window`);
    }
    bookie.answer = "unavailable";
    await allowed(open(folder(`other-${action}`)), "another folder");
    if (action === "cancel") break;
    bookie.answer = "ok";
    await first.change("resume");
    bookie.answer = "unavailable";
    await allowed(first, "resumed");
  }
  assert.deepEqual(first.said, [], "nobody is told of a look-up that changes nothing");
});

// Breaks if a damaged journal stops work, passes in silence, or shows what the provider said.
test("a journal that cannot be read is reported once and does not stop work", async () => {
  const { bookie, open, folder, journals } = await windows();
  const project = folder("project");
  const first = open(project);
  await first.edit();
  await first.change("pause");
  for (const name of readdirSync(journals, { recursive: true }).map(String))
    if (statSync(join(journals, name)).isFile()) writeFileSync(join(journals, name), "damaged");
  bookie.answer = "changed";
  const second = open(project);
  assert.equal(await second.edit(), undefined);
  bookie.answer = "unavailable";
  assert.equal(await second.edit(), undefined);
  for (const start of Object.values(second.starts)) await start();
  assert.equal(second.said.length, 1);
  assert.match(second.said[0], /^Could not read whether this project's task is paused, so work goes on\./);
  assert.doesNotMatch(second.said[0], /private detail/);
});
