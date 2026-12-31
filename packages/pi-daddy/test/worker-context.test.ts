/**
 * Worker context never borrows a parent's history or a sibling's observations. A previous message
 * is never enough to hide changed text. Unknown counters must not introduce untrusted labels.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerWorkerContext } from "../extensions/worker-context.ts";
import { beginWorkers, clearWorkers, currentWorkers, observeWorker, workerLines } from "../extensions/worker-usage.ts";
import { healthItem } from "../extensions/request-health.ts";
import { WORKER_ENTRY, MAX_WORKERS_SHOWN, workerNote, workerReport } from "../src/executors/worker-metrics.ts";

// Retain the original behavior tests with the explicit trial switch set.
const workerTrial = process.env.PI_DADDY_WORKER_CONTEXT;
test.before(() => {
  process.env.PI_DADDY_WORKER_CONTEXT = "auto";
});
test.after(() => {
  if (workerTrial === undefined) delete process.env.PI_DADDY_WORKER_CONTEXT;
  else process.env.PI_DADDY_WORKER_CONTEXT = workerTrial;
});
const note = {
  calls: 3,
  opening: 10,
  reads: 2,
  searches: 1,
  repeatReads: 1,
  omittedTokens: 139,
};
const text = "first result ".repeat(90);
function pair(id: string, value = text) {
  return [
    {
      role: "assistant",
      usage: { input: 1 },
      content: [{ type: "toolCall", id, name: "read", arguments: { path: "notes" } }],
    },
    {
      role: "toolResult",
      toolName: "read",
      toolCallId: id,
      isError: false,
      content: [{ type: "text", text: value }],
    },
  ];
}
function fixture(session?: object) {
  const hooks = new Map<string, Function>();
  const entries: any[] = [];
  registerWorkerContext(
    {
      on(name: string, fn: Function) {
        hooks.set(name, fn);
      },
      appendEntry(type: string, data: unknown) {
        entries.push({ type, data });
      },
    } as unknown as ExtensionAPI,
    session,
  );
  return {
    entries,
    run: (name: string, event: any = {}) => hooks.get(name)!(event, { model: { contextWindow: 100 } }),
  };
}
const user = { role: "user", content: "open" };
test("a main window that Pi loaded again with a sub-agent's marks in its environment measures nothing as a sub-agent", () => {
  for (const [session, written] of [
    [{ depth: 0 }, 0],
    [{ depth: 0, ownExecutionId: "leaf" }, 1],
    [{ depth: 1 }, 1],
    [{}, 1],
  ] as const) {
    const { entries, run } = fixture(session);
    run("before_agent_start");
    run("message_end", { message: { role: "assistant", usage: { input: 5, cacheWrite: 1 } } });
    run("agent_settled");
    assert.equal(entries.length, written, JSON.stringify(session));
  }
});
test("retained turns cannot trigger pressure or suppress fresh guidance after compaction", () => {
  const { run } = fixture();
  run("before_agent_start");
  const marker = { role: "compactionSummary", timestamp: 20 };
  const [a, x] = pair("old"),
    [b, y] = pair("fresh", text + "!");
  const messages = [
    marker,
    user,
    { ...a, timestamp: 10, usage: { totalTokens: 85 } },
    x,
    { ...b, timestamp: 21, usage: { totalTokens: 60 } },
    y,
  ];
  const view = run("context_with_system", { messages }).messages;
  assert.equal(view[0], marker);
  assert.equal(view[3], x);
  assert.match(view[5].content[0].text, /Context is growing/);
  run("message_end", { message: { ...user, timestamp: 42 } });
  const lost = [{ ...user, timestamp: 10 }, ...pair("parent"), ...pair("second")];
  assert.equal(run("context_with_system", { messages: lost }), undefined);
});
test("nested observations cannot claim more than the independent usage totals", () => {
  const row = {
    role: "review",
    depth: 0,
    tokens: { fresh: 5000, cached: 0, output: 1 },
  };
  const worker = { counters: note, children: { rows: [row], more: 0 } };
  const usage = {
    input: 100,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 101,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  for (const delegated of [
    { measured: 0, unmeasured: 1 },
    { measured: 1, unmeasured: 0, usage },
  ]) {
    const session = {};
    const report = beginWorkers(session);
    observeWorker(session, "review")({ worker, delegated });
    assert.equal(report.rows.length, 1);
    assert.equal(report.more, 1);
    assert.doesNotMatch(JSON.stringify(report), /5000/);
  }
  // Matching totals establish token counts, never independent evidence for nested file claims.
  const session = {};
  const report = beginWorkers(session);
  const nested = { ...row, inspection: "read" as const, tokens: { ...row.tokens, fresh: 100 } };
  observeWorker(
    session,
    "review",
  )({
    worker: { counters: note, children: { rows: [nested], more: 0 } },
    delegated: { measured: 1, unmeasured: 0, usage },
  });
  assert.equal(report.rows.length, 2);
  assert.equal(report.rows[1].tokens?.fresh, 100);
  assert.equal(report.rows[1].inspection, undefined);
});
test("a fork sees only its own matches; observe measures silently and off records nothing", (t) => {
  const saved = process.env.PI_DADDY_CONTEXT;
  t.after(() => {
    if (saved === undefined) delete process.env.PI_DADDY_CONTEXT;
    else process.env.PI_DADDY_CONTEXT = saved;
  });
  for (const mode of ["auto", "observe", "off"]) {
    process.env.PI_DADDY_CONTEXT = mode;
    const { entries, run } = fixture();
    const prompt = {
      systemPromptOptions: { sections: {} as Record<string, string> },
    };
    run("before_agent_start", prompt);
    assert.equal(Boolean(prompt.systemPromptOptions.sections["pi-daddy-reads"]), mode === "auto");
    const messages = [user, ...pair("parent"), user, ...pair("worker")];
    const start = (toolCallId: string, toolName = "read") => run("tool_execution_start", { toolName, toolCallId });
    start("worker");
    assert.equal(run("context_with_system", { messages }), undefined);
    start("search", "grep");
    start("repeat");
    const more = [...messages, ...pair("repeat")];
    const projected = run("context_with_system", { messages: more });
    if (mode === "auto") {
      assert.deepEqual(projected.messages.slice(0, messages.length), messages);
      assert.match(projected.messages.at(-1).content[0].text, /verified unchanged/);
    } else assert.equal(projected, undefined);
    assert.equal(run("context_with_system", { messages: [user, ...pair("repeat")] }), undefined);
    run("agent_settled");
    assert.equal(entries.length, mode === "off" ? 0 : 1);
    if (mode !== "off") {
      assert.equal(entries[0].type, WORKER_ENTRY);
      const counters = entries[0].data.counters;
      assert.deepEqual([counters.reads, counters.repeatReads, counters.searches], [2, 1, 1]);
      assert.equal(counters.omittedTokens > 0, mode === "auto");
      assert.doesNotMatch(JSON.stringify(entries), /notes|first result/);
    }
  }
});
test("only the latest request can receive results; completion is counted once and retries are distinct", () => {
  const session = {};
  beginWorkers(session);
  const prior = observeWorker(session, "review");
  beginWorkers(session);
  prior({ unavailable: "usage-missing" });
  assert.equal(currentWorkers(session), undefined);
  const observe = observeWorker(session, "review");
  const usage = {
    input: 4,
    output: 10,
    cacheRead: 18,
    cacheWrite: 2,
    totalTokens: 34,
    cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, total: 4 },
  };
  const observation = { usage, worker: { counters: note } };
  observe(observation);
  observe(observation);
  observeWorker(session, "review")({ unavailable: "usage-missing" });
  const workers = currentWorkers(session)!;
  assert.equal(workers.rows.length, 2);
  const lines = workerLines(workers)!;
  assert.match(
    lines.join(" "),
    /fresh 6.*cached 18.*75%.*out 10.*first fresh 10.*2 reads.*1 repeats.*usage unavailable/,
  );
  assert.deepEqual(healthItem({ line: "ok", workers })?.workerUse, lines);
  assert.equal(healthItem({ line: "old" })?.workerUse, undefined);
  clearWorkers(session);
  assert.equal(currentWorkers(session), undefined);
});
test("restoring worker observations strips text, bounds records and never guesses missing usage", () => {
  const invalid = {
    role: "private/file",
    depth: 0,
    task: "private task",
    counters: { ...note, foo: "private tool" },
    tokens: { fresh: -10, cached: 1, output: 9 },
  };
  const restored = workerNote({
    counters: { ...note, extra: "private note" },
    children: { rows: [invalid], more: 0 },
  });
  assert.ok(restored);
  assert.doesNotMatch(JSON.stringify(restored), /private|tokens/);
  assert.equal(workerReport({ rows: Array(MAX_WORKERS_SHOWN + 1).fill(invalid), more: 0 }), undefined);
  assert.equal(workerNote({ counters: { ...note, reads: 0 } }), undefined);
  assert.equal(workerLines({ rows: [null], more: 1 }), undefined);
  const session = {};
  const report = beginWorkers(session);
  observeWorker(session, "review")({ worker: restored });
  assert.equal(report.rows.length, 1, "no delegated usage, no invented descendant");
  for (let i = 0; i < MAX_WORKERS_SHOWN; i++) observeWorker(session, "other")({ unavailable: "session-missing" });
  assert.equal(report.rows.length, MAX_WORKERS_SHOWN);
  assert.equal(report.more, 1);
});
