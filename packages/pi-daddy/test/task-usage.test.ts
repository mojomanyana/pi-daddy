import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { TaskDispatch } from "../src/governance/task-dispatch.ts";
import { createTaskDispatchController } from "../extensions/task-dispatch-controller.ts";

const measured = {
  wallMs: 300,
  reportedTokens: 23,
  tokens: { input: 5, output: 3, cacheRead: 13, cacheWrite: 2, unclassified: 0 },
  costUsd: 0.01,
  providerUsd: 0.01,
  costIncomplete: false,
};
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "task-meter-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const policy = {
    visible: 1,
    scope: true,
    trust: true,
    taskId: "OWNER-private",
    projectId: "PROJECT-private",
    budgetRootTaskId: "OWNER-private",
    revision: 1,
    delay: Promise.resolve(),
  };
  const connect = () => {
    let host = { cwd: dir, sessionId: "SESSION-private" };
    const owner = {};
    let summary: ((query: unknown) => void) | undefined;
    const events = {
      on: (key: string, fn: (query: unknown) => void) => {
        if (key === "principal:task-usage:v1") summary = fn;
        return () => {
          if (summary === fn) summary = undefined;
        };
      },
      emit(key: string, q: any) {
        if (key === "principal:observation-check:v1") {
          for (let i = 0; i < policy.visible; i++) q.allow(q.owner === owner);
        }
        if (key === "pi.task-history.v1.scope" && policy.scope)
          q.accept({
            ...policy,
            async assertCurrent() {
              await policy.delay;
              if (!policy.trust) throw Error("revoked");
            },
          });
      },
    };
    const control = createTaskDispatchController(
      events as never,
      () => host,
      () => dir,
    );
    t.after(() => control.close());
    return {
      control,
      async display(alter = {}) {
        let result: (() => Promise<import("../src/governance/task-usage.ts").TaskTotals | undefined>) | undefined;
        summary?.({
          version: 1,
          owner,
          ...host,
          ...alter,
          reply: (v: typeof result) => {
            result = v;
          },
        });
        return result;
      },
      switchSession: () => {
        host = { ...host };
      },
    };
  };
  return { dir, connect, policy };
}
test("one selected parent accounts for concurrent sessions and child tasks without changing admission controls", async (t) => {
  const { connect, dir, policy } = fixture(t);
  const a = connect().control,
    b = connect().control;
  const first = a.captureUsage()!,
    other = b.captureUsage()!;
  assert.deepEqual(readdirSync(dir), []);
  const payload = { ...measured, raw: "BODY-private", rows: [{ name: "FOLDER-private" }] };
  await Promise.all([first(payload), other(payload), first(payload)]);
  policy.taskId = "CHILD-private";
  const child = a.captureUsage()!;
  await child({ wallMs: 11, aborted: true, usageIncomplete: true, costIncomplete: true, costUsd: 0 });
  assert.equal((await b.snapshot())?.usage, undefined);
  policy.taskId = policy.budgetRootTaskId;
  const active = await connect().control.snapshot();
  assert.deepEqual(active?.usage, {
    requests: 3,
    wallMs: 611,
    aborted: 1,
    input: 10,
    output: 6,
    cacheRead: 26,
    cacheWrite: 4,
    unclassified: 0,
    reportedTokens: 46,
    partial: 1,
    unpriced: 1,
    costUsd: 0.02,
    providerUsd: 0.02,
    billedReports: 2,
  });
  assert.equal(active?.revision, 0);
  assert.equal(active?.admitted, 0);
  const dispatch = new TaskDispatch(dir, policy.projectId, policy.taskId);
  assert.equal(dispatch.page(0, 10).events.length, 0);
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((x) => x.endsWith(".json"));
  assert.equal(files.length, 3);
  for (const path of files)
    assert.doesNotMatch(readFileSync(join(dir, path), "utf8"), /private|SESSION|FOLDER|CHILD|OWNER|BODY|PROJECT/);
  policy.budgetRootTaskId = policy.taskId = "another";
  assert.equal((await b.snapshot())?.usage, undefined);
});
test("an untrusted, private, conflicting, changed or detached owner cannot report or reassign usage", async (t) => {
  const { dir, connect, policy } = fixture(t);
  const { control, switchSession } = connect();
  for (const visible of [0, 2]) {
    policy.visible = visible;
    assert.equal(control.captureUsage(), undefined);
  }
  policy.visible = 1;
  policy.scope = false;
  assert.equal(control.captureUsage(), undefined);
  policy.scope = true;
  const deny = control.captureUsage()!;
  policy.trust = false;
  await assert.rejects(deny(measured), /revoked/);
  policy.trust = true;
  await deny(measured);
  const hidden = control.captureUsage()!;
  policy.visible = 0;
  await hidden(measured);
  policy.visible = 1;
  await hidden(measured);
  const revision = control.captureUsage()!;
  policy.revision++;
  await revision(measured);
  let release!: () => void;
  policy.delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  const abandoned = control.captureUsage()!(measured);
  switchSession();
  release();
  await assert.rejects(abandoned, /session changed/);
  const stale = control.captureUsage()!;
  policy.taskId = "other";
  await stale(measured);
  const dismissed = control.captureUsage()!;
  control.close();
  await dismissed(measured);
  assert.deepEqual(readdirSync(dir), []);
});
test("private or revoked display requests never borrow cached totals", async (t) => {
  const { connect, policy } = fixture(t);
  const a = connect().control;
  await a.captureUsage()!(measured);
  assert.ok((await a.snapshot())?.usage);
  policy.visible = 0;
  assert.equal((await a.snapshot(true))?.usage, undefined);
  policy.visible = 1;
  policy.trust = false;
  await assert.rejects(a.snapshot(true), /revoked/);
});
test("numeric reports reject impossible amounts and corrupt metrics never disable dispatch", async (t) => {
  const { dir, connect, policy } = fixture(t);
  const usage = new TaskDispatch(dir, policy.projectId, policy.taskId).usage;
  for (const extra of [
    { reportedTokens: 999 },
    { costUsd: NaN },
    { providerUsd: 1234 },
    { wallMs: -1 },
    { tokens: { ...measured.tokens, input: -3 } },
  ])
    assert.throws(() => usage.record({ ...measured, ...extra }));
  assert.equal(usage.snapshot(), undefined);
  usage.record(measured);
  const file = readdirSync(dir, { recursive: true, encoding: "utf8" }).find((f) => f.endsWith(".json"))!;
  const raw = JSON.parse(readFileSync(join(dir, file), "utf8"));
  raw.event.output = 800;
  writeFileSync(join(dir, file), JSON.stringify(raw));
  const view = await connect().control.snapshot();
  assert.ok(view?.usageUnavailable);
  assert.equal(view.state, "open");
  assert.equal(view.revision, 0);
  assert.equal(view.usage, undefined);
});
test("two independent Pi processes charge one budget root without losing an update", async (t) => {
  const { dir } = fixture(t);
  const url = new URL("../src/governance/task-dispatch.ts", import.meta.url).href;
  const run = promisify(execFile);
  const code =
    'const [url,dir,row]=process.argv.slice(1);const {TaskDispatch}=await import(url);const owner=new TaskDispatch(dir,"p","t");owner.usage.record(JSON.parse(row))';
  await Promise.all(
    [1, 2].map(() => run(process.execPath, ["--input-type=module", "-e", code, url, dir, JSON.stringify(measured)])),
  );
  assert.equal(new TaskDispatch(dir, "p", "t").usage.snapshot()?.reportedTokens, 46);
});

