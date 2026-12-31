/**
 * Scored tournament selection (Layer 2: executors).
 *
 * `worktree-tournament.ts` runs the candidates and the commands. This module holds what a measured score adds:
 * - what a caller may ask for, refused with the field to correct before any candidate starts;
 * - how a score command's stdout becomes one finite number, or a stated reason why it did not;
 * - the paths a candidate must not change: read from a pristine worktree before any candidate starts, and
 *   returned to exactly that state before verification and again before scoring;
 * - which candidates are eligible, which score is best, and what the result says about baseline and target.
 *
 * The judge here is the caller's command, not a model. A model judge is consulted only for an exact tie.
 * A score is only as trustworthy as that command and the paths the caller listed: nothing here knows what the
 * number means, and a file the measurement reads that is not listed can still be changed by a candidate.
 */
import type { Stats } from "node:fs";
import { chmod, lstat, mkdir, readdir, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import type { CandidateRunResult } from "./worktree-tournament.ts";

export type ScoreDirection = "higher" | "lower";

export interface TournamentScoreOptions {
  /** Shell command run in a worktree. Its last non-empty stdout line must be one finite number. */
  readonly command: string;
  /** Which way is better. Required: a score without a direction cannot rank anything, and a default would guess. */
  readonly better: ScoreDirection;
  /** Repository-relative files or directories the measurement depends on. May be empty, but must be stated. */
  readonly protect: readonly string[];
  /** Reported as met or not met. Never a condition for applying a winner that improves on the baseline. */
  readonly target?: number;
}

export interface ScoreMeasurement {
  /** The measured score, or null with `error` saying why there is none. */
  readonly value: number | null;
  readonly error?: string;
}

export interface TournamentScoreReport {
  readonly better: ScoreDirection;
  /** Score of the starting state. Null when it could not be measured; the regression guard was then skipped. */
  readonly baseline: number | null;
  readonly baselineError?: string;
  /** Best eligible candidate score. Null when no candidate is eligible. */
  readonly best: number | null;
  readonly target?: number;
  readonly targetMet?: boolean;
}

export interface ScoreDecision {
  /** Every candidate, each saying whether it may win and, if not, why. */
  readonly candidates: CandidateRunResult[];
  readonly report: TournamentScoreReport;
  /** Eligible candidates sharing the best score: one is the winner, several are an exact tie for the judge. */
  readonly contenders: CandidateRunResult[];
  /** Candidates with a measured score, eligible or not. */
  readonly measured: CandidateRunResult[];
  /** One plain statement of direction, baseline, every candidate's score, the best score and the target. */
  readonly summary: string;
}

type ProtectedEntry =
  | { readonly kind: "file"; readonly data: Buffer; readonly mode: number }
  | { readonly kind: "link"; readonly target: string };

export interface ProtectedSnapshot {
  /** The caller's paths, normalised to repository-relative POSIX form. */
  readonly roots: readonly string[];
  /** Directories at or under a root at the start. */
  readonly dirs: ReadonlySet<string>;
  /** Every file and symbolic link at or under a root at the start. */
  readonly entries: ReadonlyMap<string, ProtectedEntry>;
}

/** What a shell can be given: cmd.exe takes 8,191 characters, and Linux 131,072 bytes for one argument. */
const MAX_COMMAND_CHARS = process.platform === "win32" ? 8_000 : 100_000;
/** The protected files are held in memory while the candidates work. */
const MAX_PROTECTED_ENTRIES = 20_000;
const MAX_PROTECTED_MIB = 256;

function refuse(message: string): never {
  throw new Error(`Tournament refused: ${message}`);
}

/** A command that the shell could not start would only fail after every candidate has worked. */
export function checkCommandLength(name: string, command: string): void {
  const length = process.platform === "win32" ? command.length : Buffer.byteLength(command);
  if (length > MAX_COMMAND_CHARS)
    refuse(
      `${name} is ${length} characters long and may be at most ${MAX_COMMAND_CHARS}. ` +
        `Put it in a script file and run that. Nothing was started.`,
    );
}

function protectedPath(raw: unknown): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  const unified = process.platform === "win32" ? text.replace(/\\/g, "/") : text;
  const parts = unified.split("/").filter((part) => part !== "" && part !== ".");
  if (
    !text ||
    text.includes("\0") ||
    isAbsolute(text) ||
    unified.startsWith("/") ||
    parts.length === 0 ||
    parts.includes("..") ||
    parts[0].toLowerCase() === ".git"
  )
    refuse(
      `score.protect takes files or directories inside the repository, written relative to its root. ` +
        `${JSON.stringify(raw)} is not one.`,
    );
  return parts.join("/");
}

