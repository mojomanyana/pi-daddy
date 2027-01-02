import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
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

// Breaks if files are compared as they lie on the disk alone: with core.autocrlf, the usual choice on Windows, or with
// .gitattributes Git keeps other line ends than the disk, and a review then had to read every text file of a project.
test("where Git converts line ends, only the files that really changed are changed", (t) => {
  const { dir, git, write } = checkout(t);
  mkdirSync(join(dir, "src"));
  git("config", "core.autocrlf", "false");
  write("kept-crlf.txt", "stored\r\nwith both\r\n");
  git("add", ".");
  git("commit", "-qm", "before the conversion was switched on");
  git("config", "core.autocrlf", "true");
  const tricky = process.platform === "win32" ? "src/\u0161uma 1.txt" : 'src/"\u0161uma\\1\n.txt';
  write(".gitattributes", "*.sh text eol=lf\r\n*.bat text eol=crlf\r\n*.dat -text\r\n");
  const texts = [
    "same.txt",
    "edited.txt",
    "gone.txt",
    "old-name.txt",
    "ends.txt",
    "src/same.txt",
    "src/edited.txt",
    tricky,
  ];
  for (const name of texts) write(name, `${name}\r\nsecond line\r\n`);
  for (const name of ["mixed.txt", "mixed-edited.txt"]) write(name, `${name}\r\nsecond line\nthird\r\n`);
  for (const name of ["run.sh", "run-edited.sh"]) write(name, "one\ntwo\n");
  for (const name of ["run.bat", "raw.dat", "raw-edited.dat"]) write(name, "one\r\ntwo\r\n");
  git("add", ".");
  git("commit", "-qm", "seed");
  const base = reviewCandidateBase(dir)!;
  assert.deepEqual(reviewCandidatePaths(dir, base), { present: [], deleted: [] });

  for (const name of ["edited.txt", "src/edited.txt"]) write(name, `${name}\r\nanother line\r\n`);
  write("mixed-edited.txt", "mixed-edited.txt\r\nsecond line\nfourth\r\n");
  write("ends.txt", "ends.txt\nsecond line\n"); // Git stores the same.
  write("run-edited.sh", "one\nthree\n");
  write("raw-edited.dat", "one\ntwo\n"); // Never converted, so the line ends are the change.
  write("new.txt", "new\r\n");
  rmSync(join(dir, "gone.txt"));
  renameSync(join(dir, "old-name.txt"), join(dir, "new-name.txt"));
  const changed = {
    present: ["edited.txt", "mixed-edited.txt", "new-name.txt", "new.txt", "raw-edited.dat", "run-edited.sh"],
    deleted: ["gone.txt", "old-name.txt"],
  };
  const all = { ...changed, present: [...changed.present, "src/edited.txt"] };
  assert.deepEqual(reviewCandidatePaths(dir, base), all);
  assert.deepEqual(reviewCandidatePaths(join(dir, "src"), base), { present: ["edited.txt"], deleted: [] });
  git("add", ".");
  assert.deepEqual(reviewCandidatePaths(dir, base), all, "staged");
  git("commit", "-qm", "delivery");
  assert.deepEqual(reviewCandidatePaths(dir, base), all, "committed");
  assert.deepEqual(reviewCandidatePaths(dir, reviewCandidateBase(dir)!), { present: [], deleted: [] });
  git("config", "core.autocrlf", "false");
  write("ends.txt", "ends.txt\nsecond line\n");
  write("same.txt", "same.txt\r\nsecond line\r\n");
  assert.ok(reviewCandidatePaths(dir, base)!.present.includes("same.txt"), "without a conversion CRLF is a change");
  assert.ok(!reviewCandidatePaths(dir, base)!.present.includes("ends.txt"));

  // A filter that is not installed leaves Git without an answer: what lies on the disk decides.
  git("config", "core.autocrlf", "true");
  git("config", "filter.missing.clean", "exit 1");
  git("config", "filter.missing.required", "true");
  write(".gitattributes", "edited.txt filter=missing\n");
  assert.ok(reviewCandidatePaths(dir, base)!.present.includes("edited.txt"));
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

// Breaks if the look at a checkout asks for the real place of a folder again for every file in it. On Windows that
// was two thirds of the time: about 15,000 files used up the ten seconds, and the delivery ended BLOCKED.
test("the folders of a large checkout are looked up once in each pass, not once for each file", (t) => {
  const { dir, write, id } = checkout(t);
  mkdirSync(join(dir, "src"));
  for (let i = 0; i < 150; i++) write(`src/${i}.ts`, String(i));
  const asked = t.mock.method(fs, "realpathSync");
  syncBuiltinESMExports();
  try {
    assert.ok(id());
  } finally {
    asked.mock.restore();
    syncBuiltinESMExports();
  }
  assert.ok(asked.mock.callCount() < 20, `${asked.mock.callCount()} times for 150 files in one folder`);
});

// Breaks if files are read through a folder that a link has taken the place of, or if the refusal does not say why.
test("a folder that became a link is not looked through", (t) => {
  const { dir, git, write, id } = checkout(t);
  mkdirSync(join(dir, "src"));
  for (const name of ["a", "b", "c"]) write(`src/${name}`, name);
  git("add", ".");
  assert.ok(id());
  renameSync(join(dir, "src"), join(dir, "elsewhere"));
  symlinkSync(join(dir, "elsewhere"), join(dir, "src"), "junction");
  const reasons: string[] = [];
  assert.equal(
    reviewCandidateIdentity(dir, (why) => reasons.push(why)),
    undefined,
  );
  assert.deepEqual(reasons, ["the folder of src/a is reached through a link"]);
});

// Breaks if a checkout that is too large to look through is refused without its size, the limit and what helps.
test("a checkout that cannot be looked through in time, or is too large, says so with its size", (t) => {
  const { dir, git, write } = checkout(t);
  const why = () => {
    const reasons: string[] = [];
    assert.equal(
      reviewCandidateIdentity(dir, (reason) => reasons.push(reason)),
      undefined,
    );
    return reasons;
  };
  for (const name of ["a", "b", "c"]) write(name, name);
  // The clock jumps over the ten seconds when the first file is opened.
  const start = Date.now();
  const opened = t.mock.method(fs, "openSync");
  const clock = t.mock.method(Date, "now", () => start + (opened.mock.callCount() ? 11_000 : 0));
  syncBuiltinESMExports();
  try {
    assert.deepEqual(why(), [
      "Daddy could not look through its 3 files in 10 seconds; name what does not belong to the project in .gitignore",
    ]);
  } finally {
    clock.mock.restore();
    opened.mock.restore();
    syncBuiltinESMExports();
  }
  mkdirSync(join(dir, "foreign"));
  git("-C", join(dir, "foreign"), "init", "-q");
  assert.deepEqual(why(), ["foreign/ is a repository of its own or no ordinary file"]);
  rmSync(join(dir, "foreign"), { recursive: true });
  rmSync(join(dir, ".git"), { recursive: true });
  write(".git", "not the place of a repository");
  assert.deepEqual(why(), ["Git could not list its files"]);
});
