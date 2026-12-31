/**
 * Explore runs of the worktree tournament: several directions for one request, none applied, a person chooses.
 *
 * The executor cases use a fake `runCandidate`, so no model runs. The last case drives the `delegate_tournament`
 * tool with an inert `pi` stand-in. Each test names the production change that makes it fail.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { after, before, test } from "node:test";
import { registerTournamentTools } from "../extensions/tournament.ts";
import {
  checkExploreRequest,
  MAX_CONCURRENT_CANDIDATES,
  MAX_EXPLORE_CANDIDATES,
} from "../src/executors/tournament-explore.ts";
import { runWorktreeTournament, type TournamentOptions } from "../src/executors/worktree-tournament.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const posix = process.platform !== "win32";

// A tournament writes its worktrees, preserved patches and scratch files under the system temporary directory.
// This file works in one of its own, so "nothing is left behind" can be checked and all of it is removed.
let sandbox = "";
const TEMP_KEYS = ["TMPDIR", "TMP", "TEMP"] as const;
const savedTemp = TEMP_KEYS.map((key) => process.env[key]);
before(async () => {
  sandbox = await tempDir("explore-tmp-");
  for (const key of TEMP_KEYS) process.env[key] = sandbox;
});
after(() => {
  TEMP_KEYS.forEach((key, index) => {
    if (savedTemp[index] === undefined) delete process.env[key];
    else process.env[key] = savedTemp[index];
  });
});

const gitIn = (repo: string, ...args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const SCORE_COMMAND = { command: "node bench/score.mjs", better: "lower", protect: ["bench"] } as const;

/** A page to redesign, a verifier that fails when `broken.txt` exists, and a score that is whatever `speed.txt` says. */
async function makeRepo() {
  const repo = await tempDir("explore-repo-");
  gitIn(repo, "init", "-q");
  await mkdir(join(repo, "bench"));
  await writeFile(join(repo, "page.txt"), "plain\n");
  await writeFile(join(repo, "notes.txt"), "committed notes\n");
  await writeFile(join(repo, "logo.bin"), Buffer.from([0, 1, 2, 3, 250, 251]));
  await writeFile(join(repo, "speed.txt"), "250\n");
  await writeFile(
    join(repo, "check.mjs"),
    'import { existsSync } from "node:fs";\nif (existsSync("broken.txt")) process.exit(1);\n',
  );
  await writeFile(
    join(repo, "bench", "score.mjs"),
    'import { readFileSync } from "node:fs";\nconsole.log(readFileSync("speed.txt", "utf8").trim());\n',
  );
  gitIn(repo, "add", "-A");
  gitIn(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "init");
  return repo;
}

type Plan = string | ((worktree: string) => Promise<unknown>);

/** One candidate per plan: a string becomes the page, a function does what it likes in the worktree. */
function directions(plans: Plan[], started: string[] = []): Pick<TournamentOptions, "approaches" | "runCandidate"> {
  return {
    approaches: plans.map((_, index) => `direction ${index + 1}`),
    runCandidate: async ({ index, worktree }) => {
      started.push(worktree);
      const plan = plans[index];
      if (typeof plan === "string") await writeFile(join(worktree, "page.txt"), `${plan}\n`);
      else await plan(worktree);
      return { ok: true, summary: `built direction ${index + 1}` };
    },
  };
}

const worktreeCount = (repo: string) => gitIn(repo, "worktree", "list").trim().split(/\r?\n/).length;
const leftBehind = async () => (await readdir(sandbox)).filter((name) => /^pi-daddy-(explore|wt)-/.test(name));

