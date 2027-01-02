/**
 * Isolated parallel git-worktree tournament executor (Layer 2: executors).
 *
 * - Captures `baseSha` before spawning so candidates that run `git commit` are never disqualified.
 * - Copies dirty tracked & untracked parent files into each worktree and snapshots pre-existing
 *   test/verifier files so candidates cannot pass by modifying the verifier.
 * - Supports cross-candidate test cross-pollination when >=2 candidates pass `verifyCommand`.
 * - With `score`, measures the starting state and every verified candidate with the caller's command, one at a
 *   time after all candidates have finished, and lets only a strictly better score win (`tournament-score.ts`).
 * - With `explore`, runs up to six caller-given directions, at most three at a time, applies none and preserves a
 *   complete patch per candidate for a person to choose from (`tournament-explore.ts`).
 * - Removes temporary worktrees after verification; retains any whose cleanup could not be confirmed.
 */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { privateFolder } from "../kernel/private-session.ts";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { runOwnedChild } from "./owned-worker.ts";
import { applyWorktreeChanges, namesIn } from "./tournament-apply.ts";
import { isUnderPiProjectDir, NAMES_AS_THEY_ARE } from "../kernel/project-paths.ts";
import { endOf, startOf } from "../kernel/shortened.ts";
import { checkExploreRequest, mapBounded, MAX_CONCURRENT_CANDIDATES, openExplore } from "./tournament-explore.ts";
import {
  candidateTimedOut,
  preserveCompletedCandidates,
  requiresComparativeEvidence,
  type PreservedCandidatePatch,
} from "./tournament-recovery.ts";
import {
  captureProtectedPaths,
  checkCommandLength,
  checkScoreOptions,
  parseScoreOutput,
  restoreProtectedPaths,
  scoreCandidates,
  type ProtectedSnapshot,
  type ScoreDecision,
  type ScoreMeasurement,
  type TournamentScoreOptions,
  type TournamentScoreReport,
} from "./tournament-score.ts";

