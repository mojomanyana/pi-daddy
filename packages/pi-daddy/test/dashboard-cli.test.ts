import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createServer } from "node:net";
import { after, test } from "node:test";
import { DASHBOARD_PROTOCOL_VERSION, dashboardFrame } from "../src/products/dashboard-cli.ts";
import { createDashboardDisplayControls } from "../src/products/dashboard-display-controls.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import {
  ActivityTimelineRecorder,
  activityTaskKey,
  defaultActivityTimelinePath,
  parseActivityTimeline,
} from "../src/products/activity-timeline.ts";
import { projectLedgerPath } from "../src/kernel/project-paths.ts";
import { recordLines } from "./record-fixtures.ts";

after(cleanupTempDirs);

test("the installed-style symlink actually invokes the dashboard bin", async () => {
  const cwd = await tempDir("dashboard-bin-");
  const link = join(cwd, "pi-daddy-dashboard");
  await symlink(join(import.meta.dirname, "..", "src", "products", "dashboard-cli.ts"), link);
  const env = {
    ...process.env,
    PI_DADDY_LEDGER: join(cwd, "grants.jsonl"),
    PI_DADDY_ACTIVITY_TIMELINE: join(cwd, "activity.jsonl"),
  };
  const output = execFileSync(process.execPath, [link, "--once", "--no-color"], { cwd, env, encoding: "utf8" });
  assert.match(output, /No governed executions recorded yet/);
});

test("a plugin opened before pi-daddy explains exact setup without modifying pi", async () => {
  const cwd = await tempDir("dashboard-setup-");
  const frame = await dashboardFrame({ cwd, color: false, width: 100 });
  assert.match(frame, /pi-daddy is missing or its ledger is inactive/i);
  assert.match(frame, /pi install npm:pi-daddy/);
  assert.match(frame, /export PI_DADDY_LEDGER=/);
  assert.match(frame, /\/grants dashboard/);
});

test("activity dashboard filters and loads exact private prompt/final only on demand", async () => {
  const cwd = await tempDir("dashboard-activity-");
  const recorder = new ActivityTimelineRecorder(cwd, {
    PI_DADDY_ACTIVITY_ROOT: "root-a",
    PI_DADDY_ACTIVITY_CONTENT: "on",
  });
  await recorder.start("exact submitted prompt", "model-a", "high");
  await recorder.skill("skill_available", { name: "review", source: "/skills/review", digest: "a".repeat(64) });
  await recorder.finish("exact final response");
  const task = parseActivityTimeline(
    await import("node:fs/promises").then(({ readFile }) => readFile(defaultActivityTimelinePath(cwd), "utf8")),
  ).tasks[0]!;
  const compact = await dashboardFrame({ cwd, details: true, filter: "skills" });
  assert.match(compact, /SKILL review/);
  const taskKey = activityTaskKey(task.rootId, task.id);
  assert.match(compact, new RegExp(`legacy ${taskKey}`));
  assert.doesNotMatch(compact, /exact submitted prompt/);
  const shown = await dashboardFrame({ cwd, details: true, activityDetail: { taskKey, field: "final" } });
  assert.match(shown, /exact final response/);
  const bad = await dashboardFrame({ cwd, activityDetail: { taskKey: "../secret", field: "final" } });
  assert.match(bad, /ACTIVITY DETAIL UNAVAILABLE/);
});

test("dashboard keeps displayed short aliases stable and resolves them only to their own root-qualified task", async () => {
  const cwd = await tempDir("dashboard-activity-alias-"),
    recorder = new ActivityTimelineRecorder(cwd, { PI_DADDY_ACTIVITY_ROOT: "root-a", PI_DADDY_ACTIVITY_CONTENT: "on" });
  await recorder.start("first prompt");
  await recorder.finish("first final");
  const display = createDashboardDisplayControls(true, true);
  const frame = () =>
    dashboardFrame({ cwd, color: false, width: 120, ...display.state, activityAliases: display.aliases });
  assert.match(await frame(), /User turn \[r1\/t1\]/);
  assert.equal(display.input("f r1/t1"), true);
  assert.match(await frame(), /first final/);
  await new ActivityTimelineRecorder(cwd, { PI_DADDY_ACTIVITY_ROOT: "root-b", PI_DADDY_ACTIVITY_CONTENT: "on" }).start(
    "second prompt",
  );
  assert.match(
    await frame(),
    /PRIVATE FINAL · root-a:/,
    "the old alias keeps selecting root-a after another root appears",
  );
});