test("an explore run applies nothing with Auto on, asks no judge and names no winner", async () => {
  // Breaks when: the explore branch in runWorktreeTournament is removed or moved below the judge and apply steps.
  // Three verified candidates would then go to the judge and its pick would be copied into the checkout.
  const repo = await makeRepo();
  let judged = 0;
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    explore: true,
    ...directions(["cards", "one long column", "a table"]),
    verifyCommand: "node check.mjs",
    autoApplyAllowed: true,
    judgeWinner: async (passing) => {
      judged += 1;
      return { winnerIndex: passing[0].index, rationale: "picked by the judge" };
    },
  });
  assert.deepEqual(
    outcome.candidates.map((c) => [c.approach, c.summary, c.verifyPassed, c.changedFiles]),
    [1, 2, 3].map((n) => [`direction ${n}`, `built direction ${n}`, true, ["page.txt"]]),
  );
  assert.equal(judged, 0);
  assert.equal(outcome.winnerIndex, null);
  assert.equal(outcome.applied, false);
  assert.equal(outcome.explore, true);
  assert.equal(outcome.needsDecision, true);
  assert.match(
    outcome.rationale,
    /^Explore: no winner was chosen and nothing was applied\. 3 of 3 candidates have a preserved patch\./,
  );
  assert.match(outcome.rationale, /apply it from the repository root with: git apply <its patch>\./);
  assert.match(outcome.rationale, /call again with explore: true and moreLike set to its patch\.$/);
  assert.equal(await readFile(join(repo, "page.txt"), "utf8"), "plain\n");
  assert.equal(gitIn(repo, "status", "--porcelain"), "", "the checkout is exactly as it was");
  assert.equal(worktreeCount(repo), 1);
});

test("explore with applyWinner true, and moreLike without explore, are refused before any candidate starts", async () => {
  // Breaks when: checkExploreRequest stops refusing applyWinner: true, so an instruction to apply is silently
  // dropped, or accepts moreLike on a normal tournament, whose winner would be applied without the seed.
  const repo = await makeRepo();
  const started: string[] = [];
  const run = (extra: Partial<TournamentOptions>) =>
    runWorktreeTournament({
      repoRoot: repo,
      task: "Redesign the page",
      ...directions(["cards", "table"], started),
      ...extra,
    });
  await assert.rejects(
    run({ explore: true, applyWinner: true }),
    /^Error: Tournament refused: explore applies nothing, so applyWinner cannot be true with it\. Remove applyWinner to compare directions, or remove explore to have a winner applied\.$/,
  );
  await assert.rejects(
    run({ moreLike: join(sandbox, "pi-daddy-tournament-patches-x", "candidate-1.patch") }),
    /^Error: Tournament refused: moreLike is used only with explore: true\. Add explore: true, or remove moreLike\.$/,
  );
  assert.deepEqual(started, []);
  assert.equal(worktreeCount(repo), 1);
  // applyWinner: false asks for the same thing explore already means, and is accepted.
  const outcome = await run({ explore: true, applyWinner: false });
  assert.equal(outcome.explore, true);
  assert.equal(outcome.applied, false);
});

test("explore takes two to six stated, different approaches and substitutes or drops none", async () => {
  // Breaks when: checkExploreRequest falls back to default approaches, cuts a long list the way a normal
  // tournament's slice(0, 3) does, or MAX_EXPLORE_CANDIDATES is raised.
  const repo = await makeRepo();
  let started = 0;
  const seven = Array.from({ length: 7 }, (_, index) => `direction ${index + 1}`);
  const refused: Array<[string[], RegExp]> = [
    [
      [],
      /^Error: Tournament refused: explore needs approaches: 2 to 6 directions for the same request, each written out\. 0 were given\. Write each as a different method, not a code style\.$/,
    ],
    [["only one"], /explore needs approaches: 2 to 6 directions .* 1 were given\./],
    [["cards", "   "], /explore needs approaches: 2 to 6 directions/],
    [seven, /explore needs approaches: 2 to 6 directions .* 7 were given\./],
    [
      ["Cards  layout", "a table", "cards layout"],
      /explore approaches 1 and 3 are the same\. Give each a different direction\.$/,
    ],
  ];
  for (const [approaches, reason] of refused) {
    await assert.rejects(
      runWorktreeTournament({
        repoRoot: repo,
        task: "Redesign the page",
        explore: true,
        approaches,
        runCandidate: async () => {
          started += 1;
          return { ok: true, summary: "" };
        },
      }),
      reason,
    );
  }
  assert.equal(started, 0);
  assert.equal(worktreeCount(repo), 1);
  assert.equal(MAX_EXPLORE_CANDIDATES, 6);
  assert.deepEqual(checkExploreRequest({ explore: true, approaches: [" cards ", "a table"] }), ["cards", "a table"]);
  assert.equal(checkExploreRequest({ approaches: [] }), undefined, "a normal tournament is not checked here");
});

/**
 * Candidates that each wait until `together` of them are inside `runCandidate` at once, then a little longer so
 * that one more would be seen if it were allowed to start. Reports the most that were ever inside together.
 * A candidate that waits ten seconds for company goes on alone, so a limit that is too low fails the count
 * instead of hanging the suite.
 */
