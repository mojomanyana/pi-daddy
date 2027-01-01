/**
 * How the winner of a tournament comes into the person's folder (Layer 2: executors). `worktree-tournament.ts` decides
 * whether it does. The person may have gone on working there, so nothing is written unless every place still holds what
 * the candidates started from. Every file is copied next to its place before the first one is replaced, so a full disk
 * or a file that cannot be read leaves the folder as it was.
 */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, readdir, readlink, rename, rm, rmdir } from "node:fs/promises";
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

/** Throws when something was not written, and says what was. */
export async function applyWorktreeChanges(
  repoRoot: string,
  worktree: string,
  changedFiles: readonly string[],
  start: StartingState,
): Promise<boolean> {
  if (changedFiles.length === 0) return false;
  const root = resolve(repoRoot);
  const planned: Array<{ rel: string; src: string; dst: string; copy?: string }> = [];
  const made: string[] = [];
  const written: string[] = [];
  const seen = new Set<string>();
  const twins = new Set(
    changedFiles.map((rel) => rel.toLowerCase()).filter((name) => seen.size === seen.add(name).size),
  );
  const states = async () => {
    const infos = await Promise.all(changedFiles.map((rel) => look(join(root, rel))));
    return infos.map((info) => info && `${info.ino} ${info.size} ${info.mtimeNs}`);
  };
  try {
    const checked = await states();
    refuseConflicts(await conflictsIn(root, worktree, changedFiles, start));
    for (const rel of changedFiles) {
      const src = resolve(worktree, rel);
      const dst = resolve(root, rel);
      const info = await look(src);
      // After `git mv page.txt Page.txt` Windows finds the new file under its old name too.
      if (info && twins.has(rel.toLowerCase()) && !(await readdir(dirname(src))).includes(basename(rel))) continue;
      // Only a file that is not there any more was deleted by the candidate. One whose name is not UTF-8 is not found.
      if (!info && rel.includes("\ufffd")) throw new Error(`the name of ${rel} is not UTF-8`);
      if (!info) {
        planned.push({ rel, src, dst });
        continue;
      }
      if (!info.isFile() && !info.isSymbolicLink())
        throw new Error(`the winner has a folder in place of a file: ${rel}`);
      const missing: string[] = [];
      for (let folder = dirname(dst); !(await look(folder)); folder = dirname(folder)) missing.push(folder);
      made.unshift(...missing);
      await mkdir(dirname(dst), { recursive: true });
      const copy = join(dirname(dst), `.pi-daddy-${randomUUID()}`);
      planned.push({ rel, src, dst, copy });
      await cp(src, copy, { verbatimSymlinks: true });
    }
    // Copying can take long. Looked at once more, right before the first file is replaced.
    const now = await states();
    refuseConflicts(changedFiles.filter((_, index) => now[index] !== checked[index]));
    for (const { rel, dst, copy } of planned) {
      const remove = () => rm(dst, { force: true });
      if (!copy) await remove();
      // Windows renames nothing onto a file that is open or read-only.
      else await rename(copy, dst).catch(() => remove().then(() => rename(copy, dst)));
      written.push(rel);
    }
    for (const { rel, src, dst, copy } of planned)
      if ((await contentsOf(dst)) !== (copy && (await contentsOf(src))))
        throw new Error(`afterwards ${rel} was not what the winner has`);
    return true;
  } catch (error) {
    const changed = written.length
      ? `only these files there were changed: ${written.join(", ")}`
      : "nothing there was changed";
    throw new Error(`The winner could not be written into your folder, and ${changed} (${(error as Error).message}).`);
  } finally {
    for (const { copy } of planned) if (copy) await rm(copy, { force: true }).catch(() => {});
    // A folder that was made for nothing goes again. One with something in it stays.
    for (const folder of made) await rmdir(folder).catch(() => {});
  }
}
