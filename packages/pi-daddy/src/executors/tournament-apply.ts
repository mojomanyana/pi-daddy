/**
 * How the winner of a tournament comes into the person's folder (Layer 2: executors). `worktree-tournament.ts` decides
 * whether it does. The person may have gone on working there, so nothing is written unless every place still holds what
 * the candidates started from. Every file is copied next to its place before the first one is replaced, so a full disk
 * or a file that cannot be read leaves the folder as it was.
 *
 * Nothing of the person's is deleted or written over on the way: a file of theirs is moved aside, looked at there, and
 * deleted only when all of the winner is in place. The winner's files go only into empty places. Whatever goes wrong,
 * everything is put back, except where the person has changed something again: that stays, and the error names it.
 */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { type BigIntStats, createReadStream } from "node:fs";
import { cp, link, lstat, mkdir, mkdtemp, readdir, readlink, rename, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { privateFolder } from "../kernel/private-session.ts";

const execFileAsync = promisify(execFile);

/** What every candidate started from: a commit, and over it the person's uncommitted files. */
export interface StartingState {
  readonly commit: string;
  readonly uncommitted: ReadonlyMap<string, Buffer>;
}

/** The names in the output of a git command that was given `-z`. Only so does git write every name as it is. */
export const namesIn = (output: string): string[] => output.split("\0").filter(Boolean);

const ifThere = (error: NodeJS.ErrnoException): undefined => {
  if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
};
const look = (path: string) => lstat(path, { bigint: true }).catch(ifThere);

/** What a path holds: nothing, a link and its target, or a file by the hash of its bytes. */
async function contentsOf(path: string): Promise<string | undefined> {
  const info = await look(path);
  if (!info) return undefined;
  if (info.isSymbolicLink()) return `link to ${await readlink(path)}`;
  if (!info.isFile()) return "not a file";
  const hash = createHash("sha256");
  for await (const part of createReadStream(path)) hash.update(part);
  return hash.digest("hex");
}

/**
 * Which files in `root` differ from `commit`, where a file that the commit does not have must not be there. Git compares
 * them, because line ends on disk can differ from those in the commit. It gets an index of its own, which knows nothing
 * of the files on disk: the person's can say that a changed file is not to be looked at.
 */
async function changedSinceCommit(root: string, commit: string, files: readonly string[]): Promise<Set<string>> {
  const scratch = await mkdtemp(join(privateFolder() ?? tmpdir(), "pi-daddy-apply-"));
  const git = async (args: string[], input = "") => {
    const env = { ...process.env, GIT_INDEX_FILE: join(scratch, "index") };
    const settings = ["-c", "diff.autoRefreshIndex=true", "-c", "core.ignoreStat=false"];
    const run = execFileAsync("git", [...settings, ...args], {
      cwd: root,
      env,
      timeout: 60_000,
      maxBuffer: 64 * 1024 * 1024,
    });
    run.child.stdin?.on("error", () => {}).end(input);
    return namesIn((await run).stdout);
  };
  try {
    const wanted = new Set(files);
    const nameOf = (entry: string) => entry.slice(entry.indexOf("\t") + 1);
    const entries = (await git(["ls-tree", "-r", "-z", commit])).filter((entry) => wanted.has(nameOf(entry)));
    await git(["update-index", "-z", "--index-info"], entries.map((entry) => `${entry}\0`).join(""));
    const changed = new Set(await git(["diff", "--name-only", "--no-renames", "-z"]));
    const committed = new Set(entries.map(nameOf));
    for (const rel of files) if (!committed.has(rel) && (await isTaken(root, rel, files))) changed.add(rel);
    return changed;
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}

/** Is something in the place of a new file? Windows finds "page.txt" as "Page.txt" too, and that one is asked about itself. */
async function isTaken(root: string, rel: string, files: readonly string[]): Promise<boolean> {
  const found = await look(join(root, rel));
  if (!found) return false;
  const twin = files.find((other) => other !== rel && other.toLowerCase() === rel.toLowerCase());
  return twin === undefined || (await look(join(root, twin)))?.ino !== found.ino;
}

/** The files that are in the person's folder neither as the candidates started with them nor as the winner has them. */
async function conflictsIn(root: string, worktree: string, files: readonly string[], start: StartingState) {
  const sinceCommit = await changedSinceCommit(root, start.commit, files);
  const conflicts: string[] = [];
  for (const rel of files) {
    const own = start.uncommitted.get(rel);
    if (!own && !sinceCommit.has(rel)) continue;
    const now = await contentsOf(join(root, rel));
    if (own && now === createHash("sha256").update(own).digest("hex")) continue;
    if (now !== (await contentsOf(join(worktree, rel)))) conflicts.push(rel);
  }
  return conflicts;
}
function refuseConflicts(files: readonly string[]): void {
  if (files.length) throw new Error(`these files there are not what the candidates started from: ${files.join(", ")}`);
}

/** Tells one state of a file from another without reading it. Undefined: nothing is there. */
const stateOf = (info: BigIntStats | undefined) => info && `${info.ino} ${info.size} ${info.mtimeNs}`;
const stateAt = async (path: string) => stateOf(await look(path));
/** A name next to a file. "before" holds what the person had, should Pi be killed in this moment. */
const beside = (path: string, what: "winner" | "before") => join(dirname(path), `.pi-daddy-${what}-${randomUUID()}`);
const notExpected = (rel: string) => new Error(`${rel} was changed at this moment`);

/** Windows refuses to move a file while another program has it open in certain ways. That is often over in a moment. */
async function patiently(what: () => Promise<unknown>): Promise<void> {
  for (let left = 5; ; left--) {
    try {
      return void (await what());
    } catch (error) {
      if (!left || !/^(?:EPERM|EACCES|EBUSY)$/.test((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await new Promise((done) => setTimeout(done, 40));
    }
  }
}

/** Moves a file to a place that has to be empty. Renaming alone would replace what somebody has just put there. */
async function moveToEmpty(from: string, to: string): Promise<void> {
  const taken = () => new Error(`something is in the place of ${to} now`);
  if ((await lstat(from)).isFile()) {
    try {
      await link(from, to);
      return await patiently(() => rm(from, { force: true })).catch(() => {});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw taken();
      // Not every disk has hard links.
    }
  }
  if (await look(to)) throw taken();
  await patiently(() => rename(from, to));
}

/** One file of the winner on its way into the person's folder. */
interface Change {
  readonly rel: string;
  readonly src: string;
  readonly dst: string;
  /** The winner's file, already on the right disk. None when the winner deletes it. */
  readonly copy?: string;
  /** What the person had there when everything was compared. */
  readonly before: string | undefined;
  /** Where the person's file lies meanwhile. */
  own?: string;
  /** The winner's file as it was put in place. */
  placed?: string;
  /** Where another version lies that could not go back to its place. */
  stray?: string;
}

/** Moves what is in the place of a change aside, but only the expected file: any other goes back, and it throws. */
async function takeAside(change: Change, expected: string, to: string): Promise<void> {
  const { rel, dst } = change;
  if ((await stateAt(dst)) !== expected) throw notExpected(rel);
  await patiently(() => rename(dst, to));
  if ((await stateAt(to).catch(() => undefined)) === expected) return;
  await moveToEmpty(to, dst).catch(() => {
    change.stray = to;
  });
  throw notExpected(rel);
}

async function replaceOne(change: Change): Promise<void> {
  const { rel, dst, copy, before } = change;
  if (before !== undefined) {
    const own = beside(dst, "before");
    await takeAside(change, before, own);
    change.own = own;
  } else if (await look(dst)) throw notExpected(rel);
  if (!copy) return;
  const placed = await stateAt(copy);
  await moveToEmpty(copy, dst);
  change.placed = placed;
}

/** Puts back what the person had. What cannot go back is described in words for them. */
async function undo(change: Change): Promise<string[]> {
  const { rel, dst, own, placed } = change;
  let back = true;
  try {
    if (placed !== undefined) {
      const winners = beside(dst, "winner");
      await takeAside(change, placed, winners);
      await patiently(() => rm(winners, { force: true })).catch(() => {});
    }
    if (own !== undefined) await moveToEmpty(own, dst);
  } catch {
    back = false;
  }
  const elsewhere = [change.stray, back ? undefined : own].filter((path) => path !== undefined);
  if (back && !elsewhere.length) return [];
  return [elsewhere.length ? `${rel} (another version of it is in ${elsewhere.join(" and ")})` : rel];
}

/** Throws when the winner is not in the person's folder, and says what is not as it was there. */
export async function applyWorktreeChanges(
  repoRoot: string,
  worktree: string,
  changedFiles: readonly string[],
  start: StartingState,
): Promise<boolean> {
  if (changedFiles.length === 0) return false;
  const root = resolve(repoRoot);
  const planned: Change[] = [];
  const made: string[] = [];
  const seen = new Set<string>();
  const twins = new Set(
    changedFiles.map((rel) => rel.toLowerCase()).filter((name) => seen.size === seen.add(name).size),
  );
  const states = () => Promise.all(changedFiles.map((rel) => stateAt(join(root, rel))));
  try {
    const checked = await states();
    refuseConflicts(await conflictsIn(root, worktree, changedFiles, start));
    for (const [index, rel] of changedFiles.entries()) {
      const src = resolve(worktree, rel);
      const dst = resolve(root, rel);
      const before = checked[index];
      const info = await look(src);
      // After `git mv page.txt Page.txt` Windows finds the new file under its old name too.
      if (info && twins.has(rel.toLowerCase()) && !(await readdir(dirname(src))).includes(basename(rel))) continue;
      // Only a file that is not there any more was deleted by the candidate. One whose name is not UTF-8 is not found.
      if (!info && rel.includes("\ufffd")) throw new Error(`the name of ${rel} is not UTF-8`);
      if (!info) {
        planned.push({ rel, src, dst, before });
        continue;
      }
      if (!info.isFile() && !info.isSymbolicLink())
        throw new Error(`the winner has a folder in place of a file: ${rel}`);
      const missing: string[] = [];
      for (let folder = dirname(dst); !(await look(folder)); folder = dirname(folder)) missing.push(folder);
      made.unshift(...missing);
      await mkdir(dirname(dst), { recursive: true });
      const copy = beside(dst, "winner");
      planned.push({ rel, src, dst, copy, before });
      await cp(src, copy, { verbatimSymlinks: true });
    }
    // Copying can take long. Looked at once more, before the first file is replaced, so that all conflicts are named.
    const now = await states();
    refuseConflicts(changedFiles.filter((_, index) => now[index] !== checked[index]));
    for (const change of planned) await replaceOne(change);
    for (const { rel, src, dst, copy, own, before } of planned) {
      if ((await contentsOf(dst)) !== (copy && (await contentsOf(src)))) throw notExpected(rel);
      // A program that had the person's file open may have gone on writing to it.
      if (own !== undefined && (await stateAt(own)) !== before) throw notExpected(rel);
    }
  } catch (error) {
    const left: string[] = [];
    for (const change of planned.toReversed()) left.push(...(await undo(change)));
    for (const { copy } of planned) if (copy) await rm(copy, { force: true }).catch(() => {});
    // A folder that was made for nothing goes again. One with something in it stays.
    for (const folder of made) await rmdir(folder).catch(() => {});
    const changed = left.length
      ? `these files there are not as they were: ${left.join(", ")}`
      : "nothing there was changed";
    throw new Error(`The winner could not be written into your folder, and ${changed} (${(error as Error).message}).`);
  }
  for (const { own } of planned) if (own !== undefined) await patiently(() => rm(own, { force: true })).catch(() => {});
  return true;
}