test("dashboard detail commands select same-named tasks by root key and reject shorthand", async () => {
  const cwd = await tempDir("dashboard-activity-roots-"),
    first = new ActivityTimelineRecorder(cwd, { PI_DADDY_ACTIVITY_ROOT: "root-a", PI_DADDY_ACTIVITY_CONTENT: "on" }),
    second = new ActivityTimelineRecorder(cwd, { PI_DADDY_ACTIVITY_ROOT: "root-b", PI_DADDY_ACTIVITY_CONTENT: "on" });
  await first.childStarted("same-task", undefined, "one", "first prompt");
  await first.childFinished("same-task", undefined, "one", "first final", "completed");
  await second.childStarted("same-task", undefined, "two", "second prompt");
  await second.childFinished("same-task", undefined, "two", "second final", "completed");
  const firstKey = activityTaskKey("root-a", "same-task"),
    secondKey = activityTaskKey("root-b", "same-task");
  for (const [taskKey, field, expected] of [
    [firstKey, "prompt", "first prompt"],
    [firstKey, "final", "first final"],
    [secondKey, "prompt", "second prompt"],
    [secondKey, "final", "second final"],
  ] as const)
    assert.match(await dashboardFrame({ cwd, activityDetail: { taskKey, field } }), new RegExp(expected));
  const ambiguous = await dashboardFrame({ cwd, activityDetail: { taskKey: "same-task", field: "prompt" } });
  assert.match(ambiguous, /ACTIVITY DETAIL UNAVAILABLE/);
  assert.doesNotMatch(ambiguous, /first prompt|second prompt/);
});

test("an incompatible core/plugin protocol is loud and renders no guessed tree", async () => {
  const cwd = await tempDir("dashboard-protocol-");
  const frame = await dashboardFrame({
    cwd,
    ledgerPath: join(cwd, "ledger.jsonl"),
    protocol: DASHBOARD_PROTOCOL_VERSION + 1,
    color: false,
    width: 100,
  });
  assert.match(frame, /INCOMPATIBLE/);
  assert.match(frame, new RegExp(`plugin protocol ${DASHBOARD_PROTOCOL_VERSION}`));
  assert.match(frame, new RegExp(`core requested ${DASHBOARD_PROTOCOL_VERSION + 1}`));
  assert.doesNotMatch(frame, /No governed executions recorded/);
});

test("a configured ledger that does not exist yet remains a live empty view", async () => {
  const cwd = await tempDir("dashboard-empty-");
  const ledgerPath = projectLedgerPath(cwd);
  const frame = await dashboardFrame({ cwd, ledgerPath, color: false, width: 100 });
  assert.match(frame, /No governed executions recorded yet/);
  assert.match(frame, /waiting for ledger/);
});

test("a corrupt ledger is surfaced and never rewritten", async () => {
  const cwd = await tempDir("dashboard-corrupt-");
  const ledgerPath = projectLedgerPath(cwd);
  await mkdir(dirname(ledgerPath), { recursive: true });
  const content = "{not-json\n";
  await writeFile(ledgerPath, content);
  const frame = await dashboardFrame({ cwd, ledgerPath, color: false, width: 100 });
  assert.match(frame, /1 corrupt line/);
  assert.equal(await import("node:fs/promises").then(({ readFile }) => readFile(ledgerPath, "utf8")), content);
});

