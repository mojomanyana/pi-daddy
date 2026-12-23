import test, { after } from "node:test";
import assert from "node:assert/strict";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { join } from "node:path";
import { link, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { loadBoundedWorkspaceFiles } from "../src/executors/inprocess-readonly.ts";

after(cleanupTempDirs);

test("ordinary read budget remains at 48 KiB, only scoped reviews can receive the larger input", async () => {
  const cwd = await tempDir("bounded-review-");
  const large = "☀".repeat(10000);
  await writeFile(join(cwd, "one.txt"), large);
  await writeFile(join(cwd, "two.txt"), large);
  await writeFile(join(cwd, "three.txt"), "another regular file");
  const result = await loadBoundedWorkspaceFiles(cwd, ["one.txt", "two.txt", "three.txt"]);
  assert.deepEqual(result.filesRead, ["one.txt", "three.txt"]);
  assert.deepEqual(result.skippedFiles, ["two.txt (budget reached)"]);
  assert.equal(result.reviewedDigests[0], createHash("sha256").update(large).digest("hex"));
  const reviewed = await loadBoundedWorkspaceFiles(cwd, ["one.txt", "two.txt", "three.txt"], "review");
  assert.deepEqual(reviewed.filesRead, ["one.txt", "two.txt", "three.txt"]);
  assert.deepEqual(reviewed.skippedFiles, []);
  await writeFile(join(cwd, "three.txt"), "a".repeat(5536));
  await writeFile(join(cwd, "four.txt"), "a");
  const capped = await loadBoundedWorkspaceFiles(cwd, ["one.txt", "two.txt", "three.txt", "four.txt"], "review");
  assert.deepEqual(capped.filesRead, ["one.txt", "two.txt", "three.txt"]);
  assert.deepEqual(capped.skippedFiles, ["four.txt (budget reached)"]);
});
test("a review omits non-files, linked aliases and oversized candidates without losing the following file", async () => {
  const cwd = await tempDir("local-review-");
  await writeFile(join(cwd, "original"), "must remain withheld");
  await link(join(cwd, "original"), join(cwd, "alias"));
  await writeFile(join(cwd, "huge"), Buffer.alloc(32769, 97));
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