/**
 * Check a score request and normalise its protected paths. Throws before anything has run.
 *
 * Nothing is defaulted. A missing direction would rank candidates on a guess, a non-finite target can never be
 * reported honestly, and an unstated protected list would leave the measurement open without anyone having
 * decided that it should be.
 */
export function checkScoreOptions(input: TournamentScoreOptions): TournamentScoreOptions {
  const score: Partial<Record<keyof TournamentScoreOptions, unknown>> | null | undefined = input;
  if (!score || typeof score !== "object") refuse("score must be an object with command, better and protect.");
  const { command, better, protect, target } = score;
  if (typeof command !== "string" || !command.trim())
    refuse("score.command must be a command that prints the score as its last stdout line.");
  checkCommandLength("score.command", command);
  if (better !== "higher" && better !== "lower")
    refuse('score.better is required with a score command. Set it to "higher" or "lower".');
  if (target !== undefined && (typeof target !== "number" || !Number.isFinite(target)))
    refuse("score.target must be a finite number. Omit it when there is no target.");
  if (!Array.isArray(protect))
    refuse(
      "score.protect is required. List the files or directories the measurement depends on, " +
        "or pass [] when no file in the repository is part of it.",
    );
  return {
    command,
    better,
    protect: [...new Set(protect.map(protectedPath))].sort(),
    ...(target === undefined ? {} : { target }),
  };
}

// One decimal number and nothing else. Hexadecimal, digit separators, units and a second number are refused
// rather than interpreted: choosing which part of a line is the score would be guessing.
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** The last non-empty line of a score command's stdout as one finite number, or why it is not one. */
export function parseScoreOutput(stdout: string): ScoreMeasurement {
  const line = stdout
    .split(/\r\n|[\n\r]/)
    .map((text) => text.trim())
    .filter(Boolean)
    .at(-1);
  if (line === undefined) return { value: null, error: "Score command printed nothing on stdout." };
  const value = DECIMAL.test(line) ? Number(line) : Number.NaN;
  if (Number.isFinite(value)) return { value };
  const shown = JSON.stringify(line.length > 80 ? `${line.slice(0, 80)}…` : line);
  return { value: null, error: `Score command's last stdout line is not one finite number: ${shown}.` };
}

/**
 * Read the protected paths as they are before any candidate has run.
 *
 * The copy is held in memory, where a candidate working in a worktree cannot reach it. A listed path that is
 * not there is refused: a misspelt path would otherwise read as protection while protecting nothing.
 */
export async function captureProtectedPaths(root: string, roots: readonly string[]): Promise<ProtectedSnapshot> {
  const dirs = new Set<string>();
  const entries = new Map<string, ProtectedEntry>();
  let bytes = 0;
  const visit = async (rel: string): Promise<void> => {
    const info = await lstat(join(root, rel));
    if (info.isDirectory()) {
      dirs.add(rel);
      for (const name of (await readdir(join(root, rel))).sort()) await visit(`${rel}/${name}`);
      return;
    }
    if (!info.isFile() && !info.isSymbolicLink())
      refuse(`score.protect: ${JSON.stringify(rel)} is not a file, a directory or a symbolic link.`);
    bytes += info.isFile() ? info.size : 0;
    if (entries.size >= MAX_PROTECTED_ENTRIES || bytes > MAX_PROTECTED_MIB * 1024 * 1024)
      refuse(
        `score.protect covers more than ${MAX_PROTECTED_ENTRIES} files or ${MAX_PROTECTED_MIB} MiB. ` +
          `List only the measurement's own code and data.`,
      );
    if (info.isSymbolicLink()) entries.set(rel, { kind: "link", target: await readlink(join(root, rel)) });
    else entries.set(rel, { kind: "file", data: await readFile(join(root, rel)), mode: info.mode & 0o777 });
  };
  for (const rel of roots) {
    await visit(rel).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      refuse(
        `score.protect: ${JSON.stringify(rel)} is not in the starting state. List files or directories that are ` +
          `committed, or uncommitted and not ignored.`,
      );
    });
  }
  return { roots, dirs, entries };
}

