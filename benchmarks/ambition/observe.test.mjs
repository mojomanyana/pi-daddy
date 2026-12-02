import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createEventReader,
  MODEL_USAGE_ENTRY,
  readLedger,
  readSession,
  readUsage,
  sessionOutcome,
  sessionUsage,
} from "./observe.mjs";
import { REPOSITORY_ROOT } from "./tasks.mjs";

/** Streams captured from the real Pi CLI by the repository's own qualification fixtures. */
const captured = (name) =>
  readFileSync(join(REPOSITORY_ROOT, "packages/pi-daddy/test-integration/pi-sdk/fixtures", `${name}.jsonl`), "utf8");
const CONTRACT_LEDGER = join(
  REPOSITORY_ROOT,
  "packages/pi-daddy/contracts/ledger-record/v1/fixtures/ledger-record.jsonl",
);

function read(stream) {
  const reader = createEventReader();
  for (const line of stream.split("\n")) reader.line(line);
  return reader.result();
}
const exited = { spawnError: null, timedOut: false, exitCode: 0 };

// Breaks if the event reader stops understanding what Pi's `--mode json` really prints: where the assistant's
// text is, that the last assistant message decides the final text and the stop reason, how tool calls are named.
// These streams were captured from the real CLI, so this is the one check of the reader against Pi itself.
test("the event reader takes the final message, stop reason and tool calls from streams captured from the real Pi CLI", () => {
  const success = read(captured("success"));
  assert.equal(success.finalText, "final first\nfinal second final third");
  assert.deepEqual([success.assistantMessages, success.lastStopReason, success.settled], [1, "stop", true]);
  assert.equal(sessionOutcome({ process: exited, events: success }), "completed");

  const nested = read(captured("nested"));
  assert.deepEqual(nested.tools, { fixture_outer: 1, fixture_inner: 1 });

  const later = read(captured("stop-then-error"));
  assert.deepEqual([later.assistantMessages, later.lastStopReason], [2, "error"]);
});

// Breaks if a failed model request is taken for a finished session. Pi's JSON mode exits 0 when the provider
// fails, so the exit status says nothing: without this a rate limit would be scored as a failed delivery.
test("a failed model request is a provider error even though Pi exits 0", () => {
  const failed = read(captured("error"));
  assert.equal(failed.lastStopReason, "error");
  assert.equal(failed.lastError, "fixture terminal failure");
  assert.equal(sessionOutcome({ process: exited, events: failed }), "provider-error");
  assert.equal(sessionOutcome({ process: exited, events: read("") }), "no-answer", "Pi ended without any model answer");
  assert.equal(sessionOutcome({ process: { ...exited, exitCode: 1 }, events: read("not json\n") }), "no-answer");
  assert.equal(sessionOutcome({ process: { ...exited, timedOut: true }, events: read("") }), "timed-out");
  assert.equal(
    sessionOutcome({ process: { ...exited, spawnError: "spawn pi ENOENT" }, events: read("") }),
    "launch-failed",
  );
  // A blocked final review ends a print-mode session with a nonzero status; that is the session's own verdict.
  assert.equal(sessionOutcome({ process: { ...exited, exitCode: 1 }, events: read(captured("success")) }), "completed");
});

// Breaks if usage nobody reported is recorded as zero. The captured streams come from a scripted provider that
// reports all-zero usage, which is exactly the case to keep apart from a measurement.
test("usage a provider did not report is unknown, not zero", () => {
  assert.deepEqual(read(captured("success")).root, {
    tokens: "unknown",
    costUsd: "unknown",
    seenTokens: 0,
    seenCostUsd: 0,
  });
  assert.deepEqual(readUsage(undefined), { tokens: "unknown", costUsd: "unknown" });
  assert.deepEqual(readUsage({ input: 0, output: 0, totalTokens: 0, cost: { total: 0 } }), {
    tokens: "unknown",
    costUsd: "unknown",
  });
  assert.deepEqual(readUsage({ input: 900, output: 100, totalTokens: 1000, cost: { total: 0 } }), {
    tokens: 1000,
    costUsd: "unknown",
  });
  assert.deepEqual(
    readUsage({ input: 900, output: 100, totalTokens: 1000, cost: { total: 0, totalFromProvider: true } }),
    { tokens: 1000, costUsd: 0 },
  );
  assert.deepEqual(readUsage({ input: 900, output: 100, cacheRead: 50, cost: { total: 0.002 } }), {
    tokens: 1050,
    costUsd: 0.002,
  });

  const message = (usage) =>
    JSON.stringify({
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text: "x" }], usage, stopReason: "stop" },
    });
  const known = { input: 900, output: 100, totalTokens: 1000, cost: { total: 0.002 } };
  assert.deepEqual(read([message(known), message(known)].join("\n")).root, {
    tokens: 2000,
    costUsd: 0.004,
    seenTokens: 2000,
    seenCostUsd: 0.004,
  });
  // One model call without usage makes the session's total unknown; what was seen is kept as a lower bound.
  assert.deepEqual(read([message(known), message(undefined)].join("\n")).root, {
    tokens: "unknown",
    costUsd: "unknown",
    seenTokens: 1000,
    seenCostUsd: 0.002,
  });
});

