/**
 * How the winner of a tournament comes into the person's folder (Layer 2: executors). `worktree-tournament.ts` decides
 * whether it does. Every file is copied next to its place before the first one is replaced, so a full disk or a file
 * that cannot be read leaves the folder as it was.
 */
import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

/** Throws when something was not written, and says what was. */
export async function applyWorktreeChanges(
  repoRoot: string,
  worktree: string,
  changedFiles: readonly string[],
): Promise<boolean> {
  if (changedFiles.length === 0) return false;
  const root = resolve(repoRoot);
  const planned: Array<{ rel: string; dst: string; copy?: string }> = [];
  const written: string[] = [];
  const seen = new Set<string>();
  const twins = new Set(
    changedFiles.map((rel) => rel.toLowerCase()).filter((name) => seen.size === seen.add(name).size),
  );
  try {
    for (const rel of changedFiles) {
      const src = resolve(worktree, rel);
      const dst = resolve(root, rel);
      if (!dst.startsWith(root)) continue;
      const info = await stat(src).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      });
      // After `git mv page.txt Page.txt` Windows finds the new file under its old name too.
      if (info && twins.has(rel.toLowerCase()) && !(await readdir(dirname(src))).includes(basename(rel))) continue;
      // Only a file that is not there any more was deleted by the candidate.
      if (!info) planned.push({ rel, dst });
      if (!info?.isFile()) continue;
      await mkdir(dirname(dst), { recursive: true });
      const copy = join(dirname(dst), `.pi-daddy-${randomUUID()}`);
      planned.push({ rel, dst, copy });
      await cp(src, copy);
    }
    for (const { rel, dst, copy } of planned) {
      const remove = () => rm(dst, { force: true });
      if (!copy) await remove();
      // Windows renames nothing onto a file that is open or read-only.
      else await rename(copy, dst).catch(() => remove().then(() => rename(copy, dst)));
      written.push(rel);
    }
    return true;
  } catch (error) {
    const changed = written.length
      ? `only these files there were changed: ${written.join(", ")}`
      : "nothing there was changed";
    throw new Error(`The winner could not be written into your folder, and ${changed} (${(error as Error).message}).`);
  } finally {
    for (const { copy } of planned) if (copy) await rm(copy, { force: true }).catch(() => {});
  }
}
