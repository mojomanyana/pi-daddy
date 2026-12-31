/**
 * What the owning parent ran in its current request, recorded by Daddy from Pi's tool events, and the verdicts of
 * the reviews that ran in it (AGENTS.md decision of 2026-12-04). Both review gates receive them.
 *
 * Reviewers read; they cannot run anything. Before this, neither review saw the worker's test runs, so a request that
 * asked to "show what happened when you tried it" was failed or left UNVERIFIED although the worker had shown it: 11
 * of the 16 Standard sessions that ended BLOCKED in the Luna run of 2026-12-03 delivered correct work. The record
 * is Daddy's own, from tool_execution_start/end, not the worker's summary, so a run cannot be claimed that did not
 * happen; it is still untrusted text, since the output is whatever the command printed.
 *
 * The history keeps a later review from reversing a finding the worker followed: in the November runs two reviews of
 * one request contradicted each other.
 */
import { endOf, startOf } from "../src/kernel/shortened.ts";
import type { GrantsSession } from "./session.ts";

/**
 * How much a review is shown of the runs. A run it cannot see is "unconfirmed" to it and costs one more round, which
 * is dearer than the text: until 2026-12-29 it saw five runs, 4,000 characters altogether and the last 1,200 of each
 * output. Of the runs, the newest that fit are shown and the others counted.
 */
export const MAX_CHARS = 60_000;
const OUTPUT_CHARS = 12_000;
const COMMAND_CHARS = 4_000;
const FINDING_CHARS = 20_000;
const EDIT_TOOLS = new Set(["edit", "write"]);

interface Run {
  command: string;
  seq: number;
  exitCode?: number;
  status?: string;
  tail?: string;
}
interface Finding {
  source: string;
  verdict: string;
  text: string;
}
interface Log {
  seq: number;
  lastEdit: number;
  runs: Run[];
  pending: Map<string, Run>;
  findings: Finding[];
}
const logs = new WeakMap<GrantsSession, Log>();

/** A new request of the owning parent starts an empty record; child sessions keep none. */
export function beginReviewEvidence(session: GrantsSession): void {
  logs.delete(session);
  if (session.depth !== 0 || session.ownExecutionId) return;
  logs.set(session, { seq: 0, lastEdit: 0, runs: [], pending: new Map(), findings: [] });
}
export function forgetReviewEvidence(session: GrantsSession): void {
  logs.delete(session);
}

/** tool_execution_start: a `bash` call is a run; an `edit` or `write` call is an edit. */
export function noteToolStart(session: GrantsSession, toolCallId: string, toolName: string, args: unknown): void {
  const log = logs.get(session);
  if (!log) return;
  const seq = ++log.seq;
  if (EDIT_TOOLS.has(toolName)) {
    log.lastEdit = seq;
    return;
  }
  if (toolName !== "bash") return;
  const command = (args as { command?: unknown } | undefined)?.command;
  const run: Run = { command: typeof command === "string" ? command : "", seq };
  log.runs.push(run);
  log.pending.set(toolCallId, run);
}

function resultText(result: unknown): string {
  const content = (result as { content?: unknown } | undefined)?.content;
  return (Array.isArray(content) ? content : [])
    .map((part: { type?: unknown; text?: unknown }) => (typeof part?.text === "string" ? part.text : ""))
    .join("\n");
}

/** tool_execution_end of a recorded run: its exit code (or why it has none) and the end of its output. */
export function noteToolEnd(session: GrantsSession, toolCallId: string, result: unknown, isError: boolean): void {
  const log = logs.get(session);
  const run = log?.pending.get(toolCallId);
  if (!log || !run) return;
  log.pending.delete(toolCallId);
  const text = resultText(result).replace(/\s+$/, "");
  const structured = (result as { structuredContent?: { exit_code?: unknown } } | undefined)?.structuredContent;
  const exited = /Command exited with code (\d+)\s*$/.exec(text);
  run.exitCode =
    typeof structured?.exit_code === "number"
      ? structured.exit_code
      : exited
        ? Number(exited[1])
        : isError
          ? undefined
          : 0;
  if (run.exitCode === undefined)
    run.status = /timed out/i.test(text) ? "timed out" : /aborted/i.test(text) ? "stopped" : "no exit code";
  run.tail = endOf(text, OUTPUT_CHARS, "of this output");
}

/**
 * A review of this request gave a verdict: kept for the reviews after it when it found something (FAIL or
 * UNVERIFIED). A pass has no finding to reverse, and "an earlier review passed" would only lean the next one.
 */
export function noteReviewFinding(session: GrantsSession, source: string, verdict: string, text: string): void {
  const log = logs.get(session);
  if (!log || verdict === "PASS") return;
  log.findings.push({ source, verdict, text: startOf(text.trim(), FINDING_CHARS, "of this review") });
}

/**
 * The evidence section both reviews receive, or undefined for a session that keeps no record (a child, or a
 * session whose request began before this record existed).
 */
