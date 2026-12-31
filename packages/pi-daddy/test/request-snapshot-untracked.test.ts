/**
 * A request that starts in a repository with nothing tracked is still snapshotted (AGENTS.md decision of 2026-12-10).
 *
 * What forces it: on one of the owner's two machines, in four live benchmark runs (2026-12-08 and 2026-12-09), no
 * Standard session of a task that starts from an empty repository was asked for its sign-off by the delivered change:
 * 0 of 33 sessions, 23 of which delivered two files or 60 lines or more (one delivered 3 files and 453 lines). In
 * the tasks that start with files, 37 of 66 sessions of the same runs were asked, and on the other machine the
 * from-scratch tasks were asked too (21 of 36 sessions on 2026-12-06). The snapshot staged tracked changes with
 * `git add -u -- .`, and since Git 2.45 `add -u` fails when its pathspec matches no tracked file, which is every
 * repository with nothing tracked. Without a snapshot the request silently fell back to the 2026-12-02 rule.
 *
 * The second test models that Git with a wrapper on PATH, so the fault is covered here whatever Git the machine has;
 * the first runs against the machine's own Git. Nothing here was run against a real Git 2.45 or newer in the session
 * that wrote it: that is what CI and the owner's machine show.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { execFileSync } from "node:child_process";
import { chmod, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import type { AgentBeforeSettleEvent } from "@earendil-works/pi-coding-agent";
import { beginReviewedRequest, settleReviewedRequest, signoffFollowsDelivery } from "../extensions/final-review.ts";
import {
  beginRequestSnapshot,
  captureRequestSnapshot,
  captureWorkingTree,
  changeSinceSnapshot,
  snapshotFailedInRepository,
} from "../extensions/request-snapshot.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const boundary = { outcome: "completed", entries: [], continue: false } as unknown as AgentBeforeSettleEvent;
const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index}`).join("\n") + "\n";
const reviewer = {
  mayDelegate: true,
  maxDepth: 3,
  definitions: new Map([["review", { allowedTools: "read, grep, find, ls" }]]),
};
const owner = () => ({ depth: 0, ...reviewer }) as unknown as GrantsSession;

/** The benchmark's own start for a task with no starting files (benchmarks/ambition/tasks.mjs prepareWorkspace). */
async function emptyRepository(commit = true) {
  const cwd = await tempDir("snapshot-untracked-");
  const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "demo@example.invalid");
  git("config", "user.name", "Demo");
  git("add", ".");
  if (commit) git("-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "setup");
  return cwd;
}

/** Everything the fault took away, in one repository: the snapshot, the measured change and the hold it arms. */
async function snapshotMeasureAndHold(cwd: string, head: string) {
  const session = owner();
  const start = await beginRequestSnapshot(session, cwd);
  assert.ok(start, "a repository with nothing tracked is snapshotted");
  assert.equal(start.head, head);
  assert.equal(start.tree, EMPTY_TREE, "an empty working copy is the empty tree");
  assert.equal(snapshotFailedInRepository(session), false);
  beginReviewedRequest(session, cwd, start, "size");
  assert.equal(signoffFollowsDelivery(session), true, "so the verify review follows the delivered change");

  await writeFile(join(cwd, "cache.cjs"), lines(80));
  await writeFile(join(cwd, "cache.test.cjs"), lines(20));
  assert.deepEqual(changeSinceSnapshot(start, cwd), { files: 2, lines: 100 }, "new untracked files are the change");
  assert.notEqual(captureWorkingTree(cwd)?.tree, EMPTY_TREE);
  const hold = settleReviewedRequest(session, boundary);
  const content = String((hold?.entries?.at(-1) as { content?: unknown })?.content);
  assert.match(content, /this request changed 2 files \(100 lines added or removed\)/);
}

// Breaks if captureWorkingTree (extensions/request-snapshot.ts) again fails, or returns nothing, in a repository
// whose index is empty: one empty commit, or no commit at all.
test("a repository with nothing tracked: snapshot, measured change and the sign-off hold", async () => {
  await snapshotMeasureAndHold(await emptyRepository(), EMPTY_TREE);
  await snapshotMeasureAndHold(await emptyRepository(false), "unborn");
});

