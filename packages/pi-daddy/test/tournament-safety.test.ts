/**
 * What a tournament may do to the person's own folder, and when it may not run: it writes the winner where it belongs
 * or not at all, and it stops when the person stops it. No model runs. Each test names the change that breaks it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { closeSync, constants, existsSync, openSync, readFileSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { createTaskDispatchController } from "../extensions/task-dispatch-controller.ts";
import { registerTournamentTools } from "../extensions/tournament.ts";
import { runPiCandidate } from "../extensions/tournament-candidate.ts";
import { applyWorktreeChanges } from "../src/executors/tournament-apply.ts";
import { runWorktreeTournament } from "../src/executors/worktree-tournament.ts";
import { standInForPi } from "./pi-fixture.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const windows = process.platform === "win32";
const gitIn = (repo: string, ...args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

async function makeRepo(files: Record<string, string> = { "page.txt": "plain\n" }) {
  const repo = await tempDir("safe-tournament-");
  gitIn(repo, "init", "-q");
  gitIn(repo, "config", "core.autocrlf", "false");
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(repo, name)), { recursive: true });
    await writeFile(join(repo, name), text);
  }
  gitIn(repo, "add", "-A");
  gitIn(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "init");
  return repo;
}

test("a tournament started in a subfolder sees the uncommitted work and writes the winner to the right place", async () => {
  // Breaks when: the paths that git names from the top of the repository are looked up in the folder Pi runs in. The
  // candidates then start without the person's work, and the winner goes to packages/app/packages/app.
  const repo = await makeRepo({ "packages/app/page.txt": "plain\n", "packages/app/notes.txt": "old\n" });
  await writeFile(join(repo, "packages/app/notes.txt"), "not committed\n");
  const outcome = await runWorktreeTournament({
    repoRoot: join(repo, "packages", "app"),
    task: "x",
    approaches: ["a"],
    runCandidate: async ({ worktree }) => {
      assert.equal(await readFile(join(worktree, "packages/app/notes.txt"), "utf8"), "not committed\n");
      await writeFile(join(worktree, "packages/app/page.txt"), "done\n");
      return { ok: true, summary: "" };
    },
  });
  assert.equal(outcome.applied, true, outcome.candidates[0]!.error);
  assert.equal(await readFile(join(repo, "packages/app/page.txt"), "utf8"), "done\n");
  assert.equal(
    gitIn(repo, "status", "--porcelain", "-uall"),
    " M packages/app/notes.txt\n M packages/app/page.txt\n",
    "and nothing is written anywhere else",
  );
});

test("a candidate does not start when the person stopped the tournament before", async (t) => {
  // Breaks when: runPiCandidate only listens for a stop that is still to come. A stop while the worktrees were made
  // then starts every candidate, and each works and is paid for until its time is over.
  const worktree = await tempDir("safe-tournament-stopped-");
  await standInForPi(t, await tempDir("safe-tournament-pi-"), `require("node:fs").writeFileSync("started.txt", "");\n`);
  const input = { task: "x", approach: "y", worktree, thinking: "low", timeoutMs: 30_000 };
  let calls = 0;
  const meter = () => (calls++, () => {});
  const stopped = await runPiCandidate({ ...input, meter, signal: AbortSignal.abort() });
  assert.deepEqual(stopped, { ok: false, summary: "", error: "candidate aborted" });
  assert.equal(existsSync(join(worktree, "started.txt")), false);
  assert.equal(calls, 0, "no usage is recorded for it");
  assert.equal((await runPiCandidate({ ...input, meter })).ok, true);
  assert.deepEqual([existsSync(join(worktree, "started.txt")), calls], [true, 1], "one that is not stopped starts");
});

test("a winner is not applied after the person stopped the tournament, and its patch is kept", async () => {
  // Breaks when: the stop is not looked at again before the winner is written into the person's folder.
  const repo = await makeRepo();
  const stop = new AbortController();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "x",
    approaches: ["a"],
    signal: stop.signal,
    runCandidate: async ({ worktree }) => {
      await writeFile(join(worktree, "page.txt"), "done\n");
      stop.abort();
      return { ok: true, summary: "" };
    },
  });
  assert.equal(outcome.applied, false);
  assert.match(outcome.rationale, /The tournament was stopped, so nothing was applied\./);
  assert.equal(gitIn(repo, "status", "--porcelain"), "");
  assert.match(await readFile(outcome.preservedPatches![0]!.patchPath, "utf8"), /^\+done$/m);
  await rm(outcome.preservedPatchesDir!, { recursive: true });
});

test("a file that the winner renamed is not left behind under its old name", async () => {
  // Breaks when: git names only the new file of a rename. The old one then stays in the person's folder.
  for (const committed of [false, true]) {
    const repo = await makeRepo({ "page.txt": "one\ntwo\nthree\n", "other.txt": "plain\n" });
    const outcome = await runWorktreeTournament({
      repoRoot: repo,
      task: "x",
      approaches: ["a"],
      runCandidate: async ({ worktree }) => {
        gitIn(worktree, "mv", "page.txt", "start.txt");
        if (committed)
          gitIn(worktree, "-c", "user.name=C", "-c", "user.email=c@example.invalid", "commit", "-q", "-m", "work");
        return { ok: true, summary: "" };
      },
    });
    assert.equal(outcome.applied, true, outcome.candidates[0]!.error);
    assert.deepEqual(outcome.candidates[0]!.changedFiles, ["page.txt", "start.txt"]);
    assert.equal(existsSync(join(repo, "page.txt")), false, "the old name is gone");
    assert.equal(await readFile(join(repo, "start.txt"), "utf8"), "one\ntwo\nthree\n");
  }
});

test("a file whose name the winner changed only in upper and lower case has its new name", async () => {
  // Breaks when: Windows finds the renamed file under its old name too, and it is written a second time under that one.
  const repo = await makeRepo({ "page.txt": "one\ntwo\nthree\n", "other.txt": "plain\n" });
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "x",
    approaches: ["a"],
    runCandidate: async ({ worktree }) => {
      gitIn(worktree, "mv", "page.txt", "Page.txt");
      await writeFile(join(worktree, "Page.txt"), "one\ntwo\nfour\n");
      return { ok: true, summary: "" };
    },
  });
  assert.equal(outcome.applied, true, outcome.candidates[0]!.error);
  assert.deepEqual(
    (await readdir(repo)).filter((name) => /page/i.test(name)),
    ["Page.txt"],
  );
  assert.equal(await readFile(join(repo, "Page.txt"), "utf8"), "one\ntwo\nfour\n");
});

test("the person's own file that no candidate saw is never replaced by one of the same name", async () => {
  // Breaks when: a candidate's new file counts as its work although the person has a file of that name, which was too
  // large to copy. Git has no copy of it. The same goes when the candidate commits its own.
  const repo = await makeRepo();
  await writeFile(join(repo, "dev.sqlite"), "MY DATA");
  await truncate(join(repo, "dev.sqlite"), 257 * 1024 * 1024);
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "x",
    approaches: ["leaves it", "commits it"],
    runCandidate: async ({ index, worktree }) => {
      await writeFile(join(worktree, "dev.sqlite"), "empty test database");
      await writeFile(join(worktree, "page.txt"), `done ${index}\n`);
      if (index) {
        gitIn(worktree, "add", "-A");
        gitIn(worktree, "-c", "user.name=C", "-c", "user.email=c@example.invalid", "commit", "-q", "-m", "work");
      }
      return { ok: true, summary: "" };
    },
  });
  assert.equal(outcome.applied, true);
  for (const candidate of outcome.candidates) {
    assert.deepEqual(candidate.changedFiles, ["page.txt"], candidate.approach);
    assert.deepEqual(candidate.leftOut, ["dev.sqlite"], candidate.approach);
  }
  assert.match(await readFile(join(repo, "page.txt"), "utf8"), /^done/);
  assert.equal((await stat(join(repo, "dev.sqlite"))).size, 257 * 1024 * 1024);
});

/** Makes a file unreadable for a copy, as a full disk makes one impossible, and returns what ends that. */
async function lock(path: string): Promise<() => unknown> {
  if (!windows) {
    await chmod(path, 0);
    return () => chmod(path, 0o600);
  }
  // Opened for this handle alone (libuv's UV_FS_O_EXLOCK).
  const handle = openSync(path, constants.O_RDWR | 0x10000000);
  return () => closeSync(handle);
}

