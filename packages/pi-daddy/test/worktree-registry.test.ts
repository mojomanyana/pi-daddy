/** Unit tests for the per-repository turn that `git worktree add`, `remove` and `prune` take. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { after, test } from "node:test";
import {
  createDetachedWorktree,
  inWorktreeRegistry,
  removeDetachedWorktree,
} from "../src/executors/worktree-tournament.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const gitIn = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

async function makeRepo() {
  const dir = await tempDir("wt-registry-");
  gitIn(dir, "init", "-q");
  await writeFile(join(dir, "page.txt"), "plain\n");
  gitIn(dir, "add", "-A");
  gitIn(dir, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "init");
  return dir;
}

const worktreeCount = (repo: string) => gitIn(repo, "worktree", "list").trim().split(/\r?\n/).length;

test("registry commands for one repository take turns in order, and a failed one does not block the next", async () => {
  // Breaks when: inWorktreeRegistry starts `run` at once instead of after the previous turn settles, or chains
  // only on success (`.then(run)`), which would skip every turn queued behind a rejection.
  const repo = await tempDir("wt-registry-turns-");
  const events: string[] = [];
  let running = 0;
  let most = 0;
  const step = (name: string, fail = false) =>
    inWorktreeRegistry(repo, async () => {
      most = Math.max(most, ++running);
      events.push(`start ${name}`);
      await sleep(20);
      events.push(`end ${name}`);
      running--;
      if (fail) throw new Error(`${name} failed`);
      return name;
    });
  const settled = await Promise.allSettled([step("a"), step("b", true), step("c")]);
  assert.equal(most, 1);
  assert.deepEqual(events, ["start a", "end a", "start b", "end b", "start c", "end c"]);
  assert.deepEqual(
    settled.map((s) => (s.status === "fulfilled" ? s.value : (s.reason as Error).message)),
    ["a", "b failed", "c"],
  );
});

test("different repositories do not wait for each other", async () => {
  // Breaks when: the turn is keyed on one shared value instead of the repository root, which would make every
  // tournament in the process queue behind every other.
  const first = await tempDir("wt-registry-one-");
  const second = await tempDir("wt-registry-two-");
  let release = () => {};
  const held = inWorktreeRegistry(first, () => new Promise<void>((done) => (release = done)));
  assert.equal(await inWorktreeRegistry(second, async () => "ran"), "ran");
  release();
  await held;
});

test("adding and removing a worktree wait for the repository's turn", async () => {
  // Breaks when: createDetachedWorktree or removeDetachedWorktree calls git outside inWorktreeRegistry. The add
  // would then finish while the turn is held, and the count below would be 2 before the release.
  const repo = await makeRepo();
  let release = () => {};
  const held = inWorktreeRegistry(repo, () => new Promise<void>((done) => (release = done)));
  const adding = createDetachedWorktree(repo, "registry-held");
  await sleep(400);
  assert.equal(worktreeCount(repo), 1);
  release();
  await held;
  const worktree = await adding;
  assert.equal(worktreeCount(repo), 2);
  assert.equal(existsSync(join(worktree, "page.txt")), true);

  let releaseAgain = () => {};
  const heldAgain = inWorktreeRegistry(repo, () => new Promise<void>((done) => (releaseAgain = done)));
  const removing = removeDetachedWorktree(repo, worktree);
  await sleep(400);
  assert.equal(worktreeCount(repo), 2);
  releaseAgain();
  await heldAgain;
  await removing;
  assert.equal(worktreeCount(repo), 1);
  assert.equal(existsSync(worktree), false);
});

test("six worktrees added at once on one repository all exist, round after round", async () => {
  // Breaks when: the add runs outside inWorktreeRegistry. Concurrent `git worktree add` on one repository then
  // fails now and then with "failed to read .git/worktrees/wt1/commondir". That failure is intermittent (about
  // one explore run in ten on the machine where it was measured), so this test can pass without the turn; the
  // test above is the one that fails every time.
  const repo = await makeRepo();
  for (let round = 0; round < 5; round++) {
    const added = await Promise.allSettled(
      Array.from({ length: 6 }, (_, index) => createDetachedWorktree(repo, `registry-round-${index}`)),
    );
    const failures = added.flatMap((a) => (a.status === "rejected" ? [String(a.reason).slice(0, 200)] : []));
    assert.deepEqual(failures, [], `round ${round}`);
    assert.equal(worktreeCount(repo), 7);
    await Promise.all(added.map((a) => (a.status === "fulfilled" ? removeDetachedWorktree(repo, a.value) : undefined)));
    assert.equal(worktreeCount(repo), 1);
  }
});

test("a worktree that cannot be added leaves no temporary directory behind", async () => {
  // Breaks when: createDetachedWorktree stops removing its mkdtemp directory after a failed `git worktree add`.
  // The directory then stays in the temp root, which is what the explore tests' leftover check reported.
  const repo = await makeRepo();
  const label = `registry-missing-${process.pid}`;
  await assert.rejects(createDetachedWorktree(repo, label, undefined, "no-such-ref"));
  const left = (await readdir(tmpdir())).filter((name) => name.startsWith(`pi-daddy-wt-${label}-`));
  assert.deepEqual(left, []);
  assert.equal(worktreeCount(repo), 1);
});