function completedLedger(): string {
  return recordLines(
    ...Array.from({ length: 6 }, (_, i) => {
      const executionId = `exec:00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
      const identity = {
        ledgerVersion: 3,
        ts: `2026-09-15T12:00:0${i}.000Z`,
        executionId,
        parentExecutionId: null,
        childId: "d0.1",
      };
      return [
        {
          ...identity,
          event: "capability_decision",
          parentId: "d0",
          depth: 1,
          agentType: `review-${i}`,
          requested: ["tool:read"],
          parentGrant: ["tool:read"],
          effective: ["tool:read"],
          denied: [],
          clipped: [],
          gatedBlocked: [],
          blocked: false,
          executor: "process",
          taskDigest: "a".repeat(64),
        },
        { ...identity, event: "child_lifecycle", state: "completed", executor: "process", exitCode: 0, signal: null },
      ];
    }).flat(),
  );
}

test("local display input expands and collapses ledger history through the frame", async () => {
  const cwd = await tempDir("dashboard-history-");
  const ledgerPath = join(cwd, "ledger.jsonl");
  await writeFile(ledgerPath, completedLedger());
  const display = createDashboardDisplayControls(false, true);
  const frame = () => dashboardFrame({ cwd, ledgerPath, color: false, ...display.state });
  const compact = await frame();
  assert.match(compact, /3 completed roots hidden/);
  assert.doesNotMatch(compact, /review-0/);
  assert.match(display.prompt(), /h Expand history/);
  assert.equal(display.input(" H "), true);
  const expanded = await frame();
  for (let i = 0; i < 6; i++) assert.match(expanded, new RegExp(`review-${i}`));
  assert.doesNotMatch(expanded, /roots hidden|grant tool:read/);
  assert.match(display.prompt(), /h Collapse history/);
  assert.equal(display.input("D"), true);
  assert.match(await frame(), /grant tool:read/);
  assert.equal(display.input("h"), true);
  assert.match(await frame(), /3 completed roots hidden/);
  assert.equal(display.input("d"), true);
  assert.equal(await frame(), compact);
});

test("non-ledger display controls preserve connected action keys and prompt", () => {
  const display = createDashboardDisplayControls(false, false);
  assert.equal(display.prompt(), "Action number / d Details, then Enter: ");
  for (const key of ["h", "1", "pause", ""]) assert.equal(display.input(key), false);
  assert.deepEqual(display.state, { details: false, history: false });
  assert.equal(display.input("d"), true);
  assert.deepEqual(display.state, { details: true, history: false });
});

// Disconnecting the helper from readline or omitting state from draw breaks the actual CLI path.
test(
  "ledger CLI readline accepts h, details, and collapse without dispatching an action",
  { timeout: 15000 },
  async () => {
    const cwd = await tempDir("dashboard-history-input-");
    const ledgerPath = join(cwd, "ledger.jsonl");
    await writeFile(ledgerPath, completedLedger());
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("PI_DADDY_")));
    const child = spawn(
      process.execPath,
      [join(import.meta.dirname, "..", "src", "products", "dashboard-cli.ts"), "--ledger", ledgerPath, "--no-color"],
      { cwd, env, stdio: ["pipe", "pipe", "pipe"] },
    );
    let output = "",
      errors = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      errors += chunk;
    });
    const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
    const screen = () => output.split("\u001b[2J\u001b[H").at(-1) ?? "";
    const waitFor = async (pattern: RegExp) => {
      const deadline = Date.now() + 4000;
      while (!pattern.test(screen())) {
        assert.equal(child.exitCode, null, errors);
        assert.ok(Date.now() < deadline, `missing ${pattern}: ${screen()} ${errors}`);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return screen();
    };
    try {
      await waitFor(/h Expand history/);
      assert.match(screen(), /3 completed roots hidden/);
      child.stdin.write("h\n");
      await waitFor(/h Collapse history/);
      for (let i = 0; i < 6; i++) assert.match(screen(), new RegExp(`review-${i}`));
      child.stdin.write("d\n");
      await waitFor(/grant tool:read/);
      assert.match(screen(), /review-0/);
      child.stdin.write("h\n");
      await waitFor(/h Expand history/);
      assert.match(screen(), /3 completed roots hidden/);
      assert.match(screen(), /grant tool:read/);
      assert.doesNotMatch(screen(), /review-0/);
      assert.doesNotMatch(output, /awaiting acknowledgement|REJECTED|ACKNOWLEDGED/);
    } finally {
      child.kill("SIGTERM");
      await closed;
    }
  },
);

test("shutdown during an awaited frame read cannot write after restoring the parent terminal", () => {
  const entry = new URL("../src/products/dashboard-cli.ts", import.meta.url).href;
  const script = `
    import assert from "node:assert/strict";
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    let release, entered;
    const reading = new Promise(resolve => { entered = resolve; });
    fs.promises.readFile = async () => { entered(); return new Promise(resolve => { release = resolve; }); };
    syncBuiltinESMExports();
    const { runDashboard } = await import(${JSON.stringify(entry)});
    Object.defineProperty(process.stdin, "isTTY", { value: true });
    Object.defineProperty(process.stdout, "isTTY", { value: true });
    process.stdout.columns = 42; process.stdout.rows = 16;
    const writes = [];
    process.stdout.write = value => { writes.push(String(value)); return true; };
    process.stdin.setRawMode = value => { process.stdin.isRaw = value; return process.stdin; };
    process.stdin.resume = process.stdin.pause = () => process.stdin;
    const done = runDashboard(["--ledger", "/fixture/pending-read"], {});
    await reading;
    process.emit("SIGTERM");
    await done;
    assert.equal(process.stdin.isRaw, false);
    assert.ok(writes.at(-1).endsWith("\\u001b[?25h\\u001b[?1049l"));
    const restored = writes.length;
    release("");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes.length, restored, "late frame must not draw over the parent screen");
  `;
  execFileSync(process.execPath, ["--input-type=module", "--eval", script], { timeout: 5000 });
});

for (const refused of [false, true])
  test(
    `normal dashboard close requests telemetry stop from the same owner (${refused ? "refused" : "confirmed"})`,
    { timeout: 10000 },
    async () => {
      const cwd = await tempDir("dashboard-telemetry-close-");
      const socketPath = join(cwd, "owner.sock");
      const owner = { sessionId: "telemetry-session", cwd, generation: "telemetry-generation" };
      const requests: Array<Record<string, unknown>> = [];
      const reply = {
        ok: true,
        rows: [],
        cost: null,
        auto: { enabled: false, source: "default" },
        pendingApprovals: [],
        observation: owner,
        settings: { telemetry: { enabled: true, status: "connected" } },
      };
      const server = createServer((socket) => {
        let input = "";
        socket.on("data", (data) => {
          input += data;
          if (!input.includes("\n")) return;
          const request = JSON.parse(input);
          requests.push(request);
          if (request.action === "set-telemetry" && refused)
            socket.end(JSON.stringify({ ok: false, error: "owner changed" }));
          else socket.end(JSON.stringify(reply));
        });
      });
      await new Promise<void>((resolve) => server.listen(socketPath, resolve));
      const child = spawn(
        process.execPath,
        [join(import.meta.dirname, "..", "src", "products", "dashboard-cli.ts"), "--no-color"],
        {
          cwd,
          env: {
            ...process.env,
            PI_DADDY_DASHBOARD_SESSION_SOCKET: socketPath,
            PI_DADDY_DASHBOARD_SESSION_TOKEN: "fixture-token",
          },
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      let stderr = "";
      child.stderr.on("data", (value) => {
        stderr += value;
      });
      const closed = new Promise<number | null>((resolve) => child.once("close", resolve));
      try {
        await new Promise<void>((resolve, reject) => {
          child.stdout.once("data", () => resolve());
          child.once("error", reject);
        });
        child.kill("SIGTERM");
        assert.equal(await closed, 0);
        const stop = requests.filter((request) => request.action === "set-telemetry");
        assert.equal(stop.length, 1);
        assert.equal(stop[0].enabled, false);
        assert.deepEqual(stop[0].expectedOwner, owner);
        assert.equal(stop[0].token, "fixture-token");
        if (refused) assert.match(stderr, /Telemetry stop unconfirmed/);
        else assert.doesNotMatch(stderr, /unconfirmed/);
      } finally {
        child.kill("SIGKILL");
        await closed;
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
  );