/**
 * Return every protected path in `root` to the captured state and name what had changed.
 *
 * Edited and deleted files are written back, and anything added under a protected directory is removed, so a
 * planted cache or override does not survive either. Nothing is written through a symbolic link: whatever
 * differs is removed first and then created anew, including a directory above a protected path that has been
 * replaced by a link.
 */
export async function restoreProtectedPaths(root: string, snapshot: ProtectedSnapshot): Promise<string[]> {
  const changed = new Set<string>();
  const at = (rel: string) => join(root, rel);
  const stats = (rel: string): Promise<Stats | undefined> =>
    lstat(at(rel)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
      throw error;
    });
  const discard = async (rel: string) => {
    changed.add(rel);
    await rm(at(rel), { recursive: true, force: true });
  };
  const intact = async (rel: string, info: Stats, want: ProtectedEntry): Promise<boolean> => {
    if (want.kind === "link") return info.isSymbolicLink() && (await readlink(at(rel))) === want.target;
    // The size is compared first, so an oversized replacement is never read.
    if (!info.isFile() || info.size !== want.data.length || (info.mode & 0o777) !== want.mode) return false;
    return (await readFile(at(rel))).equals(want.data);
  };
  const sweep = async (rel: string): Promise<void> => {
    const info = await stats(rel);
    if (!info) return;
    if (info.isDirectory() && snapshot.dirs.has(rel)) {
      for (const name of await readdir(at(rel))) await sweep(`${rel}/${name}`);
      return;
    }
    const want = info.isDirectory() ? undefined : snapshot.entries.get(rel);
    if (!want || !(await intact(rel, info, want))) await discard(rel);
  };
  for (const rel of snapshot.roots) {
    const above = rel.split("/").slice(0, -1);
    for (let depth = 1; depth <= above.length; depth++) {
      const parent = above.slice(0, depth).join("/");
      const info = await stats(parent);
      if (info && !info.isDirectory()) await discard(parent);
    }
    await sweep(rel);
  }
  for (const dir of snapshot.dirs) await mkdir(at(dir), { recursive: true });
  for (const [rel, want] of snapshot.entries) {
    if (await stats(rel)) continue; // Still present, so the sweep found it intact.
    changed.add(rel);
    await mkdir(dirname(at(rel)), { recursive: true });
    if (want.kind === "link") await symlink(want.target, at(rel));
    else {
      await writeFile(at(rel), want.data, { flag: "wx", mode: want.mode });
      await chmod(at(rel), want.mode);
    }
  }
  return [...changed].sort();
}

/**
 * Score one verified candidate. The protected paths are restored once more immediately before the command runs,
 * because verification, or a process the candidate left behind, may have written to them since the first pass.
 */
export async function measureCandidate(
  candidate: CandidateRunResult,
  snapshot: ProtectedSnapshot | undefined,
  measure: (worktree: string) => Promise<ScoreMeasurement>,
): Promise<{ candidate: CandidateRunResult; measurement: ScoreMeasurement }> {
  let again: string[];
  try {
    again = snapshot ? await restoreProtectedPaths(candidate.worktree, snapshot) : [];
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      candidate,
      measurement: { value: null, error: `Protected paths could not be restored before scoring: ${reason}` },
    };
  }
  const protectedChanged = [...new Set([...(candidate.protectedChanged ?? []), ...again])].sort();
  return {
    candidate: protectedChanged.length ? { ...candidate, protectedChanged } : candidate,
    measurement: await measure(candidate.worktree),
  };
}

/**
 * Decide eligibility and the best score from measurements already taken.
 *
 * A candidate without a measurement was never scored: it did not finish, changed nothing or failed verification.
 * With a measured baseline, only a strictly better score is eligible. Without one the guard is skipped and said
 * to be skipped; no baseline is assumed.
 */
