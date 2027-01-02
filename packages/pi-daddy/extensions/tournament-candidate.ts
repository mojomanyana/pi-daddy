/**
 * One `delegate_tournament` candidate: a plain `pi` process in its own worktree, with no session, extensions or skills.
 *
 * Moved here from `tournament.ts` on 2026-12-01, when candidates started being metered (decision 2026-12-01). A
 * candidate is not a governed child, so the ledger never saw it; it runs in Pi's JSON mode so its own assistant
 * messages, and their usage, can be read from its output. The summary is its last answer, as plain print mode printed
 * it. A `pi` that prints plain text (an older one, or a test's stand-in) still works: its output is the summary and
 * its usage is recorded as not reported.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { addUsage } from "../src/executors/child-usage.ts";
import { longTextsInFiles } from "../src/executors/long-texts.ts";
import { runningPi } from "../src/executors/portable-child.ts";
import { startOf } from "../src/kernel/shortened.ts";
import { modelLabel, recordedUsage, type CallOutcome, type RecordedUsage } from "./model-usage.ts";

function resolvePiCommand(): { cmd: string; prefix: string[]; shell?: boolean } {
  const own = runningPi();
  if (own) return { cmd: process.execPath, prefix: [own] };
  if (process.platform !== "win32") return { cmd: "pi", prefix: [] };
  const pathVar = process.env.PATH ?? process.env.Path ?? "";
  for (const dir of pathVar.split(delimiter)) {
    if (!dir) continue;
    const shim = join(dir, "pi.cmd");
    if (!existsSync(shim)) continue;
    try {
      const text = readFileSync(shim, "utf8");
      const m = /"%[^"]*dp0%\\([^"]+\.(?:m|c)?js)"/i.exec(text);
      if (m?.[1]) {
        const cli = resolve(dirname(shim), m[1].replace(/\\/g, "/"));
        if (existsSync(cli)) return { cmd: process.execPath, prefix: [cli] };
      }
    } catch {
      /* fallback */
    }
    return { cmd: shim, prefix: [], shell: true };
  }
  return { cmd: "pi", prefix: [] };
}

/** How the lines of Pi's `--mode json` begin that count here. The others repeat the whole run, again and again. */
const ANSWER = '{"type":"message_end"';

/** Reads Pi's `--mode json` output a line at a time: the last answer, its stop reason, and the summed usage. */
export function candidateOutputReader() {
  /** The line that has not ended yet, in the pieces in which it comes: joined only once, for it can be very long. */
  let pieces = [""];
  let plain = "";
  let lastText = "";
  let lastStop: string | undefined;
  let lastError: string | undefined;
  let answers = 0;
  let missing = 0;
  let usage: RecordedUsage | undefined;
  let model: string | undefined;
  const keep = (piece: string) => {
    const start = pieces[0]!;
    if (start.length < ANSWER.length) pieces[0] = start + piece;
    // A long line that does not count is let go while it comes.
    else if (start.startsWith(ANSWER) || !start.startsWith("{")) pieces.push(piece);
  };
  const reader = {
    /** A piece of the output as it comes: a line may end in it, or go on in the next one. */
    take(piece: string) {
      const [rest, ...lines] = piece.split("\n");
      keep(rest!);
      for (const line of lines) {
        reader.end();
        keep(line);
      }
    },
    /** The line, or the whole output, has ended. */
    end() {
      reader.line(pieces.join(""));
      pieces = [""];
    },
    line(line: string) {
      if (!line.startsWith(ANSWER)) {
        // Streaming updates repeat the whole message; only plain-text output is kept.
        if (!line.startsWith("{") && plain.length < 4 * 1024 * 1024) plain += line + "\n";
        return;
      }
      let event: { message?: Record<string, unknown> };
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      const message = event.message;
      if (message?.role !== "assistant") return;
      answers++;
      model = modelLabel(message) ?? model;
      const reported = recordedUsage(message.usage);
      if (reported) usage = addUsage(usage, reported);
      else missing++;
      lastStop = typeof message.stopReason === "string" ? message.stopReason : undefined;
      lastError = typeof message.errorMessage === "string" ? message.errorMessage : undefined;
      const text = (Array.isArray(message.content) ? message.content : [])
        .filter((part: { type?: unknown; text?: unknown }) => part?.type === "text" && typeof part.text === "string")
        .map((part: { text: string }) => part.text)
        .join("\n")
        .trim();
      if (text) lastText = text;
    },
    get answers() {
      return answers;
    },
    get lastStop() {
      return lastStop;
    },
    get lastError() {
      return lastError;
    },
    /** The final answer, or the plain output of a `pi` that did not speak JSON. */
    summary() {
      return (answers > 0 ? lastText : plain).trim();
    },
    /** What the process reported; `stopped` when it did not run to its own end. */
    outcome(stopped: boolean): CallOutcome {
      return {
        ...(model ? { model } : {}),
        ...(usage ? { usage } : {}),
        ...(stopped
          ? { unavailable: "stopped" as const }
          : answers === 0 || missing > 0
            ? { unavailable: "not-reported" as const }
            : {}),
      };
    },
  };
  return reader;
}