function crowd(together: number) {
  let inside = 0;
  let most = 0;
  let waiting: Array<() => void> = [];
  const runCandidate: TournamentOptions["runCandidate"] = async ({ index, worktree }) => {
    inside += 1;
    most = Math.max(most, inside);
    await writeFile(join(worktree, "page.txt"), `direction ${index + 1}\n`);
    await new Promise<void>((release) => {
      const alone = setTimeout(release, 10_000);
      waiting.push(() => {
        clearTimeout(alone);
        release();
      });
      if (inside < together) return;
      const ready = waiting;
      waiting = [];
      setTimeout(() => ready.forEach((go) => go()), 600);
    });
    inside -= 1;
    return { ok: true, summary: `built direction ${index + 1}` };
  };
  return { runCandidate, most: () => most };
}

test("six explore candidates all run, and never more than three at once", async () => {
  // Breaks when: runWorktreeTournament starts every approach at once again (Promise.all over the approaches), or
  // MAX_CONCURRENT_CANDIDATES is raised above what a normal tournament starts. Six would then be inside together.
  const repo = await makeRepo();
  const six = crowd(3);
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    explore: true,
    approaches: Array.from({ length: 6 }, (_, index) => `direction ${index + 1}`),
    runCandidate: six.runCandidate,
  });
  assert.equal(MAX_CONCURRENT_CANDIDATES, 3);
  assert.equal(six.most(), 3, "three ran together, and a fourth waited for a free place");
  assert.deepEqual(
    outcome.candidates.map((c) => [c.index, c.ok, existsSync(c.patch ?? "")]),
    [0, 1, 2, 3, 4, 5].map((index) => [index, true, true]),
  );

  // The other side of the same bound: a normal tournament's three candidates still all start together. Were
  // they queued behind a lower limit, the third would not arrive while the first two are inside.
  const three = crowd(3);
  const normal = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    approaches: ["direction 1", "direction 2", "direction 3"],
    applyWinner: false,
    runCandidate: three.runCandidate,
  });
  assert.equal(three.most(), 3);
  assert.equal(normal.candidates.length, 3);
});

test("every finished candidate's patch is preserved whole and applies to the checkout with git apply", async () => {
  // Breaks when: finish() preserves without the complete patches, so no candidate carries a patch reference, or
  // preserveCompletedCandidates writes the shortened diff in their place. In that diff a new file is an excerpt
  // without a hunk and a binary change is one line of text, so `git apply` refuses it or leaves those files out.
  // Also breaks when capture() stages the whole worktree instead of the reported files: the patch would then
  // bring files the result never listed.
  const repo = await makeRepo();
  // An uncommitted edit and an untracked file in the checkout: the candidates start from both.
  await writeFile(join(repo, "page.txt"), "plain, edited by hand\n");
  await writeFile(join(repo, "todo.txt"), "untracked\n");
  const picture = Buffer.from([9, 0, 8, 0, 7, 255, 254]);
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    explore: true,
    verifyCommand: "node check.mjs",
    ...directions([
      async (worktree) => {
        await writeFile(join(worktree, "page.txt"), "plain, edited by hand\nas cards\n");
        await mkdir(join(worktree, "site"));
        await writeFile(join(worktree, "site", "new page.txt"), "a new file\n");
        await writeFile(join(worktree, "logo.bin"), picture);
        await writeFile(join(worktree, "todo.txt"), "untracked, then done\n");
        // Left behind by the candidate and not counted as a change by any tournament.
        await writeFile(join(worktree, "run.log"), "noise\n");
        gitIn(worktree, "rm", "-q", "notes.txt");
      },
      async () => {},
      async (worktree) => {
        await writeFile(join(worktree, "page.txt"), "as a table\n");
        await writeFile(join(worktree, "broken.txt"), "");
      },
    ]),
  });
  const [cards, nothing, table] = outcome.candidates;
  assert.deepEqual(cards.changedFiles, ["logo.bin", "notes.txt", "page.txt", "site/new page.txt", "todo.txt"]);
  assert.equal(nothing.patch, undefined, "a candidate that changed nothing has nothing to preserve");
  assert.equal(table.verifyPassed, false);
  assert.ok(table.patch, "a candidate that failed verification is still preserved for the person to see");
  assert.deepEqual(
    outcome.preservedPatches?.map((p) => [p.candidateIndex, p.exact, p.patchPath]),
    [
      [0, true, cards.patch],
      [2, true, table.patch],
    ],
  );
  assert.equal(cards.patch, join(outcome.preservedPatchesDir!, "candidate-1.patch"));
  const evidence = JSON.parse(await readFile(outcome.preservedPatches![0].evidencePath, "utf8"));
  assert.deepEqual(
    [evidence.explore, evidence.exactPatch, evidence.summary, evidence.verifyPassed],
    [true, true, "built direction 1", true],
  );
  assert.equal(await readFile(join(repo, "page.txt"), "utf8"), "plain, edited by hand\n", "nothing was applied");

  // The person chooses the first candidate. Its reference resolves and brings every kind of change with it.
  gitIn(repo, "apply", cards.patch!);
  assert.equal(await readFile(join(repo, "page.txt"), "utf8"), "plain, edited by hand\nas cards\n");
  assert.equal(await readFile(join(repo, "site", "new page.txt"), "utf8"), "a new file\n");
  assert.deepEqual(await readFile(join(repo, "logo.bin")), picture);
  assert.equal(await readFile(join(repo, "todo.txt"), "utf8"), "untracked, then done\n");
  assert.equal(existsSync(join(repo, "notes.txt")), false);
  assert.equal(existsSync(join(repo, "run.log")), false, "the patch holds the reported files and no others");
});

