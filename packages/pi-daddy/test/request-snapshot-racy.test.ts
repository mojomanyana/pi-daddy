/**
 * A file rewritten at the same size, in the same second as its last `git add`, is still a change since the request
 * snapshot (found by CI on 2026-12-11, in review-budget.it.ts on Node 22.19.0).
 *
 * The snapshot stages the working copy through a copy of the real index. Git trusts a file's cached stat (size, time,
 * inode) when the file is older than the index file itself, and re-reads it otherwise ("racily clean"). The copy was
 * dated when it was made, so a later check took the rewritten file as unchanged: the change measured 0 files and the
 * request owed no verify review. Breaks if captureWorkingTree (extensions/request-snapshot.ts) stops giving its copy
 * the real index's time.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { execFileSync } from "node:child_process";
import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureRequestSnapshot, changeSinceSnapshot } from "../extensions/request-snapshot.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const second = (ms: number) => Math.floor(ms / 1000);
const nextSecond = async () => {
  const now = Date.now();
  await new Promise((resolve) => setTimeout(resolve, 1000 - (now % 1000) + 20));
};

test("a same-size rewrite in the second of the last git add is a change, checked a second later", async () => {
  // The setup must fit in one second for the case to arise; it is tried again when it does not.
  for (let attempt = 0; attempt < 4; attempt++) {
    await nextSecond();
    const root = await tempDir("daddy-racy-");
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd: root });
    git("init", "-q");
    writeFileSync(join(root, "area.ts"), "export const area = 0;\n");
    git("add", "area.ts");
    git("commit", "-qm", "base");
    const snapshot = await captureRequestSnapshot(root);
    assert.ok(snapshot, "the request is snapshotted");
    writeFileSync(join(root, "area.ts"), "export const area = 2;\n");
    const file = statSync(join(root, "area.ts")).mtimeMs;
    const index = statSync(join(root, ".git", "index")).mtimeMs;
    if (second(file) !== second(index)) continue;
    await nextSecond();
    assert.deepEqual(changeSinceSnapshot(snapshot, root), { files: 1, lines: 2 });
    return;
  }
  assert.fail("could not set up a rewrite in the same second as the index in four tries");
});
