#!/usr/bin/env node
/**
 * Why sessions failed: the mechanical half of reading a run's failed sessions.
 *
 * After a live run, someone reads the failures to decide what to change in the harness. Most of that reading
 * asks one question of each session: how did it end? It changed nothing; it never ran anything after its last
 * change; or it ran something and still missed a requirement. This script answers that for every session whose
 * frozen verifier failed, from the session's own transcript, and prints the counts, so the next change can be
 * aimed at the largest class. Hand analysis of two runs found that 45 of 53 failures had run a command after
 * their last edit and still missed a requirement the request states in words.
 *
 * It classifies; it does not explain. A class says how a session ended, not why a check failed. Unscored
 * sessions are never counted as failures. A session whose transcript cannot be read is listed with kind
 * "unknown" and is never dropped.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sessionRow } from "./report.mjs";
import { readResults, sealedDir } from "./results.mjs";
import { loadTasks } from "./tasks.mjs";

export const KINDS = ["no-work", "message", "no-run-after-edit", "ran-and-missed", "unknown"];
const COMMAND_LIMIT = 200;
const HEALTH_LIMIT = 160;
const CHANGE_TOOLS = ["edit", "write"];

/** What a session did, in order, from its parsed transcript entries. */
export function sessionTrace(entries) {
  const toolCalls = [];
  let lastText = "";
  let lastChange = -1;
  for (const entry of entries) {
    const message = entry?.type === "message" ? entry.message : null;
    if (message?.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part?.type === "text" && typeof part.text === "string") lastText = part.text;
      if (part?.type !== "toolCall") continue;
      const call = { name: String(part.name) };
      if (part.name === "bash" && typeof part.arguments?.command === "string")
        call.command = part.arguments.command.slice(0, COMMAND_LIMIT);
      toolCalls.push(call);
      if (CHANGE_TOOLS.includes(call.name)) lastChange = toolCalls.length - 1;
    }
  }
  const named = (name) => toolCalls.filter((call) => call.name === name).length;
  return {
    toolCalls,
    edits: toolCalls.filter((call) => CHANGE_TOOLS.includes(call.name)).length,
    runs: named("bash"),
    runsAfterLastEdit: toolCalls.slice(lastChange + 1).filter((call) => call.name === "bash").length,
    delegations: named("delegate"),
    lastText,
  };
}

/** Sorted flags from the row: sign-off, blocking, time limit and the health line's own flags. */
function flagsOf(row) {
  const flags = new Set();
  if (row.approvedByFinalReview) flags.add("signed-off-wrong");
  if (row.finalReviewBlocked) flags.add("blocked");
  if (row.timedOut) flags.add("timed-out");
  for (const flag of row.health?.flags ?? []) {
    if (flag.includes("sent on")) flags.add("sent-on");
    if (flag.includes("contract")) flags.add("contract-not-met");
    if (flag.includes("tool calls failed")) flags.add("tool-errors");
  }
  // The acceptance tests of pi-daddy's quality features (2026-12-06), against the verifier that failed this session.
  const tests = row.quality?.acceptance;
  if (tests && !(tests.ran && tests.intact && !tests.broken)) flags.add("tests-not-run");
  else if (tests) flags.add(tests.failed > 0 ? "tests-failed" : "tests-passed-wrong");
  return [...flags].sort();
}

/**
 * How a failed session ended, tested in this order: no-work (no file changed and the task is not judged on its
 * final message), message (the task is judged on its final message), no-run-after-edit (nothing was run after the
 * last change), ran-and-missed. A null trace (no readable transcript) gives "unknown". Only failed rows are
 * classified.
 */
export function classifyFailure({ row, trace, task }) {
  if (row.status !== "fail") throw new Error(`Session ${row.id} did not fail; only failed sessions are classified`);
  const flags = flagsOf(row);
  if (!trace) return { kind: "unknown", flags };
  const needsMessage = task?.needsFinalMessage === true;
  if (trace.edits === 0 && !needsMessage) return { kind: "no-work", flags };
  if (needsMessage) return { kind: "message", flags };
  if (trace.runsAfterLastEdit === 0) return { kind: "no-run-after-edit", flags };
  return { kind: "ran-and-missed", flags };
}

const bump = (counts, key) => (counts[key] = (counts[key] ?? 0) + 1);
const ordered = (counts) => Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Failures and scored sessions per arm and per task. `rows` are every session's row; unscored ones count nowhere. */
export function summariseFailures(failures, rows) {
  const scored = rows.filter((row) => row.status !== "unscored");
  const arms = {};
  const tasks = {};
  for (const row of scored) {
    arms[row.arm] ??= { scored: 0, failed: 0, kinds: {}, flags: {} };
    arms[row.arm].scored++;
    tasks[row.task] ??= { task: row.task, scored: 0, failed: 0, arms: {}, checkCounts: {} };
    tasks[row.task].scored++;
    tasks[row.task].arms[row.arm] ??= { failed: 0, scored: 0 };
    tasks[row.task].arms[row.arm].scored++;
  }
  for (const failure of failures) {
    arms[failure.arm] ??= { scored: 0, failed: 0, kinds: {}, flags: {} };
    const arm = arms[failure.arm];
    arm.failed++;
    bump(arm.kinds, failure.kind);
    for (const flag of failure.flags) bump(arm.flags, flag);
    tasks[failure.task] ??= { task: failure.task, scored: 0, failed: 0, arms: {}, checkCounts: {} };
    const task = tasks[failure.task];
    task.failed++;
    task.arms[failure.arm] ??= { failed: 0, scored: 0 };
    task.arms[failure.arm].failed++;
    for (const check of failure.failedChecks) bump(task.checkCounts, check);
  }
  return {
    arms: Object.fromEntries(
      Object.entries(arms)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([name, arm]) => [name, { ...arm, kinds: ordered(arm.kinds), flags: ordered(arm.flags) }]),
    ),
    tasks: Object.values(tasks)
      .map(({ checkCounts, ...task }) => ({
        ...task,
        checks: Object.entries(checkCounts)
          .map(([check, count]) => ({ check, count }))
          .sort((a, b) => b.count - a.count || (a.check < b.check ? -1 : 1)),
      }))
      .sort((a, b) => b.failed - a.failed || (a.task < b.task ? -1 : 1)),
  };
}

