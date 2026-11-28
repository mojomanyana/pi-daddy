import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  reviewCandidateBase,
  reviewCandidateIdentity,
  reviewCandidateObservation,
  reviewCandidatePaths,
} from "../extensions/review-candidate.ts";

function checkout(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "daddy-review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", ...args], {
      cwd: dir,
      stdio: "pipe",
    });
  git("init", "-q");
  const write = (path: string, data: string | Buffer) => writeFileSync(join(dir, path), data);
  const id = () => {
    const result = reviewCandidateIdentity(dir);
    assert.match(result ?? "", /^[a-f0-9]{64}$/);
    return result;
  };
  return { dir, git, write, id };
}

test("review identity follows delivered bytes through new, staged, unstaged and committed changes", (t) => {
  const { dir, git, write, id } = checkout(t);
  write("app.js", "v1");
  git("add", ".");
  git("commit", "-qm", "seed");
  const initial = id();
  write("app.js", "v2");
  const edited = id();
  assert.notEqual(edited, initial);
  git("add", "app.js");
  assert.equal(id(), edited);
  write("app.js", "v3");
  const unstaged = id();
  assert.notEqual(unstaged, edited);
  git("commit", "-qam", "working bytes");
  assert.equal(id(), unstaged);
  mkdirSync(join(dir, "tests"));
  write("tests/new.js", "expect v3");
  const tested = id();
  assert.notEqual(tested, unstaged);
  git("add", "tests");
  git("commit", "-qm", "tests");
  assert.equal(id(), tested);
  renameSync(join(dir, "tests/new.js"), join(dir, "tests/renamed.js"));
  assert.notEqual(id(), tested);
  rmSync(join(dir, "tests"), { recursive: true });
  assert.equal(id(), unstaged);
});

test("scopes to cwd, includes dotfiles and binary tails, and respects Git ignores", (t) => {
  const { dir, write, id } = checkout(t);
  mkdirSync(join(dir, "lib"));
  write(".gitignore", "*.tmp\n");
  const scoped = () => reviewCandidateIdentity(join(dir, "lib"));
  const empty = scoped();
  assert.ok(empty);
  write("sibling.js", "changed");
  assert.equal(scoped(), empty);
  write("lib/.tests", Buffer.alloc(60000));
  const original = scoped();
  assert.notEqual(original, empty);
  const changed = Buffer.alloc(60000);
  changed[59999] = 255;
  write("lib/.tests", changed);
  assert.notEqual(scoped(), original);
  const saved = id();
  write("lib/x.tmp", "runtime");
  assert.equal(id(), saved);
});

test(
  "includes executable mode and link text without following external targets",
  { skip: process.platform === "win32" },
  (t) => {
    const { dir, write, id } = checkout(t);
    write("app", "original");
    const start = id();
    chmodSync(join(dir, "app"), 0o755);
    assert.notEqual(id(), start);
    const outside = mkdtempSync(join(tmpdir(), "daddy-review-link-"));
    t.after(() => rmSync(outside, { recursive: true, force: true }));
    const target = join(outside, "outside");
    writeFileSync(target, "one");
    symlinkSync(target, join(dir, "link"));
    const linked = id();
    writeFileSync(target, "two");
    assert.equal(id(), linked);
    rmSync(join(dir, "link"));
    symlinkSync("alternate", join(dir, "link"));
    assert.notEqual(id(), linked);
  },
);

test("untrusted observations return no identity", (t) => {
  const { dir, git } = checkout(t);
  const nested = join(dir, "foreign");
  mkdirSync(nested);
  git("-C", nested, "init", "-q");
  assert.equal(reviewCandidateIdentity(dir), undefined); // Nested repository contents are outside this inventory.
  rmSync(join(dir, ".git"), { recursive: true });
  assert.equal(reviewCandidateIdentity(dir), undefined);
});

test("detects edit-and-restore during review while preserving the content identity", async (t) => {
  const { dir, write } = checkout(t);
  write("app", "before");
  const start = reviewCandidateObservation(dir);
  assert.ok(start);
  await new Promise((resolve) => setTimeout(resolve, 20));
  write("app", "during");
  write("app", "before");
  const end = reviewCandidateObservation(dir);
  assert.equal(end?.identity, start.identity);
  assert.notEqual(end?.revision, start.revision);
  const temp = join(dir, "transient-source.js");
  await new Promise((resolve) => setTimeout(resolve, 20));
  writeFileSync(temp, "during");
  rmSync(temp);
  const removed = reviewCandidateObservation(dir);
  assert.equal(removed?.identity, start.identity);
  assert.notEqual(removed?.revision, end?.revision);
});

test("material review paths include committed edits, deletions, untracked tests, and pre-existing dirty files", (t) => {
  const { dir, git, write } = checkout(t);
  const unborn = reviewCandidateBase(dir);
  assert.equal(unborn, "unborn");
  mkdirSync(join(dir, "src"));
  write("src/main", "v1");
  write("src/old", "retired");
  write("pre-existing", "clean");
  git("add", ".");
  git("commit", "-qm", "seed");
  write("pre-existing", "dirty before request");
  const base = reviewCandidateBase(dir)!;
  assert.match(base, /^[a-f0-9]+$/);
  write("src/main", "v2");
  rmSync(join(dir, "src/old"));
  git("commit", "-qam", "implementation");
  write("tests", "exercise v2");
  assert.deepEqual(reviewCandidatePaths(dir, base), {
    present: ["pre-existing", "src/main", "tests"],
    deleted: ["src/old"],
  });
  assert.deepEqual(reviewCandidatePaths(join(dir, "src"), base), { present: ["main"], deleted: ["old"] });
  assert.deepEqual(reviewCandidatePaths(dir, unborn!), { present: ["pre-existing", "src/main", "tests"], deleted: [] });
  assert.equal(reviewCandidatePaths(dir, "HEAD"), undefined);
});

test("a changed symlink cannot receive credit as a normal file read", { skip: process.platform === "win32" }, (t) => {
  const { dir, write, git } = checkout(t);
  write("original", "ok");
  symlinkSync("original", join(dir, "link"));
  git("add", ".");
  git("commit", "-qm", "before");
  const base = reviewCandidateBase(dir)!;
  assert.deepEqual(reviewCandidatePaths(dir, base), { present: [], deleted: [] });
  rmSync(join(dir, "link"));
  symlinkSync("/external-file", join(dir, "link"));
  assert.equal(reviewCandidatePaths(dir, base), undefined);
});