const execFileAsync = promisify(execFile);
const MIB = 1024 * 1024;
/** What one git or test command may print. Only a command that does not stop prints more. */
const MAX_PRINTED = 64 * MIB;
/** What is kept of a test run: its end, where the result is. */
const KEPT_OUTPUT = 100_000;
/** Every candidate starts with a copy of the uncommitted files, which this process holds in memory until then. */
const MAX_UNCOMMITTED = 256 * MIB;
const TEST_FILE_RE = /(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|verify[^/]*\.[cm]?[jt]s$/i;

export interface CandidateRunResult {
  readonly index: number;
  readonly approach: string;
  readonly worktree: string;
  readonly ok: boolean;
  readonly summary: string;
  readonly diff: string;
  readonly changedFiles: string[];
  /** New files that are not taken over: a dot-file, a .log, or the name of a person's file that was not copied. */
  readonly leftOut?: readonly string[];
  readonly verifyPassed: boolean;
  readonly verifyExitCode: number | null;
  readonly verifyOutput: string;
  readonly crossTestsPassed?: number;
  readonly error?: string;
  /** Scored tournaments: the measured score. Absent when the candidate was not scored or the measurement failed. */
  readonly score?: number;
  /** Scored tournaments: whether this candidate may win. */
  readonly eligible?: boolean;
  /** Scored tournaments: why this candidate may not win. */
  readonly ineligibleReason?: string;
  /** Protected paths found changed in this worktree. Each was returned to its starting state. */
  readonly protectedChanged?: readonly string[];
  /** Explore runs: the preserved complete patch. `git apply` accepts it in the checkout the run started from. */
  readonly patch?: string;
  /** Explore runs: why this candidate has changes but no complete patch. */
  readonly patchProblem?: string;
}

export interface TournamentOptions {
  /** The repository, or a folder in it. */
  readonly repoRoot: string;
  readonly task: string;
  readonly approaches: readonly string[];
  readonly verifyCommand?: string;
  /** Limit for one verifier run and, when `score` is given, for one score run. Default 45 seconds. */
  readonly verifyTimeoutMs?: number;
  /** Choose the winner by a measured number: the best score that is strictly better than the starting state. */
  readonly score?: TournamentScoreOptions;
  readonly applyWinner?: boolean;
  /** Retry a single timed-out/missing candidate once when its result matters. Default true. */
  readonly retryTimedOut?: boolean;
  /** When false (Daddy Auto OFF), preserve patches and ask before applying instead of mutating workspace. */
  readonly autoApplyAllowed?: boolean;
  /**
   * Run `approaches` as different directions for a person to choose between: two to six of them, no defaults,
   * no judge, no winner, and nothing applied whatever `autoApplyAllowed` says. Every candidate's patch is preserved.
   */
  readonly explore?: boolean;
  /** Explore only: the preserved patch of an earlier explore candidate. The new candidates start from it. */
  readonly moreLike?: string;
  readonly signal?: AbortSignal;
  readonly runCandidate: (input: {
    index: number;
    approach: string;
    worktree: string;
    signal?: AbortSignal;
  }) => Promise<{ ok: boolean; summary: string; error?: string }>;
  readonly judgeWinner?: (
    passing: readonly CandidateRunResult[],
    signal?: AbortSignal,
  ) => Promise<{ winnerIndex: number | null; rationale: string; inconclusive?: boolean }>;
}

export interface TournamentOutcome {
  readonly candidates: readonly CandidateRunResult[];
  readonly winnerIndex: number | null;
  readonly rationale: string;
  readonly applied: boolean;
  readonly retriedCandidates?: readonly number[];
  readonly preservedPatchesDir?: string;
  readonly preservedPatches?: readonly PreservedCandidatePatch[];
  readonly needsDecision?: boolean;
  readonly inconclusive?: boolean;
  readonly comparativeRequired?: boolean;
  /** Present only for an explore run. No winner was chosen and nothing was applied. */
  readonly explore?: true;
  /** Present only for a scored tournament: direction, baseline, best eligible score and target status. */
  readonly score?: TournamentScoreReport;
  /** Untracked files that were too large to copy, so no candidate saw them. */
  readonly notCopied?: readonly string[];
}

async function git(cwd: string, args: string[], timeout = 15_000): Promise<string> {
  const { stdout } = await execFileAsync("git", [...NAMES_AS_THEY_ARE, ...args], {
    cwd,
    timeout,
    maxBuffer: MAX_PRINTED,
  });
  return stdout;
}

function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * The person's uncommitted files, as every candidate starts with them. A changed file is never left out: a candidate
 * would then work on the last commit, and its version would later replace the person's own.
 */
async function snapshotParentWorkspace(repoRoot: string): Promise<{
  dirtyFiles: Map<string, Buffer>;
  protectedFiles: Map<string, Buffer>;
  notCopied: string[];
}> {
  const root = resolve(repoRoot);
  const dirtyFiles = new Map<string, Buffer>();
  const protectedFiles = new Map<string, Buffer>();
  const notCopied: string[] = [];
  let total = 0;
  // `--no-renames`: a renamed file is otherwise named "old -> new", and no file has that name.
  const status = await git(root, ["status", "--porcelain", "-z", "--no-renames", "-uall"]).catch((error: Error) => {
    throw new Error(
      `Tournament refused: git could not list the uncommitted files (${error.message.trim()}). Nothing was started.`,
    );
  });
  for (const line of namesIn(status)) {
    const rel = line.slice(3);
    if (isUnderPiProjectDir(rel) || rel.startsWith(".principal/")) continue;
    const abs = resolve(root, rel);
    if (!abs.startsWith(root)) continue;
    // A deleted or unreadable path is passed over.
    const info = await stat(abs).catch(() => undefined);
    if (!info?.isFile()) continue;
    if (total + info.size > MAX_UNCOMMITTED) {
      // Git names the changed files first, then the untracked ones.
      if (!line.startsWith("??"))
        throw new Error(
          `Tournament refused: the uncommitted changes have more than ${MAX_UNCOMMITTED / MIB} MiB together ` +
            `(${rel}: ${Math.ceil(info.size / MIB)} MiB), and every candidate starts with a copy of them. ` +
            `Commit ${rel} or undo its change, and call again. Nothing was started.`,
        );
      notCopied.push(rel);
      continue;
    }
    total += info.size;
    const buf = await readFile(abs).catch(() => undefined);
    if (!buf) continue;
    dirtyFiles.set(rel, buf);
    if (TEST_FILE_RE.test(rel)) protectedFiles.set(rel, buf);
  }
  return { dirtyFiles, protectedFiles, notCopied };
}

const worktreeRegistryTurns = new Map<string, Promise<unknown>>();

/**
 * `git worktree add`, `remove` and `prune` read and write the repository's `.git/worktrees`. Two of them at
 * once can meet a half-written entry: `git worktree add` then fails with "failed to read
 * .git/worktrees/wt1/commondir" and that candidate is lost. They take turns per repository in this process.
 * Candidates still run concurrently; only these short registry commands queue.
 */
export function inWorktreeRegistry<T>(repoRoot: string, run: () => Promise<T>): Promise<T> {
  const root = resolve(repoRoot);
  const turn = (worktreeRegistryTurns.get(root) ?? Promise.resolve()).then(run, run);
  const settled = turn.catch(() => {});
  worktreeRegistryTurns.set(root, settled);
  void settled.then(() => {
    if (worktreeRegistryTurns.get(root) === settled) worktreeRegistryTurns.delete(root);
  });
  return turn;
}

export async function createDetachedWorktree(
  repoRoot: string,
  index: number | string,
  dirtyFiles?: ReadonlyMap<string, Buffer>,
  ref = "HEAD",
): Promise<string> {
  const root = resolve(repoRoot);
  const base = await mkdtemp(join(privateFolder() ?? tmpdir(), `pi-daddy-wt-${index}-`));
  const worktree = join(base, "wt");
  try {
    await inWorktreeRegistry(root, () => git(root, ["worktree", "add", "--detach", worktree, ref]));
  } catch (error) {
    // A worktree that was never added leaves no registry entry, so only its temporary directory needs removing.
    await rm(base, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  if (dirtyFiles) {
    for (const [rel, buf] of dirtyFiles) {
      const dst = resolve(worktree, rel);
      if (!dst.startsWith(resolve(worktree))) continue;
      await mkdir(dirname(dst), { recursive: true });
      await writeFile(dst, buf);
    }
  }
  return worktree;
}

export async function removeDetachedWorktree(repoRoot: string, worktree: string): Promise<void> {
  const root = resolve(repoRoot);
  await inWorktreeRegistry(root, async () => {
    try {
      await git(root, ["worktree", "remove", "--force", worktree]);
    } catch {
      /* Fall through to forced directory cleanup + prune. */
    }
    await rm(dirname(worktree), { recursive: true, force: true }).catch(() => {});
    await git(root, ["worktree", "prune"]).catch(() => {});
  });
}

/** A new file as text for a reader. One that cannot be shown is named with the reason. */
async function newFileText(worktree: string, rel: string, room: number): Promise<string> {
  const named = (why: string) => `(new file b/${rel}: ${why})`;
  try {
    const { size } = await stat(join(worktree, rel));
    if (size > room) return named(`${size} bytes, too large to be shown here`);
    const text = await readFile(join(worktree, rel), "utf8");
    if (text.includes("\0")) return named(`${size} bytes, not text, so it is not shown here`);
    return `--- /dev/null\n+++ b/${rel}\n${text}`;
  } catch {
    return named("not a readable file");
  }
}

/** Everything a candidate changed: the names of the files, and the changes as text for a reader. */
export async function collectWorktreeChanges(
  worktree: string,
  baseSha = "HEAD",
  preSnapshot?: ReadonlyMap<string, Buffer>,
  notCopied: readonly string[] = [],
): Promise<{ diff: string; changedFiles: string[]; leftOut: string[] }> {
  const files = new Set<string>();
  const leftOut: string[] = [];
  const unchangedFromPre = async (rel: string): Promise<boolean> => {
    const prev = preSnapshot?.get(rel);
    if (!prev) return false;
    try {
      const cur = await readFile(join(worktree, rel));
      return sha256(cur) === sha256(prev);
    } catch {
      return false;
    }
  };
  // `--no-renames`: of a renamed file git otherwise names only the new one, and the old one would stay.
  for (const rel of namesIn(await git(worktree, ["diff", "--name-only", "--no-renames", "-z", baseSha])))
    // The person has a file of this name that no candidate saw. Git may hold no copy of it, so it is never replaced.
    if (notCopied.includes(rel)) leftOut.push(rel);
    else if (!(await unchangedFromPre(rel))) files.add(rel);
  const diff = await git(worktree, ["diff", "--no-color", baseSha]).catch((error: { code?: unknown }) => {
    if (error.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw error;
    return `(The changes in existing files have more than ${MAX_PRINTED / MIB} MiB, too much to be shown here.)`;
  });
  const parts = [diff.trim()];
  let shown = diff.length;
  for (const rel of namesIn(await git(worktree, ["ls-files", "--others", "--exclude-standard", "-z"]))) {
    if (await unchangedFromPre(rel)) continue;
    if (rel.startsWith(".") || rel.endsWith(".log") || notCopied.includes(rel)) {
      leftOut.push(rel);
      continue;
    }
    files.add(rel);
    const text = await newFileText(worktree, rel, MAX_PRINTED - shown);
    shown += text.length;
    parts.push(text);
  }
  return { diff: parts.filter(Boolean).join("\n\n").trim(), changedFiles: [...files].sort(), leftOut };
}

// cmd.exe has no pipefail option. Recognize its top-level pipe operator while leaving
// quoted arguments, caret-escaped characters and logical OR to cmd as before.
function hasCmdPipeline(command: string): boolean {
  let quoted = false;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === "^") i++;
    else if (!quoted && c === "|") {
      if (command[i + 1] !== "|") return true;
      i++;
    }
  }
  return false;
}

// Probe the shell option before executing the verifier: a failed test must never be run
// again as a shell fallback. Pass the original string as an argument to preserve quoting.
const pipedVerifier = (noPipefail: string) => `if (set -o pipefail) 2>/dev/null; then
  exec sh -o pipefail -c "$1"
fi
if command -v bash >/dev/null 2>&1; then
  exec bash --posix -o pipefail -c "$1"
fi
echo '${noPipefail}' >&2
exit 1`;

interface VerifyResult {
  passed: boolean;
  exitCode: number | null;
  output: string;
  cleanupUnconfirmed?: true;
}

/** What the shared runner also reports: stdout apart from stderr, and one stated reason for a failed run. */
interface CommandResult extends VerifyResult {
  stdout: string;
  failure?: string;
}

/** The verifier and the score command run through one runner. Only the wording of their refusals differs. */
interface CommandKind {
  readonly label: string;
  readonly windowsPipeline: string;
  readonly noPipefail: string;
}
const VERIFIER: CommandKind = {
  label: "Verifier",
  windowsPipeline: "The Windows verifier cannot check each pipeline stage. Run the test command directly.",
  noPipefail: "Verification needs a shell with pipefail for this command. Run the test command directly.",
};
const SCORER: CommandKind = {
  label: "Score command",
  windowsPipeline: "The Windows score command cannot check each pipeline stage. Run a script that prints the score.",
  noPipefail: "Scoring needs a shell with pipefail for this command. Run a script that prints the score.",
};

const printedTooMuch = (label: string) =>
  `${label} printed more than ${MAX_PRINTED / MIB} MiB and was stopped. Run a command that prints less.`;

function exitFailure(label: string, code: number | null, stderr: string): string {
  const tail = stderr.replace(/\s+/g, " ").trim().slice(-2000);
  const status = code === null ? "did not exit normally" : `exited with status ${code}`;
  return `${label} ${status}.${tail ? ` stderr ends: ${tail}` : ""}`;
}

async function runOwnedVerifier(
  worktree: string,
  args: string[],
  signal: AbortSignal | undefined,
  timeoutMs: number,
  label: string,
): Promise<CommandResult> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0)
    throw new RangeError(`${label} timeout must be a nonnegative integer`);
  const scratch = await mkdtemp(join(await realpath(privateFolder() ?? tmpdir()), "pi-daddy-verify-"));
  const outputLimit = new AbortController();
  const chunks: Record<"stdout" | "stderr", Uint8Array[]> = { stdout: [], stderr: [] };
  const sizes = { stdout: 0, stderr: 0 };
  const result = await runOwnedChild({
    executionId: randomUUID(),
    ownershipDir: join(scratch, "owner"),
    command: "sh",
    env: process.env,
    args,
    cwd: worktree,
    timeoutMs,
    ...(timeoutMs === 0 ? { disableWallTimeout: true } : {}),
    signal: signal ? AbortSignal.any([signal, outputLimit.signal]) : outputLimit.signal,
    // Preserve execFile's independent stdout/stderr limits and its diagnostic ordering.
    captureStdout: false,
    maxOutputBytes: 0,
    stopOnOutputLimit: false,
    onObservation(stream, bytes) {
      const remaining = MAX_PRINTED - sizes[stream];
      const kept = bytes.subarray(0, remaining);
      if (kept.length) chunks[stream].push(kept);
      sizes[stream] += kept.length;
      if (bytes.length > remaining) outputLimit.abort();
    },
  });
  const problems: string[] = [];
  if (result.timedOut) problems.push(`${label} timed out after ${timeoutMs} ms.`);
  if (outputLimit.signal.aborted) problems.push(printedTooMuch(label));
  else if (result.aborted) problems.push(`${label} was cancelled.`);
  if (result.spawnError) problems.push(result.spawnError);
  if (result.signal) problems.push(`${label} terminated by ${result.signal}.`);
  if (result.cleanup.state === "unknown") {
    problems.push(`${label} cleanup unconfirmed: ${result.cleanup.reason}. Ownership records: ${scratch}`);
  } else {
    await rm(scratch, { recursive: true, force: true });
    if (result.cleanup.state === "settled" && result.cleanup.receipt.reason !== "worker-exit" && !problems.length)
      problems.push(`${label} stopped: ${result.cleanup.receipt.reason}.`);
  }
  const passed = result.cleanup.state === "settled" && result.code === 0 && problems.length === 0;
  const stdout = Buffer.concat(chunks.stdout).toString();
  const stderr = Buffer.concat(chunks.stderr).toString();
  const output = endOf([stdout, stderr, ...problems].filter(Boolean).join("\n").trim(), KEPT_OUTPUT);
  return {
    passed,
    exitCode: problems.length ? null : result.code,
    output,
    stdout,
    // The first problem is the cause; a signal or a stop reason after it is how that cause was enforced.
    ...(passed ? {} : { failure: problems[0] ?? exitFailure(label, result.code, stderr) }),
    ...(result.cleanup.state === "unknown" ? { cleanupUnconfirmed: true as const } : {}),
  };
}