test("a candidate that only added a file that is not text is preserved all the same", async () => {
  // Breaks when: preserveCompletedCandidates keeps only candidates whose changes can be shown as text. A direction
  // that added one image would then have no patch to choose.
  const repo = await makeRepo();
  const hero = randomBytes(40 * 1024);
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    explore: true,
    ...directions(["cards", (worktree) => writeFile(join(worktree, "hero.bin"), hero)]),
  });
  const image = outcome.candidates[1];
  assert.deepEqual(
    [image.diff, image.changedFiles],
    ["(new file b/hero.bin: 40960 bytes, not text, so it is not shown here)", ["hero.bin"]],
  );
  gitIn(repo, "apply", image.patch!);
  assert.deepEqual(await readFile(join(repo, "hero.bin")), hero);
});

test("a candidate whose patch is too large to keep says so and cannot be a starting point", async () => {
  // Breaks when: capture() lets a failed patch pass in silence, or the text that is kept in its place is marked
  // complete. The result would then offer a reference that applies only part of the candidate.
  const repo = await makeRepo();
  const explore = (plans: Plan[], moreLike?: string) =>
    runWorktreeTournament({
      repoRoot: repo,
      task: "Redesign the page",
      explore: true,
      ...(moreLike === undefined ? {} : { moreLike }),
      ...directions(plans),
    });
  const outcome = await explore([
    "cards",
    async (worktree) => {
      await writeFile(join(worktree, "page.txt"), "a film\n");
      await writeFile(join(worktree, "film.bin"), randomBytes(55 * 1024 * 1024));
    },
  ]);
  const film = outcome.candidates[1];
  assert.deepEqual(film.changedFiles, ["film.bin", "page.txt"]);
  assert.equal(film.patch, undefined);
  assert.equal(film.patchProblem, "The patch is larger than 64 MiB, so no complete patch was preserved.");
  assert.match(outcome.rationale, /1 of 2 candidates have a preserved patch\./);
  const kept = outcome.preservedPatches![1];
  assert.equal("exact" in kept, false);
  assert.equal(JSON.parse(await readFile(kept.evidencePath, "utf8")).exactPatch, false);
  await assert.rejects(
    explore(["cards", "a table"], kept.patchPath),
    /^Error: Tournament refused: moreLike ".*candidate-2\.patch" is not a complete patch from an explore run, so it cannot be a starting point\./,
  );
});