export function decideByScore(
  score: TournamentScoreOptions,
  baseline: ScoreMeasurement,
  candidates: readonly CandidateRunResult[],
  measurements: ReadonlyMap<number, ScoreMeasurement>,
): ScoreDecision {
  const beats = (a: number, b: number) => (score.better === "higher" ? a > b : a < b);
  const judged = candidates.map((candidate): CandidateRunResult => {
    const measurement = measurements.get(candidate.index);
    const no = (ineligibleReason: string) => ({ ...candidate, eligible: false, ineligibleReason });
    if (!measurement) {
      if (!candidate.ok) return no("The candidate did not finish.");
      return no(candidate.changedFiles.length ? "Verification failed." : "The candidate changed nothing.");
    }
    if (measurement.value === null) return no(measurement.error ?? "The score could not be measured.");
    const scored = { ...candidate, score: measurement.value };
    if (baseline.value !== null && !beats(measurement.value, baseline.value))
      return {
        ...scored,
        eligible: false,
        ineligibleReason: `Score ${measurement.value} does not beat the baseline ${baseline.value}.`,
      };
    return { ...scored, eligible: true };
  });
  const measured = judged.filter((candidate) => candidate.score !== undefined);
  const eligible = judged.filter((candidate) => candidate.eligible);
  const best = eligible.reduce<number | null>(
    (top, candidate) => (top === null || beats(candidate.score!, top) ? candidate.score! : top),
    null,
  );
  const contenders = eligible.filter((candidate) => candidate.score === best);
  const targetMet = best !== null && score.target !== undefined && (best === score.target || beats(best, score.target));
  const scores = judged.map((candidate) => `candidate ${candidate.index + 1} ${candidate.score ?? "not scored"}`);
  const start =
    baseline.value === null
      ? `baseline not measured, so the regression guard was skipped (${baseline.error ?? "no reason given"})`
      : `baseline ${baseline.value}`;
  const tied = contenders.map((candidate) => candidate.index + 1).join(" and ");
  const summary = [
    `Scores, ${score.better} is better: ${[start, ...scores].join("; ")}.`,
    best === null
      ? "No candidate is eligible."
      : `Best eligible score: ${best}${contenders.length > 1 ? `, tied by candidates ${tied}` : ""}.`,
    ...(score.target === undefined ? [] : [`Target ${score.target} ${targetMet ? "met" : "not met"}.`]),
  ].join(" ");
  return {
    candidates: judged,
    report: {
      better: score.better,
      baseline: baseline.value,
      ...(baseline.value === null ? { baselineError: baseline.error ?? "no reason given" } : {}),
      best,
      ...(score.target === undefined ? {} : { target: score.target, targetMet }),
    },
    contenders,
    measured,
    summary,
  };
}

/**
 * Measure the starting state, then each verified candidate in order, and decide.
 *
 * The caller's `measure` runs one score command and stops the tournament itself when a run's cleanup cannot be
 * confirmed. A baseline worktree that could not be created is an unmeasured baseline, never an assumed one.
 */
export async function scoreCandidates(input: {
  readonly score: TournamentScoreOptions;
  readonly baselineWorktree: string | undefined;
  readonly candidates: readonly CandidateRunResult[];
  readonly passing: readonly CandidateRunResult[];
  readonly guarded: ProtectedSnapshot | undefined;
  readonly measure: (worktree: string) => Promise<ScoreMeasurement>;
}): Promise<ScoreDecision> {
  const baseline: ScoreMeasurement = input.baselineWorktree
    ? await input.measure(input.baselineWorktree)
    : { value: null, error: "The baseline worktree could not be created." };
  const candidates = [...input.candidates];
  const measurements = new Map<number, ScoreMeasurement>();
  for (const passing of input.passing) {
    const scored = await measureCandidate(passing, input.guarded, input.measure);
    candidates[passing.index] = scored.candidate;
    measurements.set(passing.index, scored.measurement);
  }
  return decideByScore(input.score, baseline, candidates, measurements);
}