// Breaks if the ledger reader stops matching the governance ledger pi-daddy writes: the record envelope, the
// child_lifecycle body, where a child's usage and model are. The file read here is the shipped contract fixture,
// generated by the production builders, so a contract change fails this test.
test("children and their usage are read from the shipped ledger contract fixture", () => {
  const ledger = readLedger(CONTRACT_LEDGER);
  assert.deepEqual([ledger.present, ledger.damaged, ledger.children.length], [true, false, 1]);
  const [child] = ledger.children;
  assert.equal(child.terminal, true);
  assert.equal(child.model, "openai-codex/gpt-5.3-codex");
  assert.deepEqual(readUsage(child.usage), { tokens: 185, costUsd: 0.2 });

  const events = { root: { tokens: 1000, costUsd: 0.5, seenTokens: 1000, seenCostUsd: 0.5 }, tools: { delegate: 1 } };
  const usage = sessionUsage({ events, ledger, ecosystem: true });
  assert.deepEqual(usage.children, { state: "complete", recorded: 1, tokens: 185, costUsd: 0.2 });
  assert.deepEqual(usage.total, { tokens: 1185, costUsd: 0.7 });
  assert.deepEqual(usage.childModels, ["openai-codex/gpt-5.3-codex"]);
});

// Breaks if a total is reported although part of it was never recorded: a delegation with no ledger, a child
// with no usage, a damaged ledger, or a tool that calls a model without reporting usage anywhere.
test("a session's total is known only when every part of it was recorded", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ambition-observe-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = { tokens: 1000, costUsd: 0.5, seenTokens: 1000, seenCostUsd: 0.5 };
  const absent = readLedger(join(dir, "none.jsonl"));
  assert.deepEqual(absent, { present: false, damaged: false, children: [] });
  const total = (given) =>
    sessionUsage({ ledger: absent, ecosystem: true, ...given, events: { root, tools: {}, ...given.events } }).total;

  assert.deepEqual(total({ ecosystem: false }), { tokens: 1000, costUsd: 0.5 }, "plain Pi cannot delegate");
  assert.deepEqual(
    total({}),
    { tokens: 1000, costUsd: 0.5 },
    "no delegation was made, so there are no children to miss",
  );
  assert.deepEqual(
    total({ events: { tools: { delegate: 1 } } }),
    { tokens: "unknown", costUsd: "unknown" },
    "delegated, but no ledger",
  );
  assert.deepEqual(
    total({ events: { tools: { quick_review: 2 } } }),
    { tokens: "unknown", costUsd: "unknown" },
    "unmetered model call",
  );
  assert.deepEqual(total({ events: { tools: { delegate_tournament: 1 } } }), { tokens: "unknown", costUsd: "unknown" });
  assert.deepEqual(total({ events: { root: { ...root, tokens: "unknown" } } }), { tokens: "unknown", costUsd: 0.5 });

  const line = (body) =>
    JSON.stringify({
      v: 1,
      seq: 1,
      prev: null,
      at: "2026-01-01T00:00:00.000Z",
      kind: "lifecycle",
      id: body.executionId,
      body,
    }) + "\n";
  const child = (executionId, more) => line({ ledgerVersion: 3, event: "child_lifecycle", executionId, ...more });
  const withUsage = { state: "completed", usage: { input: 400, output: 100, totalTokens: 500, cost: { total: 0.1 } } };
  writeFileSync(
    join(dir, "partial.jsonl"),
    child("exec:1", { state: "running" }) +
      child("exec:1", withUsage) +
      child("exec:2", { state: "failed", usageUnavailable: "session-missing" }),
  );
  const partial = sessionUsage({
    events: { root, tools: { delegate_all: 1 } },
    ledger: readLedger(join(dir, "partial.jsonl")),
    ecosystem: true,
  });
  assert.deepEqual(partial.children, { state: "partial", recorded: 2, tokens: "unknown", costUsd: "unknown" });
  assert.deepEqual(partial.total, { tokens: "unknown", costUsd: "unknown" });
  assert.deepEqual(partial.seen, { tokens: 1500, costUsd: 0.6 });

  writeFileSync(join(dir, "running.jsonl"), child("exec:1", { state: "running" }));
  assert.equal(
    sessionUsage({ events: { root, tools: {} }, ledger: readLedger(join(dir, "running.jsonl")), ecosystem: true }).total
      .tokens,
    "unknown",
    "a child that never ended",
  );

  writeFileSync(join(dir, "torn.jsonl"), child("exec:1", withUsage) + '{"v":1,"seq":2,"body":{"event":"child_li');
  const torn = readLedger(join(dir, "torn.jsonl"));
  assert.equal(torn.damaged, true);
  assert.equal(
    sessionUsage({ events: { root, tools: {} }, ledger: torn, ecosystem: true }).total.tokens,
    "unknown",
    "a damaged ledger",
  );
});