test("more like this one: new candidates start from the checkout plus the named candidate's patch", async () => {
  // Breaks when: executeOne stops calling exploring.seed(worktree). The new candidates would then start from the
  // checkout alone and the liked direction would be gone.
  const repo = await makeRepo();
  await writeFile(join(repo, "notes.txt"), "notes, edited by hand\n");
  const first = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    explore: true,
    ...directions(["cards", "a table"]),
  });
  const liked = first.candidates[1].patch!;
  const starts: string[] = [];
  const seenAtStart = async (worktree: string) =>
    starts.push(
      `${await readFile(join(worktree, "page.txt"), "utf8")}|${await readFile(join(worktree, "notes.txt"), "utf8")}`,
    );
  const second = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    explore: true,
    moreLike: liked,
    ...directions([
      async (worktree) => {
        await seenAtStart(worktree);
        await writeFile(join(worktree, "page.txt"), "a table\nwith a sticky header\n");
      },
      async (worktree) => {
        await seenAtStart(worktree);
        await writeFile(join(worktree, "legend.txt"), "a legend beside the table\n");
      },
    ]),
  });
  assert.deepEqual(starts, ["a table\n|notes, edited by hand\n", "a table\n|notes, edited by hand\n"]);
  assert.equal(await readFile(join(repo, "page.txt"), "utf8"), "plain\n", "the seed went to the worktrees only");
  assert.equal(second.applied, false);
  // A seeded candidate is stated against the checkout, so its patch carries the seed and applies on its own.
  assert.deepEqual(second.candidates[1].changedFiles, ["legend.txt", "page.txt"]);
  gitIn(repo, "apply", second.candidates[1].patch!);
  assert.equal(await readFile(join(repo, "page.txt"), "utf8"), "a table\n");
  assert.equal(await readFile(join(repo, "legend.txt"), "utf8"), "a legend beside the table\n");
});

test("a seeded run is still measured against the checkout, with the checkout's protected paths", async () => {
  // Breaks when: the protected paths are read from a worktree that already holds the seed, or the baseline
  // worktree is given the seed. A liked candidate could then carry a rewritten measurement into the next run,
  // or hide that the new candidates are no better than the code the patch would be applied to.
  const repo = await makeRepo();
  const first = await runWorktreeTournament({
    repoRoot: repo,
    task: "Make the page faster",
    explore: true,
    ...directions([
      "cards",
      async (worktree) => {
        await writeFile(join(worktree, "speed.txt"), "180\n");
        await writeFile(join(worktree, "bench", "score.mjs"), "console.log(1);\n");
      },
    ]),
  });
  assert.deepEqual(first.candidates[1].changedFiles, ["bench/score.mjs", "speed.txt"], "nothing was protected yet");
  const second = await runWorktreeTournament({
    repoRoot: repo,
    task: "Make the page faster",
    explore: true,
    moreLike: first.candidates[1].patch!,
    score: SCORE_COMMAND,
    ...directions(["cards again", (worktree) => writeFile(join(worktree, "speed.txt"), "170\n")]),
  });
  assert.equal(second.score?.baseline, 250);
  assert.deepEqual(
    second.candidates.map((c) => [c.score, c.eligible, c.protectedChanged, c.changedFiles]),
    [
      [180, true, ["bench/score.mjs"], ["page.txt", "speed.txt"]],
      [170, true, ["bench/score.mjs"], ["speed.txt"]],
    ],
  );
});

test("a moreLike reference that is missing, not from an explore run or no longer applies is refused before any candidate starts", async () => {
  // Breaks when: readSeed accepts any file, so the shortened diff of a normal tournament is applied in part, or
  // openExplore skips `git apply --check`, so candidates start and each fails on the seed one by one.
  const repo = await makeRepo();
  const started: string[] = [];
  const explore = (moreLike?: string) =>
    runWorktreeTournament({
      repoRoot: repo,
      task: "Redesign the page",
      explore: true,
      ...(moreLike === undefined ? {} : { moreLike }),
      ...directions(["cards", "a table"], started),
    });
  const first = await explore();
  const normal = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    ...directions(["cards", "a table"]),
    autoApplyAllowed: false,
  });
  started.length = 0;

  const missing = join(sandbox, "pi-daddy-tournament-patches-gone", "candidate-1.patch");
  const notOne =
    /^Error: Tournament refused: moreLike ".*" does not name a preserved candidate patch\. Pass the patch value of a candidate from an earlier explore result\.$/;
  await assert.rejects(explore(missing), notOne);
  await assert.rejects(explore(join(repo, "notes.txt")), notOne);
  await assert.rejects(explore("  "), notOne);
  await assert.rejects(
    explore(normal.preservedPatches![0].patchPath),
    /^Error: Tournament refused: moreLike ".*candidate-\d\.patch" is not a complete patch from an explore run, so it cannot be a starting point\. Pass the patch value of a candidate from an explore result\.$/,
  );
  // The checkout moves on: the line the preserved patch changes is no longer what it was.
  await writeFile(join(repo, "page.txt"), "rewritten by hand since\n");
  await assert.rejects(
    explore(first.candidates[0].patch!),
    /^Error: Tournament refused: moreLike: that candidate's patch does not apply to the current checkout \(.*page\.txt.*\)\. Run explore without moreLike, or return the checkout to the state that candidate started from\.$/,
  );
  assert.deepEqual(started, []);
  assert.equal(worktreeCount(repo), 1);
  assert.deepEqual(await leftBehind(), []);
});

