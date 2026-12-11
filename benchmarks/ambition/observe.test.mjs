import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createEventReader,
  MODEL_USAGE_ENTRY,
  QUALITY_MARKS,
  readLedger,
  readContractAndHealth,
  readProfile,
  readQuality,
  readSession,
  readSignoffFollowUp,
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
  const usage = (tokens, cost) => ({
    input: tokens,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: tokens,
    cost: { total: cost },
  });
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

  const unclosed = usageOf(
    write(
      "unclosed.jsonl",
      complete.filter((e) => e.data.kind !== "tool"),
    ),
    [review],
  );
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

  const miscounted = [
    ...stopped.slice(0, 2),
    entry({ kind: "tool", toolName: "delegate_tournament", toolCallId: "t2", calls: 2 }),
  ];
  assert.ok(
    usageOf(write("miscounted.jsonl", miscounted), [
      { toolName: "delegate_tournament", toolCallId: "t2" },
    ]).unmetered.includes("delegate_tournament"),
    "the tool made a call that is not recorded",
  );
});

// Breaks if a session that used two models stops being costed record by record: observe.mjs taking one price for
// the whole session, dropping the model a ledger child or a `pi-daddy:model-usage:v1` call names, counting a model
// without a catalog price (a zero estimate) as free, or losing which model each of pi-daddy's independent checks
// ran on (`sessionUsage().reviews`, from the cold review's call record and the `review` child's ledger records).
test("a session on two models is costed record by record, and each independent check keeps its model", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ambition-two-models-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const usage = (tokens, cost) => ({
    input: tokens,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: tokens,
    cost: { total: cost },
  });
  const reader = createEventReader();
  // The session's own turns on the cheap model: 1,000 tokens for 2^-10 dollars each (binary fractions add exactly).
  for (let turn = 0; turn < 3; turn++) {
    reader.line(
      JSON.stringify({
        type: "message_end",
        message: {
          ...{ role: "assistant", content: [{ type: "text", text: "x" }], provider: "p", model: "cheap" },
          ...{ usage: usage(1000, 2 ** -10), stopReason: "stop" },
        },
      }),
    );
  }
  const events = reader.result();
  const body = (more) => JSON.stringify({ v: 1, body: { ledgerVersion: 3, ...more } }) + "\n";
  const child = (executionId, agent, modelId, used) =>
    body({ event: "capability_decision", executionId, agentType: agent }) +
    body({ event: "child_lifecycle", executionId, state: "running" }) +
    body({
      event: "child_lifecycle",
      executionId,
      state: "completed",
      resolvedModel: { provider: "p", modelId },
      usage: used,
    });
  const ledgerOf = (name, strongChildUsage) => {
    // The sign-off review on the strong model (the same 1,000 tokens cost 64 times as much there), and a builder
    // that stayed on the cheap one.
    writeFileSync(
      join(dir, name),
      child("exec:1", "review", "strong", strongChildUsage) + child("exec:2", "build", "cheap", usage(2000, 2 ** -9)),
    );
    return readLedger(join(dir, name));
  };
  const sessionOf = (name, coldUsage) => {
    const entry = (data) => ({ type: "custom", customType: MODEL_USAGE_ENTRY, data: { v: 1, ...data } });
    const entries = [
      entry({ kind: "started", call: "c", purpose: "cold-review" }),
      entry({ kind: "call", call: "c", purpose: "cold-review", model: "p/strong", usage: coldUsage }),
    ];
    writeFileSync(join(dir, name), entries.map((e) => JSON.stringify(e) + "\n").join(""));
    return readSession(join(dir, name));
  };

  const priced = sessionUsage({
    events,
    ledger: ledgerOf("priced.jsonl", usage(1000, 2 ** -4)),
    ecosystem: true,
    session: sessionOf("priced-session.jsonl", usage(500, 2 ** -5)),
  });
  assert.deepEqual(priced.byModel, {
    "p/cheap": { records: 4, tokens: 5000, costUsd: 5 * 2 ** -10 },
    "p/strong": { records: 2, tokens: 1500, costUsd: 2 ** -4 + 2 ** -5 },
  });
  // Each record at its own model's price: the strong model's 1,500 tokens cost 19 times the cheap model's 5,000.
  assert.deepEqual(priced.total, { tokens: 6500, costUsd: 5 * 2 ** -10 + 2 ** -4 + 2 ** -5 });
  assert.deepEqual(priced.reviews, [
    { kind: "cold-review", model: "p/strong" },
    { kind: "review-child", model: "p/strong" },
  ]);

  // The strong model has no catalog price: Pi estimates zero, which is no price, not free.
  const unpriced = sessionUsage({
    events,
    ledger: ledgerOf("unpriced.jsonl", usage(1000, 0)),
    ecosystem: true,
    session: sessionOf("unpriced-session.jsonl", usage(500, 0)),
  });
  assert.deepEqual(unpriced.byModel["p/strong"], { records: 2, tokens: 1500, costUsd: "unknown" });
  assert.deepEqual(
    unpriced.byModel["p/cheap"],
    { records: 4, tokens: 5000, costUsd: 5 * 2 ** -10 },
    "the priced model keeps its figure",
  );
  assert.deepEqual(unpriced.total, { tokens: 6500, costUsd: "unknown" });

  // A metered tool that left no record ran on a model nobody recorded: the labelled figures are not the whole.
  const unrecorded = sessionUsage({
    events: { ...events, tools: { quick_review: 1 }, toolCalls: [{ toolName: "quick_review", toolCallId: "q" }] },
    ledger: readLedger(join(dir, "none.jsonl")),
    ecosystem: true,
    session: readSession(join(dir, "none-session.jsonl")),
  });
  assert.deepEqual(unrecorded.byModel, {
    "model not recorded": { records: 1, tokens: "unknown", costUsd: "unknown" },
    "p/cheap": { records: 3, tokens: 3000, costUsd: 3 * 2 ** -10 },
  });
  assert.deepEqual(unrecorded.reviews, []);
});