// Breaks if the session-file reader stops recognising the entries pi-daddy's final review appends
// (extensions/final-review.ts): a passed sign-off is a `custom` entry, a blocked one a `custom_message`.
test("final review outcomes are read from the session file", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ambition-session-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name, entries) => {
    writeFileSync(join(dir, name), entries.map((entry) => JSON.stringify(entry) + "\n").join(""));
    return readSession(join(dir, name));
  };
  const header = { type: "session", version: 3, id: "s", timestamp: "t", cwd: dir };
  const said = (text) => ({ type: "message", message: { role: "assistant", content: [{ type: "text", text }] } });
  const passed = write("passed.jsonl", [
    header,
    said("first"),
    { type: "custom", customType: "pi-daddy-final-review-passed", data: {} },
    said("last"),
  ]);
  assert.deepEqual([passed.finalReviewPassed, passed.finalReviewBlocked, passed.finalText], [true, false, "last"]);
  const blocked = write("blocked.jsonl", [
    header,
    said("only"),
    { type: "custom_message", customType: "pi-daddy-final-review-blocked", content: "BLOCKED" },
  ]);
  assert.deepEqual([blocked.finalReviewPassed, blocked.finalReviewBlocked], [false, true]);
  // The request for a review is neither outcome, and neither is a custom entry of the wrong kind.
  const asked = write("asked.jsonl", [
    header,
    { type: "custom_message", customType: "pi-daddy-final-review", content: "required" },
    { type: "custom_message", customType: "pi-daddy-final-review-passed" },
  ]);
  assert.deepEqual([asked.finalReviewPassed, asked.finalReviewBlocked], [false, false]);
  assert.equal(readSession(join(dir, "missing.jsonl")).present, false);
});

// Breaks if readSession stops counting pi-daddy's `pi-daddy-cold-review-unavailable` entries
// (extensions/review-deadline.ts, decision 2026-12-02): a review that timed out would again leave no trace in a run.
test("automatic reviews that gave no verdict are counted from the session file", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ambition-unavailable-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "s.jsonl");
  const unavailable = { type: "custom", customType: "pi-daddy-cold-review-unavailable", data: { reason: "timeout" } };
  const entries = [{ type: "session" }, unavailable, { ...unavailable, type: "custom_message" }, unavailable];
  writeFileSync(path, entries.map((entry) => JSON.stringify(entry) + "\n").join(""));
  assert.equal(readSession(path).coldReviewsUnavailable, 2);
  assert.equal(readSession(join(dir, "missing.jsonl")).coldReviewsUnavailable, 0);
});