test("an explore run verifies and scores every candidate as a tournament does and still names no winner", async () => {
  // Breaks when: the explore branch returns before the score block, lets the judge settle the tied best score,
  // or skips the regression guard or the protected paths. Five candidates is also more than a normal tournament.
  const repo = await makeRepo();
  let judged = 0;
  const speed = (value: string, also?: (worktree: string) => Promise<unknown>) => async (worktree: string) => {
    await writeFile(join(worktree, "speed.txt"), `${value}\n`);
    await also?.(worktree);
  };
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Make the page faster",
    explore: true,
    verifyCommand: "node check.mjs",
    score: SCORE_COMMAND,
    ...directions([
      speed("180"),
      speed("180"),
      speed("260"),
      speed("200", (worktree) => writeFile(join(worktree, "bench", "score.mjs"), "console.log(1);\n")),
      speed("90", (worktree) => writeFile(join(worktree, "broken.txt"), "")),
    ]),
    judgeWinner: async (passing) => {
      judged += 1;
      return { winnerIndex: passing[0].index, rationale: "picked by the judge" };
    },
  });
  assert.deepEqual(
    outcome.candidates.map((c) => [c.verifyPassed, c.score, c.eligible, c.ineligibleReason, c.protectedChanged]),
    [
      [true, 180, true, undefined, undefined],
      [true, 180, true, undefined, undefined],
      [true, 260, false, "Score 260 does not beat the baseline 250.", undefined],
      [true, 200, true, undefined, ["bench/score.mjs"]],
      [false, undefined, false, "Verification failed.", undefined],
    ],
  );
  assert.deepEqual(outcome.score, { better: "lower", baseline: 250, best: 180 });
  assert.equal(judged, 0, "two candidates tie for the best score, and the tie is left to the person");
  assert.equal(outcome.winnerIndex, null);
  assert.equal(outcome.applied, false);
  assert.match(outcome.rationale, /^Explore: no winner was chosen and nothing was applied\. 5 of 5 candidates/);
  assert.match(
    outcome.rationale,
    /Scores, lower is better: baseline 250; candidate 1 180; candidate 2 180; candidate 3 260; candidate 4 200; candidate 5 not scored\./,
  );
  assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "250\n");
  // The rewritten measurement is in neither the report of what changed nor the patch a person would apply.
  assert.deepEqual(outcome.candidates[3].changedFiles, ["speed.txt"]);
  assert.doesNotMatch(await readFile(outcome.candidates[3].patch!, "utf8"), /score\.mjs/);
  const evidence = JSON.parse(await readFile(outcome.preservedPatches![3].evidencePath, "utf8"));
  assert.deepEqual([evidence.candidate, evidence.score, evidence.eligible, evidence.exactPatch], [4, 200, true, true]);
});

test("an explore run adds no objects to the repository and leaves no worktree or scratch directory behind", async () => {
  // Breaks when: openExplore stops pointing git at its private object store, so the blobs and trees behind each
  // patch land in the repository, or the tournament's finally block stops calling close().
  const repo = await makeRepo();
  await writeFile(join(repo, "todo.txt"), "untracked in the checkout\n");
  const objects = () => gitIn(repo, "count-objects", "-v");
  const before = objects();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    explore: true,
    ...directions(["cards", (worktree) => writeFile(join(worktree, "fresh.txt"), "content no object has yet\n")]),
  });
  assert.equal(outcome.candidates.filter((c) => c.patch).length, 2);
  assert.equal(objects(), before);
  assert.equal(worktreeCount(repo), 1);
  assert.deepEqual(await leftBehind(), []);
});