const cut = (text, limit) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);
const cell = (text) => String(text).replaceAll("|", "\\|").replaceAll("\n", " ");

export function renderFailures(summary, failures) {
  const lines = ["# Failed sessions, by how they ended", ""];
  const arms = Object.entries(summary.arms);
  const flagNames = [...new Set(arms.flatMap(([, arm]) => Object.keys(arm.flags)))].sort();
  const kinds = KINDS.filter((kind) => kind !== "unknown" || arms.some(([, arm]) => arm.kinds.unknown));
  lines.push(
    "Only sessions whose verifier failed. Unscored sessions are in no count.",
    "",
    `| arm | failed / scored | ${[...kinds, ...flagNames.map((flag) => `${flag} (n)`)].join(" | ")} |`,
    `| --- | --- | ${[...kinds, ...flagNames].map(() => "---").join(" | ")} |`,
  );
  for (const [name, arm] of arms)
    lines.push(
      `| \`${name}\` | ${arm.failed} / ${arm.scored} | ${[...kinds.map((kind) => arm.kinds[kind] ?? 0), ...flagNames.map((flag) => `${flag} (${arm.flags[flag] ?? 0})`)].join(" | ")} |`,
    );
  const armNames = arms.map(([name]) => name);
  lines.push(
    "",
    "By task, failed / scored:",
    "",
    `| task | ${armNames.map((name) => `\`${name}\``).join(" | ")} | most missed checks |`,
    `| --- | ${armNames.map(() => "---").join(" | ")} | --- |`,
  );
  for (const task of summary.tasks.filter((entry) => entry.failed > 0))
    lines.push(
      `| ${task.task} | ${armNames.map((name) => `${task.arms[name]?.failed ?? 0} / ${task.arms[name]?.scored ?? 0}`).join(" | ")} | ${cell(task.checks.map(({ check, count }) => `${check} (${count})`).join(", "))} |`,
    );
  lines.push("", "Failed sessions (id · arm · task · rep · kind · flags · failed checks · health line):", "");
  for (const f of failures)
    lines.push(
      `- ${f.id} · ${f.arm} · ${f.task} · ${f.rep} · ${f.kind} · ${f.flags.join(", ") || "none"} · ${f.failedChecks.join(", ") || "none"} · ${f.healthLine ? cut(f.healthLine, HEALTH_LIMIT) : "no health line"}`,
    );
  lines.push("");
  return lines.join("\n");
}

/** The parsed entries of a session's transcript, or null when it is missing or has no readable line. */
function readTranscript(out, id) {
  const path = join(sealedDir(out, id), "session.jsonl");
  if (!existsSync(path)) return null;
  try {
    const text = readFileSync(path, "utf8");
    const entries = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        entries.push(JSON.parse(line));
      } catch {
        // A torn line (a session killed mid-write) is skipped; the lines around it are still read.
      }
    }
    return entries.length || !text.trim() ? entries : null;
  } catch {
    return null;
  }
}

/** Whether each task is judged on its final message, from the current checkout. A task not found is unknown. */
function currentTasks() {
  try {
    return new Map(loadTasks().map((task) => [task.id, task]));
  } catch {
    return new Map();
  }
}

export function readFailures(out) {
  const { manifest, sessions } = readResults(out);
  const tasks = currentTasks();
  const rows = sessions.map((session) => ({
    ...sessionRow(session),
    finalReviewBlocked: session.telemetry.finalReviewBlocked === true,
  }));
  const failures = rows
    .filter((row) => row.status === "fail")
    .map((row) => {
      const entries = readTranscript(out, row.id);
      const trace = entries ? sessionTrace(entries) : null;
      const { kind, flags } = classifyFailure({ row, trace, task: tasks.get(row.task) });
      return {
        id: row.id,
        arm: row.arm,
        task: row.task,
        rep: row.rep,
        kind,
        flags,
        failedChecks: row.failedChecks,
        healthLine: row.health?.line ?? null,
        trace: trace && {
          edits: trace.edits,
          runs: trace.runs,
          runsAfterLastEdit: trace.runsAfterLastEdit,
          delegations: trace.delegations,
        },
      };
    })
    .sort((a, b) => (a.arm + a.task + a.rep < b.arm + b.task + b.rep ? -1 : 1));
  return { manifest, rows, failures, summary: summariseFailures(failures, rows) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [out, flag, ...rest] = process.argv.slice(2);
  if (!out || out.startsWith("--") || (flag !== undefined && flag !== "--json") || rest.length) {
    console.error("Usage: node benchmarks/ambition/failures.mjs <results directory> [--json]");
    process.exit(2);
  }
  try {
    const { summary, failures } = readFailures(resolve(out));
    console.log(flag === "--json" ? JSON.stringify({ summary, failures }, null, 2) : renderFailures(summary, failures));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