test(
  "when a file of the winner cannot be copied, the person's folder stays as it was",
  { skip: process.getuid?.() === 0 ? "root reads every file" : false },
  async () => {
    // Breaks when: any failed copy passes for a file the candidate deleted. On a full disk the person's file, with its
    // uncommitted work, was deleted, and the result said "applied". Or when the files before it are written already.
    // On Windows also when a file that some program has open, or that is read-only, stops the winner.
    const files = ["a.txt", "b.txt", "gone.txt"];
    const project = await makeRepo(Object.fromEntries(files.map((name) => [name, "mine\n"])));
    const worktree = await tempDir("safe-tournament-winner-");
    const start = { commit: "HEAD", uncommitted: new Map<string, Buffer>() };
    const names = async () => (await readdir(project)).filter((name) => name !== ".git").sort();
    for (const name of ["a.txt", "b.txt"]) await writeFile(join(worktree, name), "winner\n");
    const unlock = await lock(join(worktree, "b.txt"));
    try {
      await assert.rejects(
        applyWorktreeChanges(project, worktree, files, start),
        /^Error: The winner could not be written into your folder, and nothing there was changed \(E\w+: /,
      );
    } finally {
      await unlock();
    }
    assert.deepEqual(await names(), files);
    for (const name of files) assert.equal(await readFile(join(project, name), "utf8"), "mine\n", name);
    const reader = openSync(join(project, "a.txt"), "r");
    await chmod(join(project, "b.txt"), 0o444);
    try {
      assert.equal(await applyWorktreeChanges(project, worktree, files, start), true);
    } finally {
      closeSync(reader);
    }
    assert.deepEqual(await names(), ["a.txt", "b.txt"], "what the winner deleted is deleted");
    for (const name of ["a.txt", "b.txt"]) assert.equal(await readFile(join(project, name), "utf8"), "winner\n");

    // The person has a folder where the winner has a file.
    gitIn(project, "checkout", "-q", "--", ".");
    await rm(join(project, "b.txt"));
    await mkdir(join(project, "b.txt/kept"), { recursive: true });
    await assert.rejects(
      applyWorktreeChanges(project, worktree, files, start),
      /^Error: The winner could not be written into your folder, and nothing there was changed \(these .*: b\.txt\)\.$/,
    );
    assert.deepEqual(await names(), files, "no copy is left behind");
  },
);

test("a winner that cannot be written is not called applied, and its patch is kept", async () => {
  // Breaks when: a failed write is passed over. The winner's worktree is deleted, so its work would be lost.
  const repo = await makeRepo();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "x",
    approaches: ["a"],
    runCandidate: async ({ worktree }) => {
      await writeFile(join(worktree, "page.txt"), "done\n");
      await mkdir(join(worktree, "pages"));
      await writeFile(join(worktree, "pages/one.txt"), "one\n");
      // The person makes a file where the winner needs a folder.
      await writeFile(join(repo, "pages"), "mine\n");
      return { ok: true, summary: "" };
    },
  });
  assert.equal(outcome.applied, false);
  assert.equal(outcome.needsDecision, true);
  assert.match(outcome.rationale, /The winner could not be written into your folder, and nothing there was changed/);
  assert.equal(await readFile(join(repo, "page.txt"), "utf8"), "plain\n");
  assert.equal(await readFile(join(repo, "pages"), "utf8"), "mine\n");
  assert.match(await readFile(outcome.preservedPatches![0]!.patchPath, "utf8"), /^\+done$/m);
  await rm(outcome.preservedPatchesDir!, { recursive: true });
});