test("without explore a tournament is unchanged: a winner is applied, a fourth approach is dropped and the preserved patch is the text for a reader", async () => {
  // Breaks when: explore's rules reach a normal tournament: its cap or its refusals, a complete patch written
  // by default, or explore fields in the result.
  const repo = await makeRepo();
  const applied = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    ...directions(["cards", "a much longer table", "a list that is longer still", "never started"]),
  });
  assert.equal(applied.candidates.length, 3);
  assert.equal(applied.winnerIndex, 0);
  assert.equal(applied.applied, true);
  assert.equal(await readFile(join(repo, "page.txt"), "utf8"), "cards\n");
  assert.equal("explore" in applied, false);
  for (const candidate of applied.candidates) {
    for (const key of ["patch", "patchProblem"]) assert.equal(key in candidate, false, key);
  }

  const asked = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    ...directions(["a table", (worktree) => writeFile(join(worktree, "extra.txt"), "a new file\n")]),
    autoApplyAllowed: false,
  });
  assert.equal(asked.needsDecision, true);
  assert.match(asked.rationale, /Auto is off: preserved winning patch; ask the operator before applying\.$/);
  for (const [index, kept] of asked.preservedPatches!.entries()) {
    assert.equal("exact" in kept, false);
    assert.equal(await readFile(kept.patchPath, "utf8"), `${asked.candidates[index].diff}\n`);
    const evidence = JSON.parse(await readFile(kept.evidencePath, "utf8"));
    for (const key of ["explore", "exactPatch", "summary"]) assert.equal(key in evidence, false, key);
  }
  assert.match(
    await readFile(asked.preservedPatches![1].patchPath, "utf8"),
    /^--- \/dev\/null\n\+\+\+ b\/extra\.txt\na new file$/m,
  );
});

// Stands in for `pi`: appends the direction it was given to the page and says what it was told.
const INERT_PI = `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const prompt = process.argv.at(-1);
const direction = /^Direction for this candidate: (.*)$/m.exec(prompt)?.[1] ?? "no direction line";
appendFileSync("page.txt", direction + "\\n");
console.log("built: " + direction + (prompt.includes("Build this direction only.") ? "" : " (not told to keep to it)"));
`;