async function runWorktreeCommand(
  kind: CommandKind,
  worktree: string,
  command: string,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<CommandResult> {
  const shell = process.platform === "win32" ? "cmd" : "sh";
  if (shell === "cmd" && hasCmdPipeline(command))
    return { passed: false, exitCode: null, output: kind.windowsPipeline, stdout: "", failure: kind.windowsPipeline };
  const args =
    shell === "cmd"
      ? ["/d", "/s", "/c", `"${command}"`]
      : command.includes("|")
        ? ["-c", pipedVerifier(kind.noPipefail), "verify", command]
        : ["-c", command];
  try {
    if (process.platform === "linux" && process.arch === "x64")
      return await runOwnedVerifier(worktree, args, signal, timeoutMs, kind.label);
    const { stdout, stderr } = await execFileAsync(shell, args, {
      windowsVerbatimArguments: shell === "cmd",
      cwd: worktree,
      timeout: timeoutMs,
      maxBuffer: MAX_PRINTED,
      signal,
    });
    const combined = `${stdout}${stderr ? `\n${stderr}` : ""}`.trim();
    return { passed: true, exitCode: 0, output: endOf(combined, KEPT_OUTPUT), stdout };
  } catch (error) {
    const err = error as {
      code?: number | string;
      stdout?: string;
      stderr?: string;
      message?: string;
      killed?: boolean;
      name?: string;
    };
    const exitCode = typeof err.code === "number" ? err.code : 1;
    const combined = `${err.stdout ?? ""}\n${err.stderr ?? ""}\n${err.message ?? ""}`.trim();
    // execFile reports a limit through the error's shape, not through an exit status.
    const failure =
      err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
        ? printedTooMuch(kind.label)
        : err.code === "ABORT_ERR" || err.name === "AbortError"
          ? `${kind.label} was cancelled.`
          : err.killed
            ? `${kind.label} timed out after ${timeoutMs} ms.`
            : typeof err.code === "number"
              ? exitFailure(kind.label, err.code, err.stderr ?? "")
              : `${kind.label} could not run: ${startOf(err.message ?? String(error), 2000)}`;
    return { passed: false, exitCode, output: endOf(combined, KEPT_OUTPUT), stdout: "", failure };
  }
}

export async function runVerifyCommand(
  worktree: string,
  command: string,
  signal?: AbortSignal,
  timeoutMs = 45_000,
): Promise<VerifyResult> {
  const run = await runWorktreeCommand(VERIFIER, worktree, command, signal, timeoutMs);
  return {
    passed: run.passed,
    exitCode: run.exitCode,
    output: run.output,
    ...(run.cleanupUnconfirmed ? { cleanupUnconfirmed: true as const } : {}),
  };
}

export interface ScoreRun extends ScoreMeasurement {
  /** Shortened combined output, kept for the retained-worktree message when cleanup is unconfirmed. */
  readonly output: string;
  readonly cleanupUnconfirmed?: true;
}

/**
 * Run a score command exactly as a verifier is run: same shell rules, owned descendants and settlement on Linux
 * x64, same output and time limits. Only a run that passes as a verifier would is read for a number.
 */
export async function runScoreCommand(
  worktree: string,
  command: string,
  signal?: AbortSignal,
  timeoutMs = 45_000,
): Promise<ScoreRun> {
  const run = await runWorktreeCommand(SCORER, worktree, command, signal, timeoutMs);
  const measured = run.passed
    ? parseScoreOutput(run.stdout)
    : { value: null, error: run.failure ?? "Score command failed." };
  return {
    ...measured,
    output: run.output,
    ...(run.cleanupUnconfirmed ? { cleanupUnconfirmed: true as const } : {}),
  };
}

async function crossPollinateTests(
  passing: CandidateRunResult[],
  verify: (worktree: string) => Promise<VerifyResult>,
): Promise<CandidateRunResult[]> {
  if (passing.length < 2) return passing;
  const scores = new Map<number, number>(passing.map((c) => [c.index, 0]));
  for (const donor of passing) {
    const donorTests = donor.changedFiles.filter((f) => TEST_FILE_RE.test(f));
    if (donorTests.length === 0) continue;
    for (const target of passing) {
      if (target.index === donor.index) continue;
      const backups = new Map<string, Buffer | null>();
      try {
        for (const rel of donorTests) {
          const dst = resolve(target.worktree, rel);
          try {
            backups.set(rel, await readFile(dst));
          } catch {
            backups.set(rel, null);
          }
          await mkdir(dirname(dst), { recursive: true });
          await cp(resolve(donor.worktree, rel), dst, { force: true });
        }
        const check = await verify(target.worktree);
        if (check.cleanupUnconfirmed) return passing;
        if (check.passed) scores.set(target.index, (scores.get(target.index) ?? 0) + 1);
      } catch {
        /* Best-effort cross-pollination. */
      } finally {
        for (const [rel, orig] of backups) {
          const dst = resolve(target.worktree, rel);
          if (orig === null) await rm(dst, { force: true }).catch(() => {});
          else await writeFile(dst, orig).catch(() => {});
        }
      }
    }
  }
  return passing.map((c) => ({ ...c, crossTestsPassed: scores.get(c.index) ?? 0 }));
}

/** Read the starting state from a pristine worktree that is gone again before any candidate exists. */
async function inStartingState<T>(
  repoRoot: string,
  dirtyFiles: ReadonlyMap<string, Buffer>,
  baseSha: string,
  read: (pristine: string) => Promise<T>,
): Promise<T> {
  const pristine = await createDetachedWorktree(repoRoot, "start", dirtyFiles, baseSha);
  try {
    return await read(pristine);
  } finally {
    await removeDetachedWorktree(repoRoot, pristine);
  }
}

export async function runWorktreeTournament(options: TournamentOptions): Promise<TournamentOutcome> {
  // An explore request that asks for an applied winner, or for no stated directions or too many, is refused here.
  const approaches = checkExploreRequest(options) ?? options.approaches.slice(0, 3);
  if (approaches.length === 0) {
    throw new Error("Tournament requires at least one candidate approach");
  }
  // A malformed score request is refused here, before a worktree exists or a candidate has spent anything.
  const score = options.score ? checkScoreOptions(options.score) : undefined;
  if (options.verifyCommand) checkCommandLength("verifyCommand", options.verifyCommand);
  // Git names files from the top of the repository, also when Pi runs in a folder below it.
  const repoRoot = (await git(options.repoRoot, ["rev-parse", "--show-toplevel"])).replace(/\r?\n$/, "");
  const baseSha = (await git(repoRoot, ["rev-parse", "HEAD"])).trim();
  const { dirtyFiles, protectedFiles, notCopied } = await snapshotParentWorkspace(repoRoot);
  const guarded = score?.protect.length
    ? await inStartingState(repoRoot, dirtyFiles, baseSha, (pristine) => captureProtectedPaths(pristine, score.protect))
    : undefined;
  // A `moreLike` patch is resolved and tried against the starting state here, before any candidate exists.
  const exploring = options.explore
    ? await inStartingState(repoRoot, dirtyFiles, baseSha, (pristine) => openExplore(pristine, options.moreLike))
    : undefined;
  const created: Array<string | undefined> = new Array(approaches.length).fill(undefined);
  const unsettled = new Map<string, string>();
  const verifyWorktree = async (worktree: string, command: string, defaultTimeoutMs: number) => {
    const result = await runVerifyCommand(
      worktree,
      command,
      options.signal,
      options.verifyTimeoutMs ?? defaultTimeoutMs,
    );
    if (result.cleanupUnconfirmed) unsettled.set(worktree, endOf(result.output, 4000));
    return result;
  };
  const requireSettlement = () => {
    if (unsettled.size)
      throw new Error(
        [...unsettled].map(([worktree, reason]) => `Retained worktree ${worktree}: ${reason}`).join("\n"),
      );
  };
  const executeOne = async (approach: string, index: number): Promise<CandidateRunResult> => {
    let worktree = "";
    try {
      if (created[index]) await removeDetachedWorktree(repoRoot, created[index]!);
      worktree = await createDetachedWorktree(repoRoot, index, dirtyFiles, baseSha);
      created[index] = worktree;
      await exploring?.seed(worktree);
      const run = await options.runCandidate({ index, approach, worktree, signal: options.signal });
      // Restore pre-existing verifier/test files so candidates cannot game verifyCommand.
      for (const [rel, orig] of protectedFiles) {
        const dst = resolve(worktree, rel);
        await mkdir(dirname(dst), { recursive: true });
        await writeFile(dst, orig);
      }
      // Paths the caller protected go back to the starting state before the diff is taken or anything is verified,
      // so an edit to the measurement is neither verified against, scored with, nor applied.
      const protectedChanged = guarded ? await restoreProtectedPaths(worktree, guarded) : [];
      const { diff, changedFiles, leftOut } = await collectWorktreeChanges(worktree, baseSha, dirtyFiles, notCopied);
      // Taken at the same moment as the diff: what verification writes afterwards is in neither.
      const patchProblem = await exploring?.capture(index, worktree, changedFiles);
      const verify = options.verifyCommand
        ? await verifyWorktree(worktree, options.verifyCommand, 45_000)
        : { passed: run.ok && changedFiles.length > 0, exitCode: run.ok ? 0 : 1, output: "" };
      return {
        index,
        approach,
        worktree,
        ok: run.ok,
        summary: run.summary,
        diff,
        changedFiles,
        verifyPassed: verify.passed,
        verifyExitCode: verify.exitCode,
        verifyOutput: verify.output,
        ...(run.error ? { error: run.error } : {}),
        ...(protectedChanged.length ? { protectedChanged } : {}),
        ...(leftOut.length ? { leftOut } : {}),
        ...(patchProblem ? { patchProblem } : {}),
      };
    } catch (error) {
      return {
        index,
        approach,
        worktree,
        ok: false,
        summary: "",
        diff: "",
        changedFiles: [],
        verifyPassed: false,
        verifyExitCode: null,
        verifyOutput: "",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };
  try {
    // Two or three candidates all start at once, as before. An explore run with more waits for a free place.
    const settled = await mapBounded(approaches, MAX_CONCURRENT_CANDIDATES, executeOne);
    requireSettlement();
    const comparativeRequired = requiresComparativeEvidence(options.task);
    const anyTimedOut = settled.some((c) => candidateTimedOut(c));
    // An explore run preserves once, at the end, when every candidate has its verification and score.
    let preserved = anyTimedOut && !exploring ? await preserveCompletedCandidates(settled) : undefined;
    const retriedCandidates: number[] = [];

    // Retry ONLY timed-out/missing candidates once when their result matters (comparative task or no passing winner yet).
    const initialPassing = settled.filter((c) => c.ok && c.verifyPassed && c.changedFiles.length > 0);
    const retryMatters = comparativeRequired ? initialPassing.length < 2 : initialPassing.length === 0;
    if (options.retryTimedOut !== false && anyTimedOut && retryMatters && !options.signal?.aborted) {
      for (const c of settled) {
        if (!candidateTimedOut(c) || options.signal?.aborted) continue;
        retriedCandidates.push(c.index + 1);
        settled[c.index] = await executeOne(approaches[c.index], c.index);
        requireSettlement();
      }
    }

    let passing = settled.filter((c) => c.ok && c.verifyPassed && c.changedFiles.length > 0);
    // Candidates that carry comparative evidence: the verified ones, or with a score the measured ones.
    let evidence = passing;
    let decision: ScoreDecision | undefined;
    if (score) {
      // Every candidate has finished by now and the runs below are sequential, so a timing score is not taken
      // while another candidate or another measurement competes for the machine.
      const measure = async (worktree: string): Promise<ScoreMeasurement> => {
        const run = await runScoreCommand(worktree, score.command, options.signal, options.verifyTimeoutMs ?? 45_000);
        if (run.cleanupUnconfirmed) unsettled.set(worktree, endOf(run.output, 4000));
        requireSettlement();
        return run.value === null ? { value: null, error: run.error } : { value: run.value };
      };
      // The baseline is a fresh worktree of the same commit and uncommitted files the candidates started from.
      const baselineWorktree = await createDetachedWorktree(repoRoot, "baseline", dirtyFiles, baseSha).catch(
        () => undefined,
      );
      if (baselineWorktree) created.push(baselineWorktree);
      decision = await scoreCandidates({ score, baselineWorktree, candidates: settled, passing, guarded, measure });
      settled.splice(0, settled.length, ...decision.candidates);
      // Only an exact tie for the best eligible score is left for the judge.
      passing = decision.contenders;
      evidence = decision.measured;
    }
    if (exploring) {
      // The person chooses. No cross-tests, no judge and no winner, and nothing reaches the checkout.
      const shown = await exploring.finish(settled);
      return {
        candidates: shown.candidates,
        winnerIndex: null,
        rationale: decision ? `${shown.rationale} ${decision.summary}` : shown.rationale,
        applied: false,
        needsDecision: true,
        explore: true,
        ...(retriedCandidates.length ? { retriedCandidates } : {}),
        ...(shown.preserved
          ? { preservedPatchesDir: shown.preserved.dir, preservedPatches: shown.preserved.patches }
          : {}),
        ...(decision ? { score: decision.report } : {}),
        ...(notCopied.length ? { notCopied } : {}),
      };
    }
    const command = options.verifyCommand;
    if (passing.length > 1 && command) {
      passing = await crossPollinateTests(passing, (worktree) => verifyWorktree(worktree, command, 30_000));
      requireSettlement();
    }

    let winnerIndex: number | null = null;
    let rationale = score
      ? "No candidate is eligible to win on score."
      : "No candidate passed objective verification with code changes.";
    let inconclusive = false;
    let needsDecision = false;
    if (comparativeRequired && evidence.length < 2) {
      inconclusive = true;
      needsDecision = true;
      rationale = score
        ? "Comparative evidence required: fewer than two candidates produced a score."
        : evidence.length === 1
          ? `Comparative evidence required: only Candidate ${evidence[0].index + 1} completed; cannot judge comparative claim without a second passing candidate.`
          : "Comparative evidence required: fewer than two candidates passed verification.";
    } else if (passing.length === 1) {
      winnerIndex = passing[0].index;
      rationale = score
        ? `Candidate ${winnerIndex + 1} (${passing[0].approach}) has the best eligible score.`
        : `Candidate ${winnerIndex + 1} (${passing[0].approach}) qualified as the surviving passing candidate meeting acceptance criteria.`;
    } else if (passing.length > 1) {
      if (options.judgeWinner) {
        const picked = await options.judgeWinner(passing, options.signal);
        if (picked.inconclusive || picked.winnerIndex === null) {
          inconclusive = true;
          needsDecision = true;
          rationale =
            picked.rationale || "Tradeoffs between passing candidates are inconclusive; operator decision needed.";
        } else {
          const valid = passing.find((c) => c.index === picked.winnerIndex);
          winnerIndex = valid ? valid.index : passing[0].index;
          rationale = picked.rationale;
        }
      } else {
        const sorted = [...passing].sort(
          (a, b) => (b.crossTestsPassed ?? 0) - (a.crossTestsPassed ?? 0) || a.diff.length - b.diff.length,
        );
        winnerIndex = sorted[0].index;
        rationale = `Selected Candidate ${winnerIndex + 1} (cross-tests & smallest passing diff).`;
      }
    }

    if (decision) rationale = `${rationale} ${decision.summary}`;

    let applied = false;
    const autoAllowed = options.autoApplyAllowed !== false;
    // Those kept before a candidate ran again do not have what it made then.
    const keepPatches = async () => {
      if (!preserved || retriedCandidates.length) preserved = (await preserveCompletedCandidates(settled)) ?? preserved;
    };
    if (winnerIndex !== null && options.applyWinner !== false && !inconclusive) {
      const stopped = options.signal?.aborted;
      if (autoAllowed && !stopped) {
        const winner = settled[winnerIndex];
        try {
          const start = { commit: baseSha, uncommitted: dirtyFiles };
          applied = await applyWorktreeChanges(repoRoot, winner.worktree, winner.changedFiles, start);
        } catch (error) {
          // The worktree is removed, so the patch is what stays of the winner, unless that disk is full too.
          needsDecision = true;
          await keepPatches().catch(() => {});
          const patch = preserved?.patches.find((kept) => kept.candidateIndex === winnerIndex)?.patchPath;
          rationale += ` ${(error as Error).message}${patch ? ` Its patch is kept: ${patch}` : ""}`;
        }
      } else {
        needsDecision = true;
        await keepPatches();
        rationale += stopped
          ? " The tournament was stopped, so nothing was applied. The patches are preserved."
          : " Auto is off: preserved winning patch; ask the operator before applying.";
      }
    } else if (inconclusive) await keepPatches();
    return {
      candidates: settled,
      winnerIndex,
      rationale,
      applied,
      ...(retriedCandidates.length ? { retriedCandidates } : {}),
      ...(preserved ? { preservedPatchesDir: preserved.dir, preservedPatches: preserved.patches } : {}),
      ...(needsDecision ? { needsDecision: true } : {}),
      ...(inconclusive ? { inconclusive: true } : {}),
      ...(comparativeRequired ? { comparativeRequired: true } : {}),
      ...(decision ? { score: decision.report } : {}),
      ...(notCopied.length ? { notCopied } : {}),
    };
  } finally {
    await Promise.all(
      created
        .filter((wt): wt is string => wt !== undefined && !unsettled.has(wt))
        .map((wt) => removeDetachedWorktree(repoRoot, wt)),
    );
    await exploring?.close();
  }
}