test(
  "Windows separates task records, writer records and operation artifacts",
  { skip: process.platform !== "win32" },
  async (t) => {
    const { dir } = fixture(t);
    const {
      windowsArtifactDirectory: open,
      publishWindowsArtifact: put,
      checkWindowsArtifact: check,
    } = await import("../src/governance/operation-artifact-windows.ts");
    const base = join(dir, "pi-daddy"),
      id = "a".repeat(64);
    const task = join(base, "task-dispatch", id),
      usage = join(task, "usage-v4"),
      writer = join(base, "task-writers", id),
      op = join(base, "operation-results", id, id);
    for (const invalid of [
      join(base, "task-dispatch"),
      join(base, "task-dispatch", "label"),
      join(writer, "usage-v4"),
      join(writer, id),
      join(task, id),
      join(usage, "extra"),
      join(op, "usage-v4"),
      join(base, "other", id),
      join(dir, "task-dispatch", id),
    ])
      assert.throws(() => open(invalid, true));
    for (const root of [task, usage, writer]) {
      open(root, true);
      for (const name of [
        "0.json",
        "-1.json",
        "01.json",
        "9007199254740992.json",
        "1.js",
        "../1.json",
        "result.json",
        "final.txt",
        "1.json\n",
      ])
        assert.throws(() => put(root, name, "{}"));
      assert.equal(put(root, "1.json", "{}"), true);
      assert.equal(put(root, "1.json", "{}"), false);
      assert.ok(check(join(root, "1.json"), root).isFile());
      assert.throws(() => check(join(root, "result.json"), root));
    }
    open(op, true);
    assert.throws(() => put(op, "1.json", "{}"));
    assert.equal(put(op, "result.json", "{}"), true);
  },
);