export async function runPiCandidate(input: {
  task: string;
  approach: string;
  worktree: string;
  model?: string;
  thinking: string;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Explore runs: the approach is the direction to build, not an emphasis within one shared design. */
  explore?: boolean;
  /** An extension that stops risky commands (`principalLite`). */
  guard?: string;
  /** Called once the process has started: it returns the function that records the candidate's usage. */
  meter?: () => (outcome: CallOutcome) => void;
}): Promise<{ ok: boolean; summary: string; error?: string }> {
  const prompt = [
    input.task,
    "",
    input.explore
      ? `Direction for this candidate: ${input.approach}\nBuild this direction only. Other candidates build the others.`
      : `Design emphasis for this candidate: ${input.approach}`,
    "Implement the changes directly in this workspace, run tests to verify, and summarize concisely.",
  ].join("\n");
  const args = [
    "-p",
    "--mode",
    "json",
    "--no-session",
    "--no-extensions",
    ...(input.guard ? ["-e", input.guard] : []),
    "--no-skills",
    "--no-mcp",
    "--tools",
    "read,bash,edit,write",
    "--thinking",
    input.thinking,
  ];
  if (input.model) args.push("--model", input.model);
  args.push(prompt);
  const resolved = resolvePiCommand();
  const texts = await longTextsInFiles(args);
  // Stopped while the worktrees were made: the listener below would never hear of it.
  if (input.signal?.aborted) {
    await texts.remove();
    return { ok: false, summary: "", error: "candidate aborted" };
  }
  return new Promise((resolveDone) => {
    const child = spawn(resolved.cmd, [...resolved.prefix, ...texts.args], {
      cwd: input.worktree,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PI_DADDY_ACTIVITY_TIMELINE: "off", ...texts.env },
      ...(resolved.shell ? { shell: true } : {}),
    });
    const output = candidateOutputReader();
    let stderr = "";
    let settled = false;
    let stopped = false;
    let record: ((outcome: CallOutcome) => void) | undefined;
    // Only a process that started can have called a model.
    child.once("spawn", () => (record = input.meter?.()));
    const finish = (res: { ok: boolean; summary: string; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
      output.end();
      record?.(output.outcome(stopped));
      void texts.remove().then(() => resolveDone(res));
    };
    const stop = (error: string) => {
      stopped = true;
      try {
        child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
      finish({ ok: false, summary: "", error });
    };
    const onAbort = () => stop("candidate aborted");
    const timer = setTimeout(
      () => stop(`candidate timed out after ${Math.round(input.timeoutMs / 1000)}s`),
      input.timeoutMs,
    );
    input.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.setEncoding("utf8").on("data", output.take);
    child.stderr?.setEncoding("utf8").on("data", (text: string) => {
      if (stderr.length < 1024 * 1024) stderr += text;
    });
    child.once("error", (err) => finish({ ok: false, summary: "", error: err.message }));
    child.once("close", (code) => {
      output.end();
      // Pi's JSON mode exits 0 when the last model request failed; that candidate built nothing it could vouch for.
      const failed = output.lastStop === "error" || output.lastStop === "aborted";
      if (code === 0 && !failed) finish({ ok: true, summary: output.summary() });
      else
        finish({
          ok: false,
          summary: "",
          error: startOf((stderr || output.lastError || output.summary() || `exit ${code}`).trim(), 8000),
        });
    });
  });
}