// Breaks if the reader of pi-daddy's own model-call records (`pi-daddy:model-usage:v1`, decision 2026-12-01) counts
// a call without usage, a call that never ended, a stopped candidate's partial usage, or a metered tool execution
// without its `tool` entry (every older pi-daddy) as known; or stops adding the recorded calls to the total.
test("model calls pi-daddy makes itself are added, and only fully recorded ones make a known total", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ambition-observe-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const usage = (tokens, cost) => ({ input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens, cost: { total: cost } });
  const entry = (data) => ({ type: "custom", customType: MODEL_USAGE_ENTRY, id: "x", data: { v: 1, ...data } });
  const write = (name, entries) => {
    writeFileSync(join(dir, name), entries.map((e) => JSON.stringify(e) + "\n").join(""));
    return readSession(join(dir, name));
  };
  const root = { tokens: 1000, costUsd: 0.5, seenTokens: 1000, seenCostUsd: 0.5 };
  const ledger = readLedger(join(dir, "none.jsonl"));
  const usageOf = (session, toolCalls = []) => {
    const tools = {};
    for (const call of toolCalls) tools[call.toolName] = (tools[call.toolName] ?? 0) + 1;
    return sessionUsage({ events: { root, tools, toolCalls }, ledger, ecosystem: true, session });
  };
  const review = { toolName: "quick_review", toolCallId: "t1" };
  const complete = [
    entry({ kind: "started", call: "a", purpose: "quick-review", toolCallId: "t1" }),
    entry({ kind: "call", call: "a", purpose: "quick-review", toolCallId: "t1", usage: usage(30, 0.25) }),
    entry({ kind: "tool", toolName: "quick_review", toolCallId: "t1", calls: 1 }),
    entry({ kind: "started", call: "b", purpose: "cold-review" }),
    entry({ kind: "call", call: "b", purpose: "cold-review", model: "p/m", usage: usage(70, 0.125) }),
  ];
  const known = usageOf(write("complete.jsonl", complete), [review]);
  assert.deepEqual(known.total, { tokens: 1100, costUsd: 0.875 });
  assert.deepEqual(known.unmetered, []);
  assert.deepEqual(known.extension, {
    calls: 2,
    byPurpose: { "quick-review": 1, "cold-review": 1 },
    tokens: 100,
    costUsd: 0.375,
  });

  const older = usageOf(write("older.jsonl", []), [review]);
  assert.deepEqual(older.unmetered, ["quick_review"], "no tool entry: an older pi-daddy");
  assert.deepEqual(older.total, { tokens: "unknown", costUsd: "unknown" });

  const unclosed = usageOf(write("unclosed.jsonl", complete.filter((e) => e.data.kind !== "tool")), [review]);
  assert.deepEqual(unclosed.unmetered, ["quick_review"], "the tool did not finish");

  const open = usageOf(write("open.jsonl", complete.slice(0, 4)), [review]);
  assert.deepEqual(open.unmetered, ["cold-review"], "started and never ended");
  assert.equal(open.total.tokens, "unknown");

  const stopped = [
    entry({ kind: "started", call: "c", purpose: "tournament-candidate", toolCallId: "t2" }),
    entry({
      ...{ kind: "call", call: "c", purpose: "tournament-candidate", toolCallId: "t2" },
      ...{ usage: usage(500, 1), usageUnavailable: "stopped" },
    }),
    entry({ kind: "tool", toolName: "delegate_tournament", toolCallId: "t2", calls: 1 }),
  ];
  const partial = usageOf(write("stopped.jsonl", stopped), [{ toolName: "delegate_tournament", toolCallId: "t2" }]);
  assert.deepEqual(partial.unmetered, ["tournament-candidate"]);
  assert.deepEqual(partial.total, { tokens: "unknown", costUsd: "unknown" });
  assert.deepEqual(partial.seen, { tokens: 1500, costUsd: 1.5 }, "a stopped candidate's usage is a lower bound");

  const miscounted = [...stopped.slice(0, 2), entry({ kind: "tool", toolName: "delegate_tournament", toolCallId: "t2", calls: 2 })];
  assert.ok(
    usageOf(write("miscounted.jsonl", miscounted), [{ toolName: "delegate_tournament", toolCallId: "t2" }]).unmetered.includes(
      "delegate_tournament",
    ),
    "the tool made a call that is not recorded",
  );
});
