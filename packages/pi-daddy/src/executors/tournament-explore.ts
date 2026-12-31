/**
 * Explore runs for the worktree tournament (Layer 2: executors).
 *
 * A normal tournament picks one candidate and applies it. An explore run builds several different directions for
 * the same request, applies none and leaves the choice to a person. `worktree-tournament.ts` still runs the
 * candidates, the verifier and the score command. This module holds what explore adds:
 * - what a caller may ask for, refused with the field to correct before any candidate starts;
 * - the bound on how many candidates run at once, which is the most a normal tournament starts;
 * - a complete patch per candidate that `git apply` accepts in the checkout the candidates started from. The
 *   text a tournament keeps for a reader shows new files without git's marks, so it cannot be applied;
 * - starting new candidates from one preserved candidate ("more like this one"), refused when the reference is
 *   not an explore patch or no longer applies.
 *
 * The patches are built with a private index and a private object store, so the repository gains no objects
 * and no candidate's own index is touched. Nothing here writes to the checkout.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { privateFolder } from "../kernel/private-session.ts";
import { startOf } from "../kernel/shortened.ts";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { preserveCompletedCandidates, type PreservedCandidatePatch } from "./tournament-recovery.ts";
import type { CandidateRunResult } from "./worktree-tournament.ts";

const execFileAsync = promisify(execFile);

/** The most candidate processes a normal tournament starts at once. An explore run never starts more. */
export const MAX_CONCURRENT_CANDIDATES = 3;
/**
 * Two rounds at that concurrency. It leaves room for "five more of this one", and the candidates of one explore
 * run take at most twice the time and model spend of a full normal tournament.
 */
export const MAX_EXPLORE_CANDIDATES = 6;
/** A larger patch is not kept: the patches of all candidates are held in memory until the run ends. */
const MAX_PATCH_BYTES = 64 * 1024 * 1024;
const PATCH_NAME = /^candidate-(\d+)\.patch$/;

function refuse(message: string): never {
  throw new Error(`Tournament refused: ${message}`);
}

/** Git's own words for a failed command, shortened: they reach the model in a refusal or a tool result. */
function gitReason(error: unknown): string {
  const failure = error as { stderr?: string | Buffer; message?: string };
  const text = String(failure.stderr ?? "").trim() || failure.message || String(error);
  return startOf(text.replace(/\s+/g, " "), 2000);
}

/**
 * Check an explore request and return its approaches, or undefined when the call is a normal tournament.
 *
 * The approaches are the directions a person will choose between, so none is defaulted and none is dropped: cutting
 * a longer list would hide a direction the caller asked for. (There are no built-in approaches since 2026-11-30.)
 */
export function checkExploreRequest(request: {
  readonly explore?: boolean;
  readonly moreLike?: string;
  readonly applyWinner?: boolean;
  readonly approaches: readonly string[];
}): string[] | undefined {
  if (!request.explore) {
    if (request.moreLike !== undefined)
      refuse("moreLike is used only with explore: true. Add explore: true, or remove moreLike.");
    return undefined;
  }
  if (request.applyWinner)
    refuse(
      "explore applies nothing, so applyWinner cannot be true with it. " +
        "Remove applyWinner to compare directions, or remove explore to have a winner applied.",
    );
  const given: readonly unknown[] = Array.isArray(request.approaches) ? request.approaches : [];
  const approaches = given.map((approach) => (typeof approach === "string" ? approach.trim() : ""));
  if (approaches.length < 2 || approaches.length > MAX_EXPLORE_CANDIDATES || approaches.includes(""))
    refuse(
      `explore needs approaches: 2 to ${MAX_EXPLORE_CANDIDATES} directions for the same request, each written ` +
        `out. ${approaches.length} were given. Write each as a different method, not a code style.`,
    );
  const seen = new Map<string, number>();
  approaches.forEach((approach, index) => {
    const key = approach.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(key))
      refuse(
        `explore approaches ${seen.get(key)! + 1} and ${index + 1} are the same. Give each a different direction.`,
      );
    seen.set(key, index);
  });
  return approaches;
}

/** Run `run` over `items` with at most `limit` running at once. Results keep the order of `items`. */
export async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Read the patch a `moreLike` reference names. Only a complete patch that an explore run preserved is accepted.
 * The file an ordinary tournament preserves under the same name is the text for a reader, and `git apply` can
 * accept one of those in part.
 */
async function readSeed(reference: unknown): Promise<Buffer> {
  const path = typeof reference === "string" && reference.trim() ? resolve(reference.trim()) : "";
  const named = PATCH_NAME.exec(basename(path));
  const info = named ? await stat(path).catch(() => undefined) : undefined;
  if (!named || !info?.isFile() || info.size > MAX_PATCH_BYTES)
    refuse(
      `moreLike ${JSON.stringify(reference)} does not name a preserved candidate patch. ` +
        `Pass the patch value of a candidate from an earlier explore result.`,
    );
  const evidence: { exactPatch?: unknown } | undefined = await readFile(
    join(dirname(path), `candidate-${named[1]}-verify.json`),
    "utf8",
  )
    .then((text) => JSON.parse(text))
    .catch(() => undefined);
  if (evidence?.exactPatch !== true)
    refuse(
      `moreLike ${JSON.stringify(reference)} is not a complete patch from an explore run, so it cannot be a ` +
        `starting point. Pass the patch value of a candidate from an explore result.`,
    );
  return readFile(path);
}

export interface ExploreResult {
  /** Every candidate. One with a complete preserved patch carries its path as `patch`. */
  readonly candidates: CandidateRunResult[];
  readonly preserved: { dir: string; patches: PreservedCandidatePatch[] } | undefined;
  /** Says that nothing was applied, how to apply a chosen candidate and how to ask for more like one. */
  readonly rationale: string;
}