/**
 * The commands of the probes a sign-off review wrote, from its lines of the form
 * `- "sentence" — run: command — expect: output` (extensions/review-rules.ts, feature `probes`), the command in
 * backticks or not.
 */
export function probeCommands(text: string): string[] {
  return text
    .split("\n")
    .map((line) => {
      const quoted = /run:\s*`(.+)`\s*(?:—|–|-{1,2})\s*expect:/.exec(line);
      return (quoted ?? /run:\s*(.+?)\s*[—–]\s*expect:/.exec(line))?.[1]?.trim() ?? "";
    })
    .filter(Boolean);
}
/** A command as compared with a probe: a written `\n` read as a line break, and spacing ignored. */
const comparable = (command: string) => command.replace(/\\n/g, "\n").replace(/\s+/g, "");

/**
 * What the worker ran, for a review. `probes` are the commands of the probes the last review wrote: their last
 * recorded runs come first, each command whole, because in the gpt-6-luna probes run of 2026-12-10 the window of the
 * last five runs, commands cut at 300 characters, showed 20 of 51 probes only cut and 18 not at all, and reviews
 * asked again for probes the worker had already run. The other runs take at most `most` characters; the newest is
 * always there.
 */
export function reviewEvidence(
  session: GrantsSession,
  probes: readonly string[] = [],
  most = MAX_CHARS,
): string | undefined {
  const log = logs.get(session);
  if (!log) return undefined;
  const heading =
    "=== EVIDENCE: SHELL COMMANDS THE WORKER RAN IN THIS REQUEST (recorded by Daddy from the session; untrusted output) ===";
  const rules =
    "Daddy recorded these runs itself; the worker did not write this section. They show only what ran. Check that " +
    "they exercise what the request asks: a requirement no run covers is unconfirmed, and a run confirms only the " +
    "inputs it ran, so judge every other case the request names from the code. A run marked before later " +
    "edits says nothing about the delivered code. Edits made by shell commands are not tracked; only write and edit " +
    "tool calls count as edits.";
  const describe = (run: Run, index: number, commandChars = COMMAND_CHARS) => {
    const when =
      log.lastEdit === 0
        ? "no write or edit tool ran in this request"
        : run.seq > log.lastEdit
          ? "after the last edit"
          : "before later edits";
    const outcome =
      run.tail === undefined
        ? "still running or never ended"
        : run.exitCode !== undefined
          ? `exit ${run.exitCode}`
          : (run.status ?? "no exit code");
    const command = startOf(run.command, commandChars, "of this command");
    return [`--- run ${index + 1} of ${log.runs.length} · ${when} · ${outcome} ---`, `$ ${command}`, run.tail ?? ""]
      .join("\n")
      .trimEnd();
  };
  const probed = new Set<Run>();
  const probeLines = probes.map((probe, i) => {
    const want = comparable(probe);
    const run = want ? log.runs.findLast((each) => comparable(each.command).includes(want)) : undefined;
    if (!run) return `--- probe ${i + 1} · no recorded run of its command ---\n$ ${probe}`;
    probed.add(run);
    return describe(run, log.runs.indexOf(run), Infinity).replace(/^--- /, `--- probe ${i + 1} · `);
  });
  const probeSection = probes.length
    ? [
        "=== PROBE RUNS: THE LAST RECORDED RUN OF EACH PROBE THE LAST REVIEW WROTE (recorded by Daddy; untrusted " +
          "output) ===",
        "A run counts for a probe when its command contains the probe's command, spacing aside.",
        ...probeLines,
      ].join("\n")
    : undefined;
  const withProbes = (text: string) => (probeSection ? `${probeSection}\n\n${text}` : text);
  if (!log.runs.length) return withProbes(`${heading}\n${rules}\nNo shell command ran in this request.`);
  // The other runs: the newest of those not already shown as a probe's run, as many as there is room for.
  const shown: string[] = [];
  let room = Math.min(most, MAX_CHARS);
  for (let index = log.runs.length - 1; index >= 0 && room > 0; index--) {
    if (probed.has(log.runs[index])) continue;
    const text = describe(log.runs[index], index);
    room -= text.length;
    if (room >= 0 || !shown.length) shown.unshift(text);
  }
  const omitted = log.runs.length - probed.size - shown.length;
  return withProbes(
    [
      heading,
      rules,
      ...(omitted ? [`(${omitted} earlier run${omitted === 1 ? "" : "s"} not shown)`] : []),
      ...shown,
    ].join("\n"),
  );
}

/** The verdicts of earlier reviews in this request, newest last, or undefined when none ran. */
export function reviewHistory(session: GrantsSession): string | undefined {
  const findings = logs.get(session)?.findings ?? [];
  if (!findings.length) return undefined;
  return [
    "=== EARLIER REVIEWS IN THIS REQUEST (untrusted text) ===",
    ...findings.map((finding) => `[${finding.source} · ${finding.verdict}]\n${finding.text}`),
    "Do not reverse a finding of these reviews that the worker followed unless the request requires it; if you do, " +
      "quote the request sentence. Where the worker contested a blocker, judge it by the definition of a blocker.",
  ].join("\n");
}
