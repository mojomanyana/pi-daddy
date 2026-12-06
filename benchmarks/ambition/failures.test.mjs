import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { classifyFailure, readFailures, renderFailures, sessionTrace, summariseFailures } from "./failures.mjs";
import { createResults, sealedDir, writeBlinded, writeSealed } from "./results.mjs";

const call = (name, args = {}) => ({
  type: "message",
  message: { role: "assistant", content: [{ type: "toolCall", name, arguments: args }] },
});
const said = (text) => ({ type: "message", message: { role: "assistant", content: [{ type: "text", text }] } });
const result = (toolName) => ({
  type: "message",
  message: { role: "toolResult", toolName, isError: false, content: [] },
});
const row = (given = {}) => ({
  id: "s1",
  task: "t1",
  arm: "standard",
  rep: 1,
  status: "fail",
  failedChecks: ["a"],
  approvedByFinalReview: false,
  finalReviewBlocked: false,
  timedOut: false,
  health: null,
  ...given,
});
const kindOf = (entries, given = {}, task = { needsFinalMessage: false }) =>
  classifyFailure({ row: row(given), trace: sessionTrace(entries), task }).kind;

test("sessionTrace counts edits, runs, runs after the last edit and delegations, and keeps the last text", () => {
  // Breaks if write is not counted as a change, if runs before the last edit count as after it, if a bash command
  // is not cut at 200 characters, or if the last text is not the last one said.
  const trace = sessionTrace([
    said("first"),
    call("bash", { command: "x".repeat(300) }),
    call("edit", {}),
    result("edit"),
    call("write", {}),
    call("bash", { command: "npm test" }),
    call("delegate", {}),
    said("done"),
  ]);
  assert.equal(trace.edits, 2);
  assert.equal(trace.runs, 2);
  assert.equal(trace.runsAfterLastEdit, 1);
  assert.equal(trace.delegations, 1);
  assert.equal(trace.lastText, "done");
  assert.equal(trace.toolCalls[0].command.length, 200);
  assert.equal(trace.toolCalls[2].command, undefined);
  assert.deepEqual(sessionTrace([]).toolCalls, []);
});

test("each kind is reached by its own trace", () => {
  // Breaks if a kind is misclassified, or if a run before the last edit is taken as a run after it.
  assert.equal(kindOf([call("bash", {}), said("x")]), "no-work");
  assert.equal(kindOf([call("edit"), call("bash")], {}, { needsFinalMessage: true }), "message");
  assert.equal(kindOf([call("bash"), call("edit")]), "no-run-after-edit");
  assert.equal(kindOf([call("edit"), call("bash")]), "ran-and-missed");
});

test("the kinds are tested in the stated order", () => {
  // Breaks if a message task with no edit becomes no-work, or if a message task with edits and no run becomes
  // no-run-after-edit.
  assert.equal(kindOf([said("x")], {}, { needsFinalMessage: true }), "message");
  assert.equal(kindOf([call("edit")], {}, { needsFinalMessage: true }), "message");
  assert.equal(kindOf([said("x")], {}, undefined), "no-work");
});

test("flags are sorted and come from the row and its health flags", () => {
  // Breaks if a flag is missed, misnamed or unsorted, or if an unrelated health flag adds one.
  const given = {
    approvedByFinalReview: true,
    finalReviewBlocked: true,
    timedOut: true,
    health: { flags: ["request sent on early", "contract lines not met", "3 tool calls failed", "something else"] },
  };
  const { flags } = classifyFailure({ row: row(given), trace: sessionTrace([call("edit"), call("bash")]), task: {} });
  assert.deepEqual(flags, ["blocked", "contract-not-met", "sent-on", "signed-off-wrong", "timed-out", "tool-errors"]);
  assert.deepEqual(classifyFailure({ row: row(), trace: sessionTrace([]), task: {} }).flags, []);
});

test("a failed session's acceptance tests are flagged by what they said", () => {
  // Breaks if tests that all passed on a failed delivery are not named (the tests were too weak), if a changed or
  // unfinished run counts as a run, or if a session without tests gets a flag.
  const flagsFor = (acceptance) =>
    classifyFailure({
      row: row({ quality: { acceptance } }),
      trace: sessionTrace([call("edit"), call("bash")]),
      task: {},
    }).flags;
  const ran = { ran: true, intact: true, broken: false, passed: 4, failed: 0 };
  assert.deepEqual(flagsFor(ran), ["tests-passed-wrong"]);
  assert.deepEqual(flagsFor({ ...ran, failed: 2 }), ["tests-failed"]);
  assert.deepEqual(flagsFor({ ...ran, intact: false }), ["tests-not-run"]);
  assert.deepEqual(flagsFor({ ...ran, broken: true }), ["tests-not-run"]);
  assert.deepEqual(flagsFor({ ...ran, ran: false }), ["tests-not-run"]);
  assert.deepEqual(flagsFor(null), []);
});

test("a pass or unscored row is never classified", () => {
  // Breaks if a session that did not fail is given a kind and so counted among the failures.
  for (const status of ["pass", "unscored"])
    assert.throws(() => classifyFailure({ row: row({ status }), trace: sessionTrace([]), task: {} }), /did not fail/);
});

test("a missing trace gives unknown and keeps the flags", () => {
  // Breaks if a session without a transcript is dropped, guessed at, or loses its flags.
  assert.deepEqual(classifyFailure({ row: row({ timedOut: true }), trace: null, task: {} }), {
    kind: "unknown",
    flags: ["timed-out"],
  });
});