export interface ExploreRun {
  /** Put the `moreLike` patch, when there is one, into a new candidate worktree before its candidate starts. */
  seed(worktree: string): Promise<void>;
  /** Build this candidate's complete patch against the starting state. Returns the reason when it cannot. */
  capture(index: number, worktree: string, changedFiles: readonly string[]): Promise<string | undefined>;
  /** Preserve every finished candidate through the tournament's preservation path and say what comes next. */
  finish(candidates: readonly CandidateRunResult[]): Promise<ExploreResult>;
  /** Remove the private index and object store. */
  close(): Promise<void>;
}

/**
 * Prepare an explore run in `pristine`, a worktree holding exactly the state the candidates start from.
 *
 * The starting state becomes a tree in a private object store, so each candidate's patch is the difference
 * between two trees and is not affected by what the candidate did to its own index or HEAD. A `moreLike`
 * reference is resolved and checked against that same state here, which is before any candidate exists.
 */
export async function openExplore(pristine: string, moreLike?: string): Promise<ExploreRun> {
  const seedPatch = moreLike === undefined ? undefined : await readSeed(moreLike);
  const scratch = await mkdtemp(join(privateFolder() ?? tmpdir(), "pi-daddy-explore-"));
  const seedPath = join(scratch, "seed.patch");
  const patches = new Map<number, Buffer>();
  let env = (_index: string): NodeJS.ProcessEnv => process.env;
  const git = async (cwd: string, args: string[], index = "start"): Promise<Buffer> => {
    const options = { cwd, env: env(index), timeout: 60_000, maxBuffer: MAX_PATCH_BYTES, encoding: "buffer" as const };
    return (await execFileAsync("git", args, options)).stdout;
  };
  try {
    const objects = resolve(pristine, (await git(pristine, ["rev-parse", "--git-path", "objects"])).toString().trim());
    await mkdir(join(scratch, "objects"));
    // Objects written while building patches go to the scratch store. The repository's own store is read only.
    env = (index) => ({
      ...process.env,
      GIT_INDEX_FILE: join(scratch, index),
      GIT_OBJECT_DIRECTORY: join(scratch, "objects"),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: [objects, process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES]
        .filter(Boolean)
        .join(delimiter),
    });
    await git(pristine, ["read-tree", "HEAD"]);
    await git(pristine, ["add", "--all"]);
    const startTree = (await git(pristine, ["write-tree"])).toString().trim();
    if (seedPatch) {
      // The copy is what every candidate receives, so a later change to the preserved file cannot reach them.
      await writeFile(seedPath, seedPatch, { mode: 0o600 });
      await git(pristine, ["apply", "--check", "--whitespace=nowarn", seedPath]).catch((error) =>
        refuse(
          `moreLike: that candidate's patch does not apply to the current checkout (${gitReason(error)}). ` +
            `Run explore without moreLike, or return the checkout to the state that candidate started from.`,
        ),
      );
    }
    return {
      async seed(worktree) {
        if (seedPatch) await git(worktree, ["apply", "--whitespace=nowarn", seedPath]);
      },
      async capture(index, worktree, changedFiles) {
        patches.delete(index);
        if (changedFiles.length === 0) return undefined;
        try {
          const own = `index-${index}`;
          // A fresh index of the starting tree holds no file times, so every changed file is read. A copy of
          // the starting index does hold them, and took an edit for unchanged when it kept the file's size and
          // was made within the same second on a reused inode: seen once in this module's tests.
          await rm(join(scratch, own), { force: true });
          await git(worktree, ["read-tree", startTree], own);
          // Only the files the tournament reports as changed are staged, so the patch and the report agree and
          // nothing else a candidate left in its worktree is read.
          // They are named in a file, because hundreds of them do not fit on a command line.
          const names = join(scratch, `files-${index}`);
          await writeFile(names, changedFiles.join("\0"), { mode: 0o600 });
          const named = [`--pathspec-from-file=${names}`, "--pathspec-file-nul"];
          await git(worktree, ["--literal-pathspecs", "add", "--force", "--all", ...named], own);
          const tree = (await git(worktree, ["write-tree"], own)).toString().trim();
          const format = ["--binary", "--full-index", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames"];
          const patch = await git(worktree, ["diff-tree", "-p", ...format, startTree, tree], own);
          if (patch.length === 0) return "The changed files do not differ from the starting state.";
          patches.set(index, patch);
          return undefined;
        } catch (error) {
          return (error as { code?: unknown }).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
            ? `The patch is larger than ${MAX_PATCH_BYTES / (1024 * 1024)} MiB, so no complete patch was preserved.`
            : `No complete patch could be built: ${gitReason(error)}`;
        }
      },
      async finish(candidates) {
        const preserved = await preserveCompletedCandidates(candidates, patches);
        const kept = new Map(preserved?.patches.filter((p) => p.exact).map((p) => [p.candidateIndex, p.patchPath]));
        const rationale =
          `Explore: no winner was chosen and nothing was applied. ${kept.size} of ${candidates.length} ` +
          `candidates have a preserved patch. Show the person each candidate's approach, summary, changed files ` +
          `and results. When they have chosen one, apply it from the repository root with: git apply <its patch>. ` +
          `For more variations of one, call again with explore: true and moreLike set to its patch.`;
        return {
          candidates: candidates.map((c) => (kept.has(c.index) ? { ...c, patch: kept.get(c.index)! } : c)),
          preserved,
          rationale,
        };
      },
      close: () => rm(scratch, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(scratch, { recursive: true, force: true });
    throw error;
  }
}
