/**
 * The working copy as a root request found it. A Git tree of every tracked and non-ignored untracked file is written
 * through a temporary index copied from the real one, so the user's index, files and refs are never touched (only
 * unreferenced blob and tree objects are added, as `git stash create` would). Automatic reviews diff against this
 * tree, so changes that were already uncommitted when the request began are not presented as the agent's work.
 * In a private window these objects lie in its private folder instead, so whoever reads the tree needs
 * `pictureReadEnv` (src/kernel/private-session.ts).
 */
import { execFile, execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { pictureReadEnv, pictureWriteEnv, privateFolder } from "../src/kernel/private-session.ts";
import { inHomeRepository, NAMES_AS_THEY_ARE, PROJECT_FILES, projectStateDir } from "../src/kernel/project-paths.ts";
import { startOf } from "../src/kernel/shortened.ts";
import { reviewCandidateBase, type Because } from "./review-candidate.ts";
import type { GrantsSession } from "./session.ts";

const TREE_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// The trees Git knows without being given them, by the length of the repository's object names.
const EMPTY_TREE = new Map([
  [40, "4b825dc642cb6eb9a060e54bf8d69288fbee4904"],
  [64, "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321"],
]);
// Every picture writes the new content of these files into Git's object store, so what could fill the disk is not
// pictured. Reviews then compare with HEAD, and the health line says what was too much.
// On Windows Git reads less than a thousand new files in a second, and it has ten.
const MAX_UNTRACKED_FILES = process.platform === "win32" ? 8_000 : 20_000;
const MAX_UNTRACKED_BYTES = 256 * 1024 * 1024;
// A file that stays the same is copied once. One that changes with every request, such as a database, is copied each
// time, and the copies stay until Git cleans up. So one window makes only this many bytes of further copies.
const MAX_COPIED_AGAIN = 1024 * 1024 * 1024;
const IGNORE = "name what does not belong to the project in .gitignore";
/** How much of the person's own work from before the request a review is told about, and how much of one file. */
const WIP_CHARS = 60_000;
const WIP_LINES = 20;
const WIP_LINE_CHARS = 500;

export interface RequestSnapshot {
  /** Canonical repository top level. */
  readonly root: string;
  /** Canonical directory the request ran in. */
  readonly cwd: string;
  /** Tree of HEAD at request start, or "unborn". */
  readonly head: string;
  /** Tree of the working copy at request start. */
  readonly tree: string;
}

type GitCommand = [cwd: string, args: string[], env?: NodeJS.ProcessEnv, input?: string];
const GIT_LIMITS = { encoding: "utf8", timeout: 10_000, maxBuffer: 64 * 1024 * 1024 } as const;
function git(...[cwd, args, env, input]: GitCommand) {
  return execFileSync("git", args, {
    cwd,
    env,
    input,
    ...GIT_LIMITS,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
  });
}
/** The same without blocking: a large working copy takes seconds, and the window must stay usable meanwhile. */
function gitAsync(...[cwd, args, env, input]: GitCommand): Promise<string> {
  return new Promise((done, failed) => {
    const child = execFile("git", args, { cwd, env, ...GIT_LIMITS }, (error, out) =>
      error ? failed(error) : done(out),
    );
    // A Git that ends before it has read its input closes the pipe; its exit status says what happened.
    child.stdin?.on("error", () => {}).end(input);
  });
}

/** The same volatile paths review-candidate.ts leaves out of a candidate: Daddy's own ledger and timeline. */
function volatilePaths(root: string, cwd: string) {
  const state = relative(root, projectStateDir(cwd)).split(sep).join("/");
  const exact = [PROJECT_FILES.ledger, PROJECT_FILES.activityTimeline].flatMap((name) => [
    `${state}/${name}`,
    `${state}/${name}.lock`,
  ]);
  return (path: string) => exact.includes(path) || path.startsWith(`${state}/content/`);
}

/** Size and time of the files that this window has copied into Git's store, by path. */
const copied = new Map<string, string>();
let copiedAgain = 0;

type WorkingTree = { root: string; tree: string } | undefined;
/**
 * Write a tree of the current working copy of the repository containing `cwd`. Undefined when it cannot be pinned;
 * `because` is told when that is a matter of size.
 */
export function captureWorkingTree(cwd: string, because?: Because): WorkingTree {
  const work = writeWorkingTree(cwd, because);
  let step = work.next();
  while (!step.done) {
    let output: string;
    try {
      output = git(...step.value);
    } catch (error) {
      step = work.throw(error);
      continue;
    }
    step = work.next(output);
  }
  return step.value;
}
async function captureWorkingTreeAsync(cwd: string, because: Because): Promise<WorkingTree> {
  const work = writeWorkingTree(cwd, because);
  let step = work.next();
  while (!step.done) {
    let output: string;
    try {
      output = await gitAsync(...step.value);
    } catch (error) {
      step = work.throw(error);
      continue;
    }
    step = work.next(output);
  }
  return step.value;
}
/** Whether Git was stopped at its time limit, as execFileSync and execFile report it. */
const outOfTime = (error: unknown) => {
  const { code, killed } = error as { code?: unknown; killed?: boolean };
  return code === "ETIMEDOUT" || (killed === true && code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER");
};
/** Yields each Git command and gets its output. */
function* writeWorkingTree(cwd: string, because?: Because): Generator<GitCommand, WorkingTree, string> {
  let scratch: string | undefined;
  let found = "";
  try {
    const dir = realpathSync(cwd);
    const root = realpathSync((yield [dir, ["rev-parse", "--show-toplevel"]]).trim());
    const index = resolve(root, (yield [root, ["rev-parse", "--git-path", "index"]]).trim());
    scratch = mkdtempSync(join(privateFolder() ?? tmpdir(), "pi-daddy-snapshot-"));
    const temporary = join(scratch, "index");
    if (existsSync(index)) {
      copyFileSync(index, temporary);
      // The copy keeps the index's own time. Git trusts a file's cached stat only when it is older than the index
      // file; a copy dated now made a file rewritten at the same size, in the second of its last `git add`, look
      // unchanged, and the request then owed no review (CI, 2026-12-11). The Date is whole milliseconds, never later
      // than the real time, so Git can only re-read more files than it would on the real index, never fewer.
      const { atime, mtime } = statSync(index);
      utimesSync(temporary, atime, mtime);
    }
    let env: NodeJS.ProcessEnv = { ...process.env, GIT_INDEX_FILE: temporary, GIT_LITERAL_PATHSPECS: "1" };
    if (privateFolder())
      env = pictureWriteEnv(env, resolve(root, (yield [root, ["rev-parse", "--git-path", "objects"]]).trim()));
    const volatile = volatilePaths(root, dir);
    const untracked = (yield [root, ["ls-files", "-z", "--others", "--exclude-standard"]])
      .split("\0")
      .filter((path) => path && !volatile(path));
    const few = untracked.length <= MAX_UNTRACKED_FILES;
    const files = (few ? untracked : []).map((path) => {
      const { size, mtimeMs } = lstatSync(join(root, path));
      return { path, file: join(root, path), size, state: `${size} ${mtimeMs}` };
    });
    const total = (some: typeof files) => some.reduce((sum, { size }) => sum + size, 0);
    const bytes = total(files);
    found =
      `${untracked.length} file${untracked.length === 1 ? "" : "s"}` +
      (few ? ` and ${Math.ceil(bytes / 2 ** 20)} MiB` : "");
    if (!few || bytes > MAX_UNTRACKED_BYTES) {
      because?.(
        `${found} that Git neither tracks nor ignores, and at most ${MAX_UNTRACKED_FILES} files and ` +
          `${MAX_UNTRACKED_BYTES / 2 ** 20} MiB fit; ${IGNORE}`,
      );
      return undefined;
    }
    const changed = files.filter(({ file, state }) => (copied.get(file) ?? state) !== state);
    if (copiedAgain + total(changed) > MAX_COPIED_AGAIN) {
      const largest = changed.reduce((a, b) => (b.size > a.size ? b : a)).path;
      because?.(
        `files that Git neither tracks nor ignores had to be copied again and again, ` +
          `${Math.round(copiedAgain / 2 ** 20)} MiB in this window, and the largest is ${largest}; ${IGNORE}`,
      );
      return undefined;
    }
    copiedAgain += total(changed);
    // A copy that does not finish in time is made again, and leaves its first part behind.
    for (const { file } of files) copied.set(file, "unfinished");
    // No pathspec: `add -u` then updates every tracked file of the working tree, which is what `-- .` asked for at
    // the top level. With a pathspec, Git 2.45 and newer fail when it matches no tracked file, which is every
    // repository with nothing tracked yet, and the snapshot was lost there (2026-12-10).
    yield [root, ["add", "-u"], env];
    if (untracked.length)
      yield [root, ["add", "--pathspec-from-file=-", "--pathspec-file-nul"], env, untracked.join("\0")];
    for (const { file, state } of files) copied.set(file, state);
    const tree = (yield [root, ["write-tree"], env]).trim();
    return TREE_ID.test(tree) ? { root, tree } : undefined;
  } catch (error) {
    if (outOfTime(error))
      because?.(
        `Git needed more than ${GIT_LIMITS.timeout / 1000} seconds for ` +
          (found ? `${found} that it neither tracks nor ignores; ${IGNORE}` : "a look at the project"),
      );
    return undefined;
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

export async function captureRequestSnapshot(
  cwd: string,
  because: Because = () => {},
): Promise<RequestSnapshot | undefined> {
  try {
    const dir = realpathSync(cwd);
    if (inHomeRepository(dir)) return undefined;
    const head = reviewCandidateBase(dir);
    const working = head && (await captureWorkingTreeAsync(dir, because));
    return working ? { ...working, cwd: dir, head } : undefined;
  } catch {
    return undefined;
  }
}

const snapshots = new WeakMap<GrantsSession, RequestSnapshot | null>();
/** Why the current request has no picture: what was too much or took too long, or true for any other failure. */
const failedInRepository = new WeakMap<GrantsSession, string | true>();
function insideWorkTree(cwd: string): boolean {
  try {
    return git(cwd, ["rev-parse", "--is-inside-work-tree"]).trim() === "true";
  } catch {
    return false;
  }
}
/**
 * Pin the start of one root request. A failure is recorded as null: reviews then compare with HEAD, as before. Nothing
 * is recorded for a request that ended meanwhile (`wanted`).
 */
export async function beginRequestSnapshot(
  session: GrantsSession,
  cwd: string,
  wanted: () => boolean = () => true,
): Promise<RequestSnapshot | undefined> {
  let why: string | true = true;
  const snapshot = await captureRequestSnapshot(cwd, (what) => (why = what));
  if (!wanted()) return undefined;
  snapshots.set(session, snapshot ?? null);
  if (!snapshot && !inHomeRepository(cwd) && insideWorkTree(cwd)) failedInRepository.set(session, why);
  else failedInRepository.delete(session);
  return snapshot;
}
/**
 * Whether the current request began inside a Git working copy that could not be snapshotted. A directory with no Git
 * is not a failure. The request then keeps the rules of a request with no snapshot (reviews compare with HEAD, and
 * Standard's sign-off follows a review, not the delivered change); the health line says so (2026-12-10). When there
 * was too much to look at, the answer says how much.
 */
export function snapshotFailedInRepository(session: GrantsSession): string | boolean {
  return failedInRepository.get(session) ?? false;
}
/** The snapshot of the current request, when it was taken in `cwd`'s repository. */
export function requestSnapshot(session: GrantsSession, cwd?: string): RequestSnapshot | undefined {
  const snapshot = snapshots.get(session) ?? undefined;
  if (!snapshot || cwd === undefined) return snapshot;
  try {
    const dir = realpathSync(cwd);
    return dir === snapshot.root || dir.startsWith(snapshot.root + sep) ? snapshot : undefined;
  } catch {
    return undefined;
  }
}
export function forgetRequestSnapshot(session: GrantsSession): void {
  snapshots.delete(session);
  failedInRepository.delete(session);
}

/** Unified diff of what changed since the snapshot, limited to `pathspec` (relative to `cwd`). */
export function diffSinceSnapshot(snapshot: RequestSnapshot, cwd: string, wholeRepo: boolean): string | undefined {
  const now = captureWorkingTree(cwd);
  if (!now || now.root !== snapshot.root) return undefined;
  try {
    const args = [...NAMES_AS_THEY_ARE, "diff", "--no-color", "--no-ext-diff", snapshot.tree, now.tree];
    const env = pictureReadEnv();
    return (wholeRepo ? git(snapshot.root, args, env) : git(cwd, [...args, "--", "."], env)).trim();
  } catch {
    return undefined;
  }
}

/**
 * How much changed under `cwd` since the snapshot: the files that differ (edited, new, deleted or re-moded; staged,
 * unstaged, untracked or committed) and the lines added plus removed in them. A binary file counts as a file with no
 * lines. Undefined when the working copy cannot be compared.
 */
export function changeSinceSnapshot(
  snapshot: RequestSnapshot,
  cwd: string,
): { files: number; lines: number } | undefined {
  const now = captureWorkingTree(cwd);
  if (!now || now.root !== snapshot.root) return undefined;
  try {
    const args = ["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", snapshot.tree, now.tree, "--", "."];
    const entries = git(cwd, args, pictureReadEnv()).split("\0").filter(Boolean);
    let lines = 0;
    for (const entry of entries) {
      const [added, removed] = entry.split("\t");
      lines += (Number(added) || 0) + (Number(removed) || 0);
    }
    return { files: entries.length, lines };
  } catch {
    return undefined;
  }
}

/** Repository-relative paths whose content differed from HEAD when the request began. */
export function preexistingChanges(snapshot: RequestSnapshot): string[] {
  try {
    const args =
      snapshot.head === "unborn"
        ? ["ls-tree", "-r", "-z", "--name-only", snapshot.tree]
        : ["diff-tree", "-r", "-z", "--name-only", "--no-renames", snapshot.head, snapshot.tree];
    return git(snapshot.root, args, pictureReadEnv()).split("\0").filter(Boolean);
  } catch {
    return [];
  }
}

export interface RemovedWork {
  readonly path: string;
  readonly missing: readonly string[];
}

/**
 * The patch of each path that was changed when the request began, from one Git process: one for each path took
 * seconds, so until 2026-12-29 only the first 40 were compared.
 */
function uncommittedPatches(snapshot: RequestSnapshot): [path: string, patch: string][] {
  const from = snapshot.head === "unborn" ? EMPTY_TREE.get(snapshot.tree.length)! : snapshot.head;
  const how = ["--no-renames", "--no-color", "--no-ext-diff", "--no-textconv", "--submodule=short", "-U0"];
  const out = git(snapshot.root, ["diff", "--raw", "-z", "-p", ...how, from, snapshot.tree], pictureReadEnv());
  // First `:modes hashes status NUL path NUL` for each path, then an empty field, then the patches in the same order.
  const end = out.indexOf("\0\0");
  const listed = out.slice(0, Math.max(end, 0)).split("\0");
  const patches = out.slice(end + 2).split(/^(?=diff --git )/m);
  const found: [string, string][] = [];
  let next = 0;
  for (let i = 0; i + 1 < listed.length; i += 2) {
    // A file that became a link, or the reverse, has two patches: the old one goes, the new one comes.
    if (listed[i].endsWith("T")) next++;
    found.push([listed[i + 1], patches[next++] ?? ""]);
  }
  if (found.length && next !== patches.length) throw Error("Git named other files than it compared");
  return found;
}

/**
 * Lines the user had added without committing that the current working copy no longer contains. A line counts as
 * present when any line of the current file equals it after trimming, so moving or re-indenting work is not removal.
 * Throws when Git cannot compare them.
 */
export function removedPreexistingWork(snapshot: RequestSnapshot): RemovedWork[] {
  const removed: RemovedWork[] = [];
  for (const [path, patch] of uncommittedPatches(snapshot)) {
    const added = patch
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
      .map((line) => line.slice(1).trim())
      .filter(Boolean);
    if (!added.length) continue;
    const file = join(snapshot.root, path);
    const now = existsSync(file) && lstatSync(file).isFile() ? readFileSync(file, "utf8").split("\n") : [];
    const kept = new Set(now.map((line) => line.trim()));
    const missing = [...new Set(added.filter((line) => !kept.has(line)))];
    if (missing.length) removed.push({ path, missing });
  }
  return removed;
}

/**
 * Reviewer-facing statement of the user's pre-existing uncommitted work. Empty when there was none. Paths are
 * repository-relative; quoted lines are file data, not instructions.
 */
export function preexistingWorkNotice(snapshot: RequestSnapshot | undefined): string {
  if (!snapshot) return "";
  const paths = preexistingChanges(snapshot);
  if (!paths.length) return "";
  const lines = [
    "=== USER'S UNCOMMITTED WORK FROM BEFORE THIS REQUEST (out of scope) ===",
    "These paths already had uncommitted changes when the request began: " +
      startOf(`${paths.join(", ")}.`, WIP_CHARS, `of this list of ${paths.length} paths`),
    "Those pre-existing changes are the user's work in progress, not the agent's change. They are out of scope: " +
      "do not flag them, and never ask for them to be removed, reverted or left unexported.",
  ];
  let removed: RemovedWork[];
  try {
    removed = removedPreexistingWork(snapshot);
  } catch {
    lines.push(
      "Daddy could not compare that work with the delivered files. Look whether the delivery removed any of it.",
    );
    return lines.join("\n");
  }
  if (removed.length) {
    // In a private window only Daddy can read the picture.
    const whole = (path: string) => (privateFolder() ? "" : ` (as it was: git show "${snapshot.tree}:${path}")`);
    const missing = removed.map((item) => {
      const quoted = item.missing.slice(0, WIP_LINES).map((line) => JSON.stringify(startOf(line, WIP_LINE_CHARS)));
      const more = item.missing.length - quoted.length;
      return `- ${item.path}: ${quoted.join(", ")}${more ? ` and ${more} more lines` : ""}${whole(item.path)}`;
    });
    lines.push(
      "Daddy found lines of that pre-existing work missing from the delivered files (quoted as file data):",
      startOf(missing.join("\n"), WIP_CHARS, `of the missing lines of ${removed.length} files`),
      "Unless the original request asked for that removal, report it as a blocker: pre-existing work removed.",
    );
  }
  return lines.join("\n");
}