// Breaks if the contract or the health record pi-daddy writes (decisions of 2026-12-05) stops being read, an earlier
// version wins over a later one, or a session without them stops reading as not recorded.
test("the request's contract and health line are read from the session file, the last of each", () => {
  const entries = [
    { type: "custom", customType: "pi-daddy-contract", data: { v: 1, source: "worker", version: 1, lines: ["a"] } },
    {
      type: "custom",
      customType: "pi-daddy-contract",
      data: { v: 1, source: "worker", version: 2, lines: ["a", "b"] },
    },
    {
      type: "custom",
      customType: "pi-daddy-request-health",
      data: { line: "3 model calls", flags: ["the delivery settled BLOCKED"], contract: { lines: 2, judged: false } },
    },
  ];
  assert.deepEqual(readContractAndHealth(entries), {
    contract: { source: "worker", version: 2, lines: 2 },
    health: { flags: ["the delivery settled BLOCKED"], contract: { lines: 2, judged: false }, line: "3 model calls" },
  });
  assert.deepEqual(readContractAndHealth([]), { contract: null, health: null });
});

// Breaks if a quality feature's trace in the session (pi-daddy's decision of 2026-12-06) stops being read: the hold
// for the requirements check, the brief and the planning advice in the opening message, an edit-check note in a
// tool result, or the last acceptance record. Also if pi-daddy rewords a text this reader looks for.
test("the quality features' traces are read from the session file", () => {
  const custom = (customType, content) => ({ type: "custom_message", customType, content, display: false });
  const acceptance = (data) => ({ type: "custom", customType: "pi-daddy-acceptance", data });
  const entries = [
    custom(
      "pi-daddy-request-brief",
      `${QUALITY_MARKS.brief}as found) ===\nFiles (2): a, b\n\n${QUALITY_MARKS.oracle} (advice):`,
    ),
    {
      type: "message",
      message: {
        role: "toolResult",
        content: [{ type: "text", text: `ok\n${QUALITY_MARKS.editNote} \`node --check a.js\` failed` }],
      },
    },
    { type: "message", message: { role: "assistant", content: [{ type: "text", text: QUALITY_MARKS.editNote }] } },
    custom("pi-daddy-requirements-check", "REQUIREMENTS CHECK"),
    acceptance({ v: 1, ran: true, intact: true, checks: 6, passed: 2, failed: 4, skipped: 0 }),
    custom("pi-daddy-requirements-check", "The acceptance tests failed 1 check(s):"),
    acceptance({ v: 1, ran: true, intact: true, broken: "no summary", checks: 6, passed: 5, failed: 1, skipped: -1 }),
  ];
  assert.deepEqual(readQuality(entries), {
    requirementsChecks: 2,
    brief: true,
    oracle: true,
    editNotes: 1,
    acceptance: { ran: true, intact: true, broken: true, checks: 6, passed: 5, failed: 1, skipped: 0 },
  });
  assert.deepEqual(readQuality([custom("pi-daddy-request-brief", "nothing known")]), {
    requirementsChecks: 0,
    brief: false,
    oracle: false,
    editNotes: 0,
    acceptance: null,
  });
  const source = (file) => readFileSync(join(REPOSITORY_ROOT, "packages/pi-daddy", file), "utf8");
  assert.ok(source("extensions/workspace-brief.ts").includes(`"${QUALITY_MARKS.brief}`));
  assert.ok(source("extensions/edit-check.ts").includes(`\`${QUALITY_MARKS.editNote}`));
  assert.ok(source("extensions/quality.ts").includes('"pi-daddy-request-brief"'));
  // The planning advice, the requirements check, the acceptance record and the request profile were removed from
  // pi-daddy in 2.0.0 (decision 2026-12-11); they are still read, so a run of an earlier pi-daddy reports the same.
  for (const gone of ["src/kernel/oracle.ts", "extensions/acceptance-tests.ts", "extensions/request-profile.ts"])
    assert.ok(!existsSync(join(REPOSITORY_ROOT, "packages/pi-daddy", gone)), gone);
});