test(
  "delegate_tournament exposes explore and moreLike in few bytes, refuses what explore cannot mean and returns what a person needs to choose",
  { skip: !posix },
  async () => {
    // Breaks when: the tool stops handing explore or moreLike to the executor, fills in default approaches for an
    // explore call, accepts more than three approaches without explore now that the schema allows six, gives an
    // explore candidate the "design emphasis" prompt, drops summary or patch from the result, does not say that a
    // private window deletes its patches, or the two parameters' schema text grows past the ceiling below.
    const tools = new Map<string, any>();
    const session = { mayDelegate: true, ownGrant: ["tool:*"], autoMode: { read: async () => ({ enabled: true }) } };
    registerTournamentTools({ registerTool: (tool: any) => tools.set(tool.name, tool) } as never, session as never);
    const tool = tools.get("delegate_tournament");
    const { explore, moreLike, approaches } = tool.parameters.properties;
    assert.deepEqual(tool.parameters.required, ["task"]);
    assert.equal(explore.type, "boolean");
    assert.equal(moreLike.type, "string");
    assert.deepEqual([approaches.minItems, approaches.maxItems], [2, 6]);
    // Tool text is sent on every turn the tool is active. Measured when added: 229 bytes for both parameters.
    assert.ok(Buffer.byteLength(JSON.stringify({ explore, moreLike })) <= 240);

    const repo = await makeRepo();
    const bin = await tempDir("explore-tool-bin-");
    await writeFile(join(bin, "pi"), INERT_PI);
    await chmod(join(bin, "pi"), 0o755);
    const saved = {
      PATH: process.env.PATH,
      PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR,
      PI_DADDY_PRIVATE_DIR: process.env.PI_DADDY_PRIVATE_DIR,
    };
    process.env.PATH = `${bin}${delimiter}${saved.PATH ?? ""}`;
    process.env.PI_CODING_AGENT_DIR = await tempDir("explore-tool-agent-");
    const call = (params: Record<string, unknown>) =>
      tool.execute("call", { task: "Redesign the page", timeoutSec: 30, ...params }, undefined, undefined, {
        cwd: repo,
      });
    try {
      await assert.rejects(call({ explore: true }), /Tournament refused: explore needs approaches: 2 to 6 directions/);
      await assert.rejects(
        call({ explore: true, approaches: ["cards", "a table"], applyWinner: true }),
        /Tournament refused: explore applies nothing, so applyWinner cannot be true with it\./,
      );
      await assert.rejects(
        call({ approaches: ["one", "two", "three", "four"] }),
        /^Error: Tournament refused: approaches takes 2 or 3 entries\. Up to 6 are accepted only with explore: true\.$/,
      );
      await assert.rejects(
        call({ approaches: ["cards", "a table"], moreLike: "candidate-1.patch" }),
        /moreLike is used only with explore: true/,
      );
      assert.equal(gitIn(repo, "status", "--porcelain"), "");

      const first = await call({ explore: true, approaches: ["cards", "a table", "one long column", "a timeline"] });
      assert.deepEqual(first.details, JSON.parse(first.content[0].text));
      assert.deepEqual(
        [first.details.explore, first.details.winner, first.details.applied, first.details.needsDecision],
        [true, null, false, true],
      );
      assert.match(first.details.rationale, /^Explore: no winner was chosen and nothing was applied\. 4 of 4/);
      assert.deepEqual(
        first.details.candidates.map((c: any) => [
          c.candidate,
          c.approach,
          c.summary,
          c.changedFiles,
          existsSync(c.patch),
        ]),
        ["cards", "a table", "one long column", "a timeline"].map((direction, index) => [
          index + 1,
          direction,
          `built: ${direction}`,
          ["page.txt"],
          true,
        ]),
      );
      assert.equal(await readFile(join(repo, "page.txt"), "utf8"), "plain\n", "Auto is on and nothing was applied");

      const second = await call({
        explore: true,
        approaches: ["a denser table", "a table with totals"],
        moreLike: first.details.candidates[1].patch,
      });
      assert.equal(second.details.applied, false);
      gitIn(repo, "apply", second.details.candidates[1].patch);
      assert.equal(await readFile(join(repo, "page.txt"), "utf8"), "plain\na table\na table with totals\n");

      const folder = (process.env.PI_DADDY_PRIVATE_DIR = await tempDir("explore-tool-private-"));
      const inPrivate = await call({ explore: true, approaches: ["cards", "a list"] });
      for (const { patch } of inPrivate.details.candidates) assert.ok(patch.startsWith(folder), patch);
      assert.match(inPrivate.details.note, /deleted when it closes/);
      assert.equal(first.details.note, undefined);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  },
);

test("2026-11-30: a normal tournament without approaches is refused before any worktree, with no built-in fallback", async () => {
  // The recorded demo ran a word-counter tournament with no approaches, and every candidate was briefed with a
  // built-in code style (state machine, defensive boundaries, functional decomposition) unrelated to the task.
  // Breaks when: `execute` fills in default approaches again, stops refusing a missing or empty list before the
  // executor runs, accepts `candidates` (which only chose how many defaults to use), or the tool text grows past
  // the measured size below.
  const tools = new Map<string, any>();
  const session = { mayDelegate: true, ownGrant: ["tool:*"], autoMode: { read: async () => ({ enabled: true }) } };
  registerTournamentTools({ registerTool: (tool: any) => tools.set(tool.name, tool) } as never, session as never);
  const tool = tools.get("delegate_tournament");
  assert.equal(tool.parameters.properties.candidates, undefined, "candidates is gone with the defaults");
  // Measured: 1,587 bytes for description and parameters before this change, 1,584 after.
  assert.ok(Buffer.byteLength(JSON.stringify({ d: tool.description, p: tool.parameters })) <= 1584);

  const repo = await makeRepo();
  const call = (params: Record<string, unknown>) =>
    tool.execute("call", { task: "Count words in a file", ...params }, undefined, undefined, { cwd: repo });
  for (const params of [{}, { approaches: [] }, { verifyCommand: "node check.mjs" }]) {
    await assert.rejects(
      call(params),
      /^Error: Tournament refused: approaches is required\. Write 2 or 3 different methods for this task, one per candidate \(different ways to solve it, not code styles\), and call again\. Nothing was started\.$/,
      JSON.stringify(params),
    );
  }
  await assert.rejects(
    call({ candidates: 2, approaches: ["split on whitespace", "a streaming tokenizer"] }),
    /^Error: Tournament refused: candidates is no longer accepted\./,
  );
  assert.equal(gitIn(repo, "worktree", "list", "--porcelain").match(/^worktree /gm)?.length, 1, "no worktree made");
  assert.equal(gitIn(repo, "status", "--porcelain"), "");
});
