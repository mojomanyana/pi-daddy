import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tempDir, cleanupTempDirs } from "./tmp.ts";
import {
  reviewCandidateBase,
  reviewCandidatePaths,
  reviewCandidateObservation,
} from "../extensions/review-candidate.ts";

after(cleanupTempDirs);
async function fixture() {
  const root = await tempDir("review-mode-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=qa@example.invalid", ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  const sub = join(root, "src");
  const name = "šuma 1.txt";
  const file = join(sub, name);
  await mkdir(sub);
  git("init", "-q");
  git("config", "core.filemode", "false");
  await writeFile(file, "one");
  await writeFile(join(root, "sibling"), "x");
  git("add", ".");
  git("commit", "-qm", "start");
  const base = reviewCandidateBase(sub)!;
  assert.ok(base);
  return { root, sub, name, git, base, file };
}

test("the Git executable bit affects a nested review on a filesystem without file modes", async () => {
  const { sub, name, git, base } = await fixture();
  const observe = () => reviewCandidateObservation(sub);
  const first = observe()!;
  assert.ok(first?.identity);
  assert.deepEqual(reviewCandidatePaths(sub, base), { present: [], deleted: [] });
  git("update-index", "--chmod=+x", "sibling");
  assert.equal(observe()?.identity, first.identity);
  git("update-index", "--chmod=+x", "src/" + name);
  assert.match(git("ls-files", "--stage", "--", "src/" + name), /^100755 /);
  const edited = observe()!;
  assert.ok(edited);
  assert.notEqual(edited.identity, first.identity);
  assert.notEqual(edited.revision, first.revision);
  assert.deepEqual(reviewCandidatePaths(sub, base), { present: [name], deleted: [] });
  git("commit", "-qm", "executable");
  assert.equal(observe()?.identity, edited.identity);
  assert.deepEqual(reviewCandidatePaths(sub, reviewCandidateBase(sub)!), { present: [], deleted: [] });
  git("update-index", "--chmod=-x", "src/" + name);
  assert.equal(observe()?.identity, first.identity);
  assert.deepEqual(reviewCandidatePaths(sub, base), { present: [], deleted: [] });
});

test("staging file contents cannot stand in for the working bytes when file modes come from the index", async () => {
  const { sub, name, git, base, file } = await fixture();
  const initial = reviewCandidateObservation(sub)!;
  await writeFile(file, "two");
  const changed = reviewCandidateObservation(sub)!;
  assert.notEqual(changed.identity, initial.identity);
  git("add", "src/" + name);
  assert.equal(reviewCandidateObservation(sub)?.identity, changed.identity);
  await writeFile(file, "one");
  assert.equal(reviewCandidateObservation(sub)?.identity, initial.identity);
  assert.deepEqual(reviewCandidatePaths(sub, base), { present: [], deleted: [] });
});

test("a conflicted mode cannot certify one delivered file", async () => {
  const { sub, name, git, root, base } = await fixture();
  const ref = "src/" + name;
  const id = git("rev-parse", "HEAD:" + ref);
  git("update-index", "--force-remove", ref);
  execFileSync("git", ["update-index", "-z", "--index-info"], {
    cwd: root,
    input: "100644 " + id + " 2\t" + ref + "\0" + "100755 " + id + " 3\t" + ref + "\0",
  });
  assert.equal(reviewCandidateObservation(sub), undefined);
  assert.equal(reviewCandidatePaths(sub, base), undefined);
});