test("a tournament starts only where a sub-agent that changes files may start", async (t) => {
  // Breaks when: delegate_tournament does not ask the task control. The person cancelled the task, `delegate` and
  // `bash` were refused, and a tournament still paid for its candidates and changed the project.
  const repo = await makeRepo();
  const log = join(await tempDir("safe-tournament-log-"), "started");
  await standInForPi(
    t,
    await tempDir("safe-tournament-pi-"),
    `const { appendFileSync } = require("node:fs");\n` +
      `appendFileSync(${JSON.stringify(log)}, "x");\nappendFileSync("page.txt", "by a candidate\\n");\n`,
  );
  const agent = await tempDir("safe-tournament-agent-");
  const saved = process.env.PI_CODING_AGENT_DIR;
  t.after(() =>
    saved === undefined ? delete process.env.PI_CODING_AGENT_DIR : (process.env.PI_CODING_AGENT_DIR = saved),
  );
  process.env.PI_CODING_AGENT_DIR = agent;
  const bus = new EventEmitter();
  let known = true;
  bus.on("pi.task-history.v1.scope", (request) =>
    known
      ? request.accept({ projectId: "p", taskId: "t", revision: 1, assertCurrent: async () => {} })
      : request.unavailable(),
  );
  const events = { emit: bus.emit.bind(bus), on: (name: string, listener: () => void) => void bus.on(name, listener) };
  const host = { cwd: repo, sessionId: "s" };
  const taskDispatch = createTaskDispatchController(
    events as never,
    () => host,
    () => agent,
  );
  const change = async (action: "pause" | "cancel" | "resume") => {
    const { revision } = (await taskDispatch.snapshot())!;
    const expected = { projectId: "p", taskId: "t", selectionRevision: 1, revision };
    await taskDispatch.change({ action, expected }, () => {});
  };
  const tools = new Map<string, any>();
  const session = { mayDelegate: true, ownGrant: ["tool:*"], autoMode: { read: async () => ({ enabled: true }) } };
  const pi = { registerTool: (tool: any) => tools.set(tool.name, tool), appendEntry() {} };
  registerTournamentTools(pi as never, { ...session, taskDispatch } as never);
  const run = () =>
    tools
      .get("delegate_tournament")
      .execute("call", { task: "x", approaches: ["a", "b"] }, undefined, undefined, { cwd: repo });

  for (const action of ["pause", "cancel"] as const) {
    await change(action);
    await assert.rejects(run(), /^Error: Task dispatch is stopped\. Inspect task controls before resuming\.$/, action);
    await change("resume");
  }
  known = false;
  await assert.rejects(run(), /^Error: This folder has no task that Daddy knows .* but not change files\./);
  assert.equal(existsSync(log), false, "no candidate started");
  assert.equal(gitIn(repo, "status", "--porcelain"), "");
  known = true;
  assert.equal((await run()).details.applied, true, "an open task");
  assert.equal(readFileSync(log, "utf8"), "xx");
  assert.equal(await readFile(join(repo, "page.txt"), "utf8"), "plain\nby a candidate\n");
});