// Breaks if captureWorkingTree passes `add -u` a pathspec again (`git add -u -- .`): the wrapper answers as Git 2.45
// and newer do when that pathspec matches no tracked file, and the snapshot is lost.
test(
  "the same under a Git that refuses `add -u` with a pathspec matching nothing tracked (Git 2.45 and newer)",
  { skip: process.platform === "win32" && "the wrapper is a shell script" },
  async (t) => {
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const shim = await tempDir("git-2-45-");
    await writeFile(
      join(shim, "git"),
      [
        "#!/bin/sh",
        'if [ "$1" = "add" ] && [ "$2" = "-u" ] && [ "$#" -gt 2 ]; then',
        `  if [ -z "$("${real}" ls-files --cached | head -c 1)" ]; then`,
        "    echo \"error: pathspec '.' did not match any file(s) known to git\" >&2",
        "    exit 128",
        "  fi",
        "fi",
        `exec "${real}" "$@"`,
        "",
      ].join("\n"),
    );
    await chmod(join(shim, "git"), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${shim}${delimiter}${path ?? ""}`;
    t.after(() => {
      process.env.PATH = path;
    });
    // The wrapper is the Git in use, and it refuses what the old snapshot ran.
    const probe = await emptyRepository();
    assert.throws(() => execFileSync("git", ["add", "-u", "--", "."], { cwd: probe, stdio: "ignore" }));
    assert.ok(await captureRequestSnapshot(probe), "and the snapshot does not depend on that call");

    await snapshotMeasureAndHold(await emptyRepository(), EMPTY_TREE);
    await snapshotMeasureAndHold(await emptyRepository(false), "unborn");
  },
);

// Breaks if the repository around Pi's own profile (a home folder under Git) is staged into a snapshot for every
// request, if leaving that out is reported as a failed snapshot, or if one that tracks files here is left out as well.
test("a home folder under Git has no snapshot, and that is not a failure", async (t) => {
  const cwd = await emptyRepository();
  const saved = process.env.PI_CODING_AGENT_DIR;
  t.after(() => {
    if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = saved;
  });
  process.env.PI_CODING_AGENT_DIR = join(cwd, "profile", "agent");
  const session = owner();
  assert.equal(await beginRequestSnapshot(session, cwd), undefined);
  assert.equal(snapshotFailedInRepository(session), false);
  await writeFile(join(cwd, ".bashrc"), "# mine\n");
  execFileSync("git", ["add", ".bashrc"], { cwd });
  assert.ok(await beginRequestSnapshot(session, cwd));
});

// Breaks if a snapshot that fails inside a Git working copy is no longer told apart from a directory with no Git, so
// the health line cannot say that Standard fell back to its older review rule.
test("a snapshot that fails inside a repository is recorded as a failure; no repository is not", async (t) => {
  const outside = await tempDir("snapshot-no-git-");
  const session = owner();
  assert.equal(await beginRequestSnapshot(session, outside), undefined);
  assert.equal(snapshotFailedInRepository(session), false, "no repository: nothing failed");

  const cwd = await emptyRepository();
  // A Git that cannot write a tree: every `write-tree` fails, everything else is the machine's own Git.
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const shim = await tempDir("git-no-write-tree-");
  await writeFile(join(shim, "git"), `#!/bin/sh\nif [ "$1" = "write-tree" ]; then exit 128; fi\nexec "${real}" "$@"\n`);
  await chmod(join(shim, "git"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${shim}${delimiter}${path ?? ""}`;
  t.after(() => {
    process.env.PATH = path;
  });
  assert.equal(await beginRequestSnapshot(session, cwd), undefined);
  assert.equal(snapshotFailedInRepository(session), true, "a repository whose snapshot failed");
  process.env.PATH = path;
  assert.ok(await beginRequestSnapshot(session, cwd));
  assert.equal(snapshotFailedInRepository(session), false, "the next request's snapshot replaces the record");
});