test("terminal totals require the original task, owner and visibility until display", async (t) => {
  const { connect, policy } = fixture(t);
  const a = connect(),
    b = connect();
  const first = await a.display();
  assert.ok(first);
  assert.equal(await first(), undefined);
  await a.control.captureUsage()!(measured);
  // Reopening the same task shows prior usage without charging another request.
  const read = await b.display();
  assert.ok(read);
  const result = await read();
  assert.equal(result?.reportedTokens, 23);
  assert.equal(result?.requests, 1);
  assert.doesNotMatch(JSON.stringify(result), /private|projectId|taskId|sessionId/);
  assert.equal(await read(), undefined);
  assert.equal((await b.control.snapshot())?.admitted, 0);
  assert.equal(await b.display({ owner: {} }), undefined);
  assert.equal(await b.display({ sessionId: "unknown" }), undefined);
  assert.equal(await b.display({ cwd: "other" }), undefined);
  for (const visible of [0, 2]) {
    policy.visible = visible;
    assert.equal(await b.display(), undefined);
  }
  policy.visible = 1;
  const stale = await b.display();
  policy.revision++;
  assert.equal(await stale?.(), undefined);
  const sibling = await b.display();
  policy.taskId = "CHILD-private";
  assert.equal(await sibling?.(), undefined);
  assert.equal(await b.display(), undefined);
  policy.taskId = policy.budgetRootTaskId;
  const switched = await b.display();
  b.switchSession();
  assert.equal(await switched?.(), undefined);
  const lost = await b.display();
  policy.trust = false;
  assert.equal(await lost?.(), undefined);
  policy.trust = true;
  const held = await b.display();
  policy.visible = 0;
  assert.equal(await held?.(), undefined);
  policy.visible = 1;
  const ended = await b.display();
  b.control.close();
  assert.equal(await ended?.(), undefined);
  assert.equal(await b.display(), undefined);
});

test("a lost selection or revoked grant during a totals read discloses no earlier report", async (t) => {
  const { connect, policy } = fixture(t);
  const session = connect();
  await session.control.captureUsage()!(measured);
  let release!: () => void;
  policy.delay = new Promise<void>((r) => (release = r));
  const request = (await session.display())?.();
  policy.trust = false;
  release();
  assert.equal(await request, undefined);
  policy.trust = true;
  const ready = await session.display();
  policy.scope = false;
  assert.equal(await ready?.(), undefined);
});