// Breaks if readProfile stops keeping the last request's profile (a session has one entry per request), lets a
// malformed field through (a probability outside 0..1 would skew the report's medians), reads an unknown harness
// action as anything but "settled", keeps fields pi-daddy did not define, or returns a record for a session
// without one (readSession must say null, not an empty profile).
test("the request profile keeps the last entry and normalises what is malformed", () => {
  const entry = (data) => ({ type: "custom", customType: "pi-daddy-request-profile", data });
  assert.equal(readProfile([]), null);
  assert.equal(readProfile([{ type: "custom", customType: "pi-daddy-request-health", data: {} }]), null);
  const good = {
    v: 1,
    model: "openrouter-direct/typesafe/jev-1.14",
    threshold: 0.6,
    kind: "change",
    size: "medium",
    clauses: [0.9, null, 0.1],
    boundaries: [{ reply: "finished", review: 0.7, harness: "sent-on" }],
    facts: { edits: 3, runs: 2, statedSize: "small", clauseCount: 3 },
    unavailable: ["boundary"],
    ms: { opening: 120, clauses: 80, boundary: null },
  };
  assert.deepEqual(readProfile([entry({ ...good, kind: "answer" }), entry(good)]), good);
  assert.deepEqual(
    readProfile([
      entry({
        model: "",
        threshold: 2,
        kind: "poem",
        size: "huge",
        clauses: [0.5, 1.5, "x", -0.1, 0],
        boundaries: [
          { reply: "chatting", review: Number.NaN, harness: "gave-up", extra: true },
          { reply: "partial", review: 1, harness: "continued" },
          null,
        ],
        facts: { edits: -1, runs: 1.5, statedSize: "huge", clauseCount: "3" },
        unavailable: ["opening", 7],
        ms: { opening: -5, clauses: "fast" },
        surprise: true,
      }),
    ]),
    {
      v: 1,
      model: null,
      threshold: null,
      kind: null,
      size: null,
      clauses: [0.5, null, null, null, 0],
      boundaries: [
        { reply: null, review: null, harness: "settled" },
        { reply: "partial", review: 1, harness: "continued" },
        { reply: null, review: null, harness: "settled" },
      ],
      facts: { edits: 0, runs: 0, statedSize: null, clauseCount: 0 },
      unavailable: ["opening"],
      ms: { opening: null, clauses: null, boundary: null },
    },
  );
  assert.deepEqual(readProfile([entry("not an object")]), null);
  assert.deepEqual(readProfile([entry({})]).boundaries, []);
  const dir = mkdtempSync(join(tmpdir(), "ambition-profile-"));
  try {
    const path = join(dir, "session.jsonl");
    writeFileSync(path, [{ type: "session" }, entry(good)].map((line) => JSON.stringify(line) + "\n").join(""));
    assert.deepEqual(readSession(path).profile, good);
    writeFileSync(path, JSON.stringify({ type: "session" }) + "\n");
    assert.equal(readSession(path).profile, null);
    assert.equal(readSession(join(dir, "missing.jsonl")).profile, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Breaks if the transcript stops being read for what the worker did after a FAIL sign-off: a verdict taken from a
// tool other than delegate or from the middle of a result, an edit before the first FAIL counted as acting on it,
// or a session with no verdict reported as having one. The quality smoke run of 2026-12-06 had four sessions
// that changed nothing after a FAIL; the report's table of that comes from here.
test("the sign-off verdicts and whether a file changed after the first FAIL are read from the transcript", () => {
  const calls = (...names) => ({
    type: "message",
    message: { role: "assistant", content: names.map((name) => ({ type: "toolCall", name, arguments: {} })) },
  });
  const result = (toolName, text) => ({
    type: "message",
    message: { role: "toolResult", toolName, content: [{ type: "text", text }] },
  });
  const fail = result("delegate", "VERDICT: FAIL\n\nBLOCKERS\n- app:9 touches itself");
  assert.deepEqual(readSignoffFollowUp([calls("write", "bash"), calls("delegate"), fail, calls("delegate"), fail]), {
    verdicts: ["FAIL", "FAIL"],
    changedAfterFirstFail: false,
  });
  assert.deepEqual(
    readSignoffFollowUp([
      calls("write"),
      fail,
      calls("bash", "edit"),
      result("delegate", " VERDICT: PASS\nNOTES: none"),
    ]),
    { verdicts: ["FAIL", "PASS"], changedAfterFirstFail: true },
  );
  assert.deepEqual(readSignoffFollowUp([calls("edit"), result("delegate", "VERDICT: UNVERIFIED"), calls("write")]), {
    verdicts: ["UNVERIFIED"],
    changedAfterFirstFail: null,
  });
  // A title above the verdict and Markdown marks on its line are passed over, as pi-daddy reads it since 2026-12-07.
  assert.deepEqual(
    readSignoffFollowUp([
      calls("write"),
      result("delegate", "## Review: `total()` in cart.cjs\n\nVERDICT: FAIL\n\nBLOCKERS\n- per line"),
      calls("edit"),
      result("delegate", "**VERDICT: PASS**"),
    ]),
    { verdicts: ["FAIL", "PASS"], changedAfterFirstFail: true },
  );
  // Not a sign-off: another tool's text, a delegate result that only mentions a verdict, and no review at all.
  assert.equal(
    readSignoffFollowUp([
      result("bash", "VERDICT: FAIL"),
      result("delegate", "The child said VERDICT: FAIL"),
      result("delegate", "## Review\nIt reads well.\nVERDICT: PASS"),
    ]),
    null,
  );
  assert.equal(readSignoffFollowUp([]), null);
});