const failure = (id, arm, task, kind, flags = [], failedChecks = ["a"], healthLine = null) => ({
  id,
  arm,
  task,
  rep: 1,
  kind,
  flags,
  failedChecks,
  healthLine,
});
const rows = [
  row({ id: "1", arm: "standard", task: "t1" }),
  row({ id: "2", arm: "standard", task: "t1", status: "pass", failedChecks: [] }),
  row({ id: "3", arm: "standard", task: "t2", status: "unscored", failedChecks: [] }),
  row({ id: "4", arm: "ambition", task: "t1", failedChecks: ["a", "b"] }),
  row({ id: "5", arm: "ambition", task: "t2", failedChecks: ["b"] }),
];
const failures = [
  failure("1", "standard", "t1", "no-work", ["timed-out"]),
  failure("4", "ambition", "t1", "ran-and-missed", ["sent-on"], ["a", "b"], "h".repeat(300)),
  failure("5", "ambition", "t2", "ran-and-missed", [], ["b"]),
];

test("the summary counts kinds and flags per arm and failed checks per task", () => {
  // Breaks if unscored or passing sessions are counted as failures, if scored excludes passes, or if the
  // per-task checks are unsorted or miscounted.
  const summary = summariseFailures(failures, rows);
  assert.deepEqual(summary.arms.standard, { scored: 2, failed: 1, kinds: { "no-work": 1 }, flags: { "timed-out": 1 } });
  assert.equal(summary.arms.ambition.failed, 2);
  assert.deepEqual(summary.arms.ambition.kinds, { "ran-and-missed": 2 });
  const t1 = summary.tasks.find((task) => task.task === "t1");
  assert.deepEqual(t1.arms, { standard: { failed: 1, scored: 2 }, ambition: { failed: 1, scored: 1 } });
  assert.deepEqual(t1.checks, [
    { check: "a", count: 2 },
    { check: "b", count: 1 },
  ]);
  assert.equal(summary.tasks[0].task, "t1");
});

test("the markdown has the arm table, the task table and the failed-session list", () => {
  // Breaks if a column or row is missing, if the health line is not cut at 160 characters, or if a failure is omitted.
  const markdown = renderFailures(summariseFailures(failures, rows), failures);
  assert.match(
    markdown,
    /\| arm \| failed \/ scored \| no-work \| message \| no-run-after-edit \| ran-and-missed \| sent-on \(n\) \| timed-out \(n\) \|/,
  );
  assert.match(markdown, /\| `ambition` \| 2 \/ 2 \| 0 \| 0 \| 0 \| 2 \| sent-on \(1\) \| timed-out \(0\) \|/);
  assert.match(markdown, /\| t1 \| 1 \/ 1 \| 1 \/ 2 \| a \(2\), b \(1\) \|/);
  assert.match(markdown, /- 4 · ambition · t1 · 1 · ran-and-missed · sent-on · a, b · h{159}…\n/);
  assert.match(markdown, /- 1 · standard · t1 · 1 · no-work · timed-out · a · no health line\n/);
  assert.equal(markdown.split("\n").filter((line) => line.startsWith("- ")).length, 3);
});

test("readFailures reads a results directory, classifies from transcripts and lists a missing one as unknown", () => {
  // Breaks if the file layout is misread, if unscored or passing sessions appear, if a missing transcript drops
  // the session, or if the transcript is not found under the sealed directory.
  const out = mkdtempSync(join(tmpdir(), "failures-"));
  try {
    createResults(out, { reps: 1, arms: ["standard"], tasks: [{ id: "t1", set: "working", checks: ["a"] }] });
    const verdict = (status, passed) => ({
      verifier: { status, checks: [{ name: "a", passed, detail: "" }] },
      claim: { label: "success" },
    });
    const sessions = [
      ["pass0000", verdict("pass", true), "completed"],
      ["ran00000", verdict("fail", false), "completed"],
      ["gone0000", verdict("fail", false), "completed"],
      ["unsc0000", verdict("fail", false), "no-answer"],
    ];
    sessions.forEach(([id, judgement, outcome], rep) => {
      writeBlinded(out, id, { task: { id: "t1" }, finalMessage: "", judgement, workspace: null });
      writeSealed(out, id, {
        cell: { task: { id: "t1" }, arm: { id: "standard" }, rep },
        telemetry: { outcome, wallMs: 1, finalReviewPassed: id === "ran00000", health: null },
      });
    });
    const lines = [call("edit"), call("bash", { command: "npm test" })].map((entry) => JSON.stringify(entry));
    writeFileSync(join(sealedDir(out, "ran00000"), "session.jsonl"), lines.join("\n") + "\n");
    mkdirSync(sealedDir(out, "pass0000"), { recursive: true });
    const { failures, rows, summary } = readFailures(out);
    assert.equal(rows.length, 4);
    assert.deepEqual(
      failures.map((item) => [item.id, item.kind, item.flags]),
      [
        ["ran00000", "ran-and-missed", ["signed-off-wrong"]],
        ["gone0000", "unknown", []],
      ],
    );
    assert.deepEqual(summary.arms.standard.kinds, { "ran-and-missed": 1, unknown: 1 });
    assert.equal(summary.arms.standard.scored, 3);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
