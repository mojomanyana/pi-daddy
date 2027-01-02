import test, { after } from "node:test";
import assert from "node:assert/strict";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { join } from "node:path";
import { link, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { loadBoundedWorkspaceFiles } from "../src/executors/inprocess-readonly.ts";

after(cleanupTempDirs);

// Breaks if: files are left out because of their number or because of one that is long for itself. Until 2026-12-29
// only the first 12 were looked at, without a word about the rest, and none could have more than 32 KiB.
test("one request holds 60 files and 400 KiB together, and names every file that did not fit", async () => {
  const cwd = await tempDir("bounded-review-");
  const names = Array.from({ length: 60 }, (_, i) => `file-${i}.txt`);
  for (const name of names) await writeFile(join(cwd, name), `the text of ${name}`);
  const many = await loadBoundedWorkspaceFiles(cwd, names);
  assert.deepEqual([many.filesRead, many.skippedFiles], [names, []]);

  const large = "☀".repeat(50_000);
  await writeFile(join(cwd, "one.txt"), large);
  await writeFile(join(cwd, "two.txt"), large);
  await writeFile(join(cwd, "three.txt"), large);
  await writeFile(join(cwd, "four.txt"), "a".repeat(109_600));
  await writeFile(join(cwd, "five.txt"), "a");
  const result = await loadBoundedWorkspaceFiles(cwd, ["one.txt", "two.txt", "three.txt", "four.txt", "five.txt"]);
  assert.deepEqual(result.filesRead, ["one.txt", "two.txt", "four.txt"]);
  assert.deepEqual(result.skippedFiles, [
    "three.txt (150000 bytes; one request holds 409600 bytes, and 109600 were left)",
    "five.txt (1 bytes; one request holds 409600 bytes, and 0 were left)",
  ]);
  assert.equal(result.reviewedDigests[0], createHash("sha256").update(large).digest("hex"));
});
test("a review omits non-files, linked aliases and oversized candidates without losing the following file", async () => {
  const cwd = await tempDir("local-review-");
  await writeFile(join(cwd, "original"), "must remain withheld");
  await link(join(cwd, "original"), join(cwd, "alias"));
  await writeFile(join(cwd, "huge"), Buffer.alloc(400 * 1024 + 1, 97));
  await writeFile(join(cwd, "regular"), "visible");
  const targets = ["original", "alias", "huge", "regular"];
  if (process.platform === "win32") targets.unshift("NUL", "LPT1.txt");
  else {
    execFileSync("mkfifo", [join(cwd, "pipe")], { timeout: 3000 });
    targets.unshift("pipe");
  }
  const result = await loadBoundedWorkspaceFiles(cwd, targets);
  assert.deepEqual(result.filesRead, ["regular"]);
  assert.equal(result.skippedFiles.length, targets.length - 1);
  assert.doesNotMatch(JSON.stringify(result.blocks), /withheld/);
});
