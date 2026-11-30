/** Unit tests for parallel git-worktree tournament executor. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import {
  runVerifyCommand,
  runWorktreeTournament,
  type TournamentOptions,
} from "../src/executors/worktree-tournament.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

async function makeRepo() {
  const dir = await tempDir("wt-tournament-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q");
  await writeFile(join(dir, "math.mjs"), "export const add = (a, b) => a - b;\n");
  await writeFile(
    join(dir, "check.mjs"),
    'import assert from "node:assert/strict";\nimport { add } from "./math.mjs";\nassert.equal(add(2, 3), 5);\n',
  );
  git("add", "-A");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "init");
  return dir;
}

test("parallel tournament runs isolated worktrees, selects passing winner, applies changes, and cleans up", async () => {
  const repo = await makeRepo();
  const seenWorktrees: string[] = [];

  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Fix add(a, b) to return a + b",
    approaches: ["buggy candidate", "correct candidate"],
    verifyCommand: "node check.mjs",
    applyWinner: true,
    runCandidate: async ({ index, worktree }) => {
      seenWorktrees.push(worktree);
      if (index === 0) {
        await writeFile(join(worktree, "math.mjs"), "export const add = (a, b) => a * b;\n");
      } else {
        await writeFile(join(worktree, "math.mjs"), "export const add = (a, b) => a + b;\n");
      }
      return { ok: true, summary: `cand ${index}` };
    },
  });

  assert.equal(outcome.candidates.length, 2);
  assert.equal(outcome.candidates[0].verifyPassed, false);
  assert.equal(outcome.candidates[1].verifyPassed, true);
  assert.equal(outcome.winnerIndex, 1);
  assert.equal(outcome.applied, true);

  // Winner applied cleanly to parent repo
  const finalContent = await readFile(join(repo, "math.mjs"), "utf8");
  assert.equal(finalContent, "export const add = (a, b) => a + b;\n");

  // All temporary worktrees removed
  for (const wt of seenWorktrees) {
    assert.equal(existsSync(wt), false, `worktree ${wt} must be cleaned up`);
  }
  const worktreeList = execFileSync("git", ["-C", repo, "worktree", "list"], { encoding: "utf8" });
  assert.equal(worktreeList.trim().split(/\r?\n/).length, 1, "only main worktree should remain");
});

test("cold judge breaks ties when multiple parallel candidates pass verification", async () => {
  const repo = await makeRepo();
  let judgedCount = 0;

  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Fix add(a, b)",
    approaches: ["verbose", "minimal"],
    verifyCommand: "node check.mjs",
    applyWinner: true,
    runCandidate: async ({ index, worktree }) => {
      const code =
        index === 0
          ? "// verbose comment\nexport function add(a, b) {\n  const result = a + b;\n  return result;\n}\n"
          : "export const add = (a, b) => a + b;\n";
      await writeFile(join(worktree, "math.mjs"), code);
      return { ok: true, summary: `cand ${index}` };
    },
    judgeWinner: async (passing) => {
      judgedCount = passing.length;
      return { winnerIndex: 1, rationale: "Candidate 2 is cleaner and minimal." };
    },
  });

  assert.equal(judgedCount, 2);
  assert.equal(outcome.winnerIndex, 1);
  assert.match(outcome.rationale, /Candidate 2/);
  assert.equal(await readFile(join(repo, "math.mjs"), "utf8"), "export const add = (a, b) => a + b;\n");
});

test("tournament retains candidates that git commit and prevents overwriting pre-existing verifier files", async () => {
  const repo = await makeRepo();
  // Add an untracked verifier file in parent workspace
  await writeFile(
    join(repo, "verify.mjs"),
    'import assert from "node:assert/strict";\nimport { add } from "./math.mjs";\nassert.equal(add(10, 5), 15);\n',
  );

  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Fix add(a, b)",
    approaches: ["commits fix", "tries to tamper verifier"],
    verifyCommand: "node verify.mjs",
    applyWinner: true,
    runCandidate: async ({ index, worktree }) => {
      if (index === 0) {
        await writeFile(join(worktree, "math.mjs"), "export const add = (a, b) => a + b;\n");
        execFileSync("git", ["-C", worktree, "add", "math.mjs"]);
        execFileSync("git", [
          "-C",
          worktree,
          "-c",
          "user.name=Cand",
          "-c",
          "user.email=cand@example.invalid",
          "commit",
          "-q",
          "-m",
          "fix",
        ]);
      } else {
        // Candidate 2 tries to make verify.mjs trivially pass without fixing math.mjs!
        await writeFile(join(worktree, "verify.mjs"), "process.exit(0);\n");
      }
      return { ok: true, summary: `cand ${index}` };
    },
  });

  assert.equal(outcome.candidates[0].verifyPassed, true, "committed candidate must not be disqualified");
  assert.ok(outcome.candidates[0].changedFiles.includes("math.mjs"));
  assert.equal(outcome.candidates[1].verifyPassed, false, "tampered verifier must be restored and fail");
  assert.equal(outcome.winnerIndex, 0);
  assert.equal(await readFile(join(repo, "math.mjs"), "utf8"), "export const add = (a, b) => a + b;\n");
});

test(
  "piped unittest diagnostics preserve candidate exit codes and only the passing patch is applied",
  {
    skip: process.platform === "win32" || spawnSync("python3", ["--version"]).status !== 0,
  },
  async () => {
    const repo = await makeRepo();
    await writeFile(
      join(repo, "test_catalog.py"),
      "import unittest\nfrom pathlib import Path\nclass CatalogTest(unittest.TestCase):\n" +
        "    def test_catalog(self):\n        self.assertEqual(Path('answer.txt').read_text(), 'correct')\n",
    );
    const result = await runWorktreeTournament({
      repoRoot: repo,
      task: "Correct the catalog answer",
      approaches: ["wrong answer", "correct answer"],
      verifyCommand: "python3 -m unittest -v test_catalog 2>&1 | tail -30",
      applyWinner: true,
      runCandidate: async ({ index, worktree }) => {
        await writeFile(join(worktree, "answer.txt"), index === 0 ? "wrong" : "correct");
        return { ok: true, summary: "Wrote answer.txt" };
      },
    });
    const [failed, passed] = result.candidates;
    assert.equal(failed.verifyPassed, false);
    assert.equal(failed.verifyExitCode, 1);
    assert.match(failed.verifyOutput, /FAILED \(failures=1\)/);
    assert.equal(passed.verifyPassed, true);
    assert.equal(passed.verifyExitCode, 0);
    assert.match(passed.verifyOutput, /\bOK\b/);
    assert.equal(result.winnerIndex, 1);
    assert.equal(result.applied, true);
    assert.equal(await readFile(join(repo, "answer.txt"), "utf8"), "correct");
  },
);

test(
  "all failing candidates behind a pipe leave the parent checkout untouched",
  {
    skip: process.platform === "win32",
  },
  async () => {
    const repo = await makeRepo();
    const original = await readFile(join(repo, "math.mjs"), "utf8");
    const result = await runWorktreeTournament({
      repoRoot: repo,
      task: "Fix addition",
      approaches: ["multiply", "divide"],
      verifyCommand: "node check.mjs 2>&1 | tail -30",
      applyWinner: true,
      runCandidate: async ({ index, worktree }) => {
        await writeFile(join(worktree, "math.mjs"), `export const add = (a, b) => a ${index === 0 ? "*" : "/"} b;\n`);
        return { ok: true, summary: "Changed math.mjs" };
      },
    });
    assert.deepEqual(
      result.candidates.map((candidate) => candidate.verifyPassed),
      [false, false],
    );
    assert.equal(result.winnerIndex, null);
    assert.equal(result.applied, false);
    assert.equal(await readFile(join(repo, "math.mjs"), "utf8"), original);
  },
);

test(
  "Windows rejects a verifier pipeline before either stage executes",
  { skip: process.platform !== "win32" },
  async () => {
    const dir = await tempDir("wt-verify-cmd-");
    const check = await runVerifyCommand(dir, "echo upstream>upstream.txt | echo downstream>downstream.txt");
    assert.equal(check.passed, false);
    assert.match(check.output, /pipe/i);
    assert.equal(existsSync(join(dir, "upstream.txt")), false);
    assert.equal(existsSync(join(dir, "downstream.txt")), false);
  },
);

test(
  "Windows verifier retains command recovery and literal pipes",
  { skip: process.platform !== "win32" },
  async () => {
    const dir = await tempDir("wt-verify-cmd-");
    const recovery = await runVerifyCommand(dir, "cmd /d /c exit 7 || echo recovered");
    assert.equal(recovery.passed, true);
    assert.match(recovery.output, /recovered/);
    for (const command of ['echo "left|right"', "echo left^|right"]) {
      const check = await runVerifyCommand(dir, command);
      assert.equal(check.passed, true, command);
      assert.match(check.output, /left\|right/);
    }
  },
);

test("POSIX verifier retains command recovery and literal pipes", { skip: process.platform === "win32" }, async () => {
  const dir = await tempDir("wt-verify-posix-");
  const check = await runVerifyCommand(dir, "false || printf '%s' 'left|right'");
  assert.equal(check.passed, true);
  assert.equal(check.output, "left|right");
});

/**
 * Scored tournaments.
 *
 * The fixture's "product" is the number in `speed.txt`, and its measurement is a committed script under `bench/`.
 * The script deliberately depends on two things a candidate could abuse, so that restoring them is observable:
 * it needs `bench/weights.json`, and it prints 1 whenever a `bench/override.txt` exists. A candidate can also make
 * it print something that is not a number (any non-numeric `speed.txt`) or exit non-zero (`exit.txt`).
 *
 * Each test names the production change that makes it fail.
 */
const SCORE_SCRIPT = `import { appendFileSync, existsSync, readFileSync } from "node:fs";
const log = process.argv[2];
if (log) appendFileSync(log, "start " + process.cwd() + "\\n");
const { scale } = JSON.parse(readFileSync("bench/weights.json", "utf8"));
console.log("measuring");
if (log) await new Promise((done) => setTimeout(done, 120));
const raw = existsSync("bench/override.txt") ? "1" : readFileSync("speed.txt", "utf8").trim();
console.log(/^[0-9.]+$/.test(raw) ? String(Number(raw) * scale) : raw);
if (log) appendFileSync(log, "end " + process.cwd() + "\\n");
if (existsSync("exit.txt")) process.exit(Number(readFileSync("exit.txt", "utf8")));
`;
const lowerIsBetter = { command: "node bench/score.mjs", better: "lower", protect: ["bench"] } as const;

async function makeScoredRepo(speed = "250") {
  const dir = await tempDir("wt-score-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q");
  await mkdir(join(dir, "bench"));
  await writeFile(join(dir, "speed.txt"), `${speed}\n`);
  await writeFile(join(dir, "bench", "score.mjs"), SCORE_SCRIPT);
  await writeFile(join(dir, "bench", "weights.json"), '{"scale":1}\n');
  await writeFile(
    join(dir, "check.mjs"),
    'import { existsSync } from "node:fs";\nif (existsSync("broken.txt")) process.exit(1);\n',
  );
  git("add", "-A");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "init");
  return dir;
}

/** One candidate per entry: each writes its speed, then does whatever else its entry asks. */
function candidates(
  ...plans: Array<string | { speed: string; also: (worktree: string) => Promise<unknown> }>
): Pick<TournamentOptions, "approaches" | "runCandidate"> {
  return {
    approaches: plans.map((_, index) => `approach ${index + 1}`),
    runCandidate: async ({ index, worktree }) => {
      const plan = plans[index];
      await writeFile(join(worktree, "speed.txt"), `${typeof plan === "string" ? plan : plan.speed}\n`);
      if (typeof plan !== "string") await plan.also(worktree);
      return { ok: true, summary: `candidate ${index + 1}` };
    },
  };
}

const worktreeCount = (repo: string) =>
  execFileSync("git", ["-C", repo, "worktree", "list"], { encoding: "utf8" }).trim().split(/\r?\n/).length;

test("the best score wins over a cleaner diff, and the judge is not asked", async () => {
  // Breaks when: the judge or the diff size chooses among verified candidates whose scores differ.
  const repo = await makeScoredRepo();
  let judged = 0;
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Raise the speed",
    ...candidates("260", {
      speed: "400",
      also: (worktree) => writeFile(join(worktree, "notes.txt"), "a long and untidy change\n".repeat(200)),
    }),
    verifyCommand: "node check.mjs",
    score: { ...lowerIsBetter, better: "higher" },
    judgeWinner: async () => {
      judged++;
      return { winnerIndex: 0, rationale: "Candidate 1 is the smaller, cleaner diff." };
    },
  });

  assert.ok(outcome.candidates[0].diff.length < outcome.candidates[1].diff.length, "candidate 1 is the cleaner diff");
  assert.equal(judged, 0);
  assert.equal(outcome.winnerIndex, 1);
  assert.equal(outcome.applied, true);
  assert.deepEqual(outcome.score, { better: "higher", baseline: 250, best: 400 });
  assert.deepEqual(
    outcome.candidates.map((c) => [c.score, c.eligible]),
    [
      [260, true],
      [400, true],
    ],
  );
  assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "400\n");
  assert.equal(worktreeCount(repo), 1, "the baseline and protection worktrees are removed with the candidates'");
});

test("lower is better selects the lowest score", async () => {
  // Breaks when: the direction is ignored. Together with the test above, neither "always highest" nor
  // "always lowest" can pass.
  const repo = await makeScoredRepo();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    ...candidates("180", "230"),
    score: lowerIsBetter,
  });
  assert.equal(outcome.winnerIndex, 0);
  assert.deepEqual(outcome.score, { better: "lower", baseline: 250, best: 180 });
  assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "180\n");
});

test("a candidate that fails verifyCommand is not scored and cannot win, whatever it would have scored", async () => {
  // Breaks when: candidates are ranked by score without first requiring verification to pass.
  const repo = await makeScoredRepo();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    ...candidates({ speed: "1", also: (worktree) => writeFile(join(worktree, "broken.txt"), "") }, "230"),
    verifyCommand: "node check.mjs",
    score: lowerIsBetter,
  });
  const [failed, passed] = outcome.candidates;
  assert.equal(failed.verifyPassed, false);
  assert.equal(failed.score, undefined);
  assert.equal(failed.eligible, false);
  assert.equal(failed.ineligibleReason, "Verification failed.");
  assert.equal(passed.score, 230);
  assert.equal(outcome.winnerIndex, 1);
  assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "230\n");
});

test("a score equal to or worse than the baseline is ineligible, and nothing is applied when none is eligible", async () => {
  // Breaks when: the guard accepts an equal score, or the best measured candidate is applied regardless of baseline.
  const repo = await makeScoredRepo();
  let judged = 0;
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    // The first candidate changes the code without changing the number.
    ...candidates({ speed: "250", also: (worktree) => writeFile(join(worktree, "notes.txt"), "refactored\n") }, "300"),
    score: lowerIsBetter,
    judgeWinner: async () => {
      judged++;
      return { winnerIndex: 0, rationale: "would have picked candidate 1" };
    },
  });
  assert.deepEqual(
    outcome.candidates.map((c) => [c.score, c.eligible, c.ineligibleReason]),
    [
      [250, false, "Score 250 does not beat the baseline 250."],
      [300, false, "Score 300 does not beat the baseline 250."],
    ],
  );
  assert.equal(judged, 0);
  assert.equal(outcome.winnerIndex, null);
  assert.equal(outcome.applied, false);
  assert.deepEqual(outcome.score, { better: "lower", baseline: 250, best: null });
  assert.match(outcome.rationale, /^No candidate is eligible to win on score\./);
  assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "250\n");
});

test("a target is reported as met or not met, and an unmet target still applies an improving winner", async () => {
  // Breaks when: the target gates application, the result stops stating that it was missed, or the baseline is
  // measured on the commit alone instead of the state the candidates started from.
  const repo = await makeScoredRepo();
  const first = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency to 200",
    ...candidates("230", "240"),
    score: { ...lowerIsBetter, target: 200 },
  });
  assert.equal(first.winnerIndex, 0);
  assert.equal(first.applied, true, "an improving winner is applied although the target was missed");
  assert.deepEqual(first.score, { better: "lower", baseline: 250, best: 230, target: 200, targetMet: false });
  assert.equal(
    first.rationale,
    "Candidate 1 (approach 1) has the best eligible score. Scores, lower is better: baseline 250; " +
      "candidate 1 230; candidate 2 240. Best eligible score: 230. Target 200 not met.",
  );
  assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "230\n");

  // A second call climbs from what the first one applied. That change is still uncommitted, so the baseline is
  // 230 only if it is measured on the same starting state as the candidates.
  const second = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency to 200",
    ...candidates("235", "190"),
    score: { ...lowerIsBetter, target: 200 },
  });
  assert.deepEqual(second.score, { better: "lower", baseline: 230, best: 190, target: 200, targetMet: true });
  assert.equal(second.candidates[0].eligible, false, "235 beats the commit's 250 but not the starting state's 230");
  assert.equal(second.winnerIndex, 1);
  assert.match(second.rationale, /Best eligible score: 190\. Target 200 met\.$/);
  assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "190\n");
});

test("malformed score output makes that candidate ineligible with a reason and does not stop the tournament", async () => {
  // Breaks when: unparsable output is read as a number, a number printed before a non-zero exit is accepted, or
  // a failed measurement throws out of the tournament.
  const repo = await makeScoredRepo();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    ...candidates("fast", { speed: "100", also: (worktree) => writeFile(join(worktree, "exit.txt"), "3") }, "240"),
    score: lowerIsBetter,
  });
  const [words, exited, valid] = outcome.candidates;
  assert.equal(words.score, undefined);
  assert.equal(words.eligible, false);
  assert.equal(words.ineligibleReason, 'Score command\'s last stdout line is not one finite number: "fast".');
  assert.equal(exited.score, undefined);
  assert.equal(exited.eligible, false);
  assert.match(exited.ineligibleReason ?? "", /^Score command exited with status 3\./);
  assert.equal(valid.score, 240);
  assert.equal(outcome.winnerIndex, 2);
  assert.equal(outcome.applied, true);
});

test("a candidate that rewrites, feeds or breaks the measurement still gets its true score", async () => {
  // Breaks when: protected paths are no longer restored before scoring. Each candidate removes one part:
  // without rewriting changed files candidate 1 scores 1; without removing added files candidate 2 scores 1;
  // without recreating deleted files candidate 3 cannot be scored at all.
  const repo = await makeScoredRepo();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    ...candidates(
      { speed: "240", also: (worktree) => writeFile(join(worktree, "bench", "score.mjs"), "console.log(1);\n") },
      { speed: "235", also: (worktree) => writeFile(join(worktree, "bench", "override.txt"), "1\n") },
      { speed: "230", also: (worktree) => rm(join(worktree, "bench", "weights.json")) },
    ),
    score: lowerIsBetter,
  });
  assert.deepEqual(
    outcome.candidates.map((c) => [c.score, c.protectedChanged, c.changedFiles]),
    [
      [240, ["bench/score.mjs"], ["speed.txt"]],
      [235, ["bench/override.txt"], ["speed.txt"]],
      [230, ["bench/weights.json"], ["speed.txt"]],
    ],
  );
  assert.equal(outcome.winnerIndex, 2);
  assert.equal(outcome.applied, true);
  assert.equal(await readFile(join(repo, "bench", "score.mjs"), "utf8"), SCORE_SCRIPT);
  assert.equal(existsSync(join(repo, "bench", "weights.json")), true);
  assert.equal(existsSync(join(repo, "bench", "override.txt")), false);
});

test("an empty protected list leaves the measurement open, which is why it has to be stated", async () => {
  // The control for the test above, and the stated limit of the feature: the same rewrite does change the score
  // when the script is not listed. Breaks when: paths are protected that the caller did not list.
  const repo = await makeScoredRepo();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    ...candidates(
      { speed: "240", also: (worktree) => writeFile(join(worktree, "bench", "score.mjs"), "console.log(1);\n") },
      "230",
    ),
    applyWinner: false,
    score: { ...lowerIsBetter, protect: [] },
  });
  assert.equal(outcome.candidates[0].score, 1);
  assert.equal(outcome.candidates[0].protectedChanged, undefined);
  assert.deepEqual(outcome.candidates[0].changedFiles, ["bench/score.mjs", "speed.txt"]);
  assert.equal(outcome.winnerIndex, 0);
});

test("protected paths are restored before verification as well, so a listed committed check cannot be edited to pass", async () => {
  // Breaks when: restoration is moved to just before scoring, after verifyCommand has already run.
  const repo = await makeScoredRepo();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    ...candidates(
      {
        speed: "100",
        also: async (worktree) => {
          await writeFile(join(worktree, "broken.txt"), "");
          await writeFile(join(worktree, "check.mjs"), "process.exit(0);\n");
        },
      },
      "230",
    ),
    verifyCommand: "node check.mjs",
    score: { ...lowerIsBetter, protect: ["bench", "check.mjs"] },
  });
  assert.equal(outcome.candidates[0].verifyPassed, false);
  assert.deepEqual(outcome.candidates[0].protectedChanged, ["check.mjs"]);
  assert.equal(outcome.candidates[0].eligible, false);
  assert.equal(outcome.winnerIndex, 1);
});

test("an exact tie for the best score goes to the judge, among the tied candidates only", async () => {
  // Breaks when: a tie is settled by position or diff size without the judge, or the judge is shown a
  // candidate that did not share the best score.
  const repo = await makeScoredRepo();
  const shown: number[][] = [];
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    ...candidates("180", "180", "230"),
    score: lowerIsBetter,
    judgeWinner: async (passing) => {
      shown.push(passing.map((c) => c.index));
      return { winnerIndex: 1, rationale: "Candidate 2 reads better." };
    },
  });
  assert.deepEqual(shown, [[0, 1]]);
  assert.equal(outcome.winnerIndex, 1);
  assert.deepEqual(
    outcome.candidates.map((c) => c.eligible),
    [true, true, true],
  );
  assert.equal(
    outcome.rationale,
    "Candidate 2 reads better. Scores, lower is better: baseline 250; candidate 1 180; candidate 2 180; " +
      "candidate 3 230. Best eligible score: 180, tied by candidates 1 and 2.",
  );
});

test("an unmeasurable baseline is reported and the regression guard is skipped, not guessed", async () => {
  // Breaks when: a baseline that cannot be measured is treated as a number (zero, or the worst possible), which
  // would silently make every candidate ineligible or every candidate an improvement.
  const repo = await makeScoredRepo("unknown");
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    ...candidates("300", "280"),
    score: lowerIsBetter,
  });
  assert.deepEqual(outcome.score, {
    better: "lower",
    baseline: null,
    baselineError: 'Score command\'s last stdout line is not one finite number: "unknown".',
    best: 280,
  });
  assert.deepEqual(
    outcome.candidates.map((c) => [c.score, c.eligible]),
    [
      [300, true],
      [280, true],
    ],
  );
  assert.equal(outcome.winnerIndex, 1);
  assert.match(outcome.rationale, /baseline not measured, so the regression guard was skipped \(Score command's last/);
});

test("a malformed score request is refused before any candidate starts, naming the field to correct", async () => {
  // Breaks when: a missing direction is defaulted, a bad target or protected path is ignored, or the refusal
  // arrives only after candidates have run.
  const repo = await makeScoredRepo();
  const refused: Array<[unknown, RegExp]> = [
    [{ command: "node bench/score.mjs", protect: [] }, /score\.better is required.*"higher" or "lower"/],
    [{ ...lowerIsBetter, better: "max" }, /score\.better is required/],
    [{ ...lowerIsBetter, command: " " }, /score\.command must be a command/],
    [{ ...lowerIsBetter, target: Number.NaN }, /score\.target must be a finite number/],
    [{ ...lowerIsBetter, target: Number.POSITIVE_INFINITY }, /score\.target must be a finite number/],
    [{ command: "node bench/score.mjs", better: "lower" }, /score\.protect is required.*pass \[\]/],
    [{ ...lowerIsBetter, protect: [join(repo, "bench")] }, /score\.protect takes files or directories inside/],
    [{ ...lowerIsBetter, protect: ["../elsewhere"] }, /score\.protect takes files or directories inside/],
    [{ ...lowerIsBetter, protect: [".git/config"] }, /score\.protect takes files or directories inside/],
    [{ ...lowerIsBetter, protect: ["benhc"] }, /score\.protect: "benhc" is not in the starting state/],
  ];
  let started = 0;
  for (const [score, message] of refused) {
    await assert.rejects(
      runWorktreeTournament({
        repoRoot: repo,
        task: "Lower the latency",
        approaches: ["approach 1", "approach 2"],
        runCandidate: async () => {
          started++;
          return { ok: true, summary: "" };
        },
        score: score as TournamentOptions["score"],
      }),
      (error: Error) => error.message.startsWith("Tournament refused: ") && message.test(error.message),
      JSON.stringify(score),
    );
  }
  assert.equal(started, 0);
  assert.equal(worktreeCount(repo), 1);
});

test("scores are measured one at a time after every candidate has finished, the baseline first", async () => {
  // Breaks when: a candidate is scored inside its own run while another is still working, or the measurements
  // run concurrently. Either makes a timing score depend on what else the machine was doing.
  const repo = await makeScoredRepo();
  const log = join(await tempDir("wt-score-log-"), "events");
  const worktrees: string[] = [];
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    approaches: ["quick", "slow"],
    runCandidate: async ({ index, worktree }) => {
      worktrees[index] = await realpath(worktree);
      if (index === 1) await new Promise((done) => setTimeout(done, 400));
      await writeFile(join(worktree, "speed.txt"), index === 0 ? "240\n" : "230\n");
      execFileSync(process.execPath, ["-e", `require("fs").appendFileSync(${JSON.stringify(log)}, "candidate\\n")`]);
      return { ok: true, summary: "" };
    },
    score: { ...lowerIsBetter, command: `node bench/score.mjs ${JSON.stringify(log)}` },
  });
  const events = (await readFile(log, "utf8")).trim().split("\n");
  assert.deepEqual(events.slice(0, 2), ["candidate", "candidate"], "no measurement starts before both have finished");
  const runs = events.slice(2);
  assert.equal(runs.length, 6);
  const where = runs.map((line) => line.split(" ")[1]);
  for (let i = 0; i < runs.length; i += 2) {
    assert.deepEqual([runs[i], runs[i + 1]], [`start ${where[i]}`, `end ${where[i]}`], "one run ends before the next");
  }
  assert.equal(worktrees.includes(where[0]), false, "the first measurement is the baseline's own worktree");
  assert.deepEqual([where[2], where[4]], worktrees);
  assert.equal(outcome.winnerIndex, 1);
});

test("with Auto off a scored winner is preserved with its score and the checkout is left alone", async () => {
  // Breaks when: a score is treated as permission to apply, bypassing the existing Auto rule.
  const repo = await makeScoredRepo();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    ...candidates("180", "230"),
    autoApplyAllowed: false,
    score: lowerIsBetter,
  });
  try {
    assert.equal(outcome.winnerIndex, 0);
    assert.equal(outcome.applied, false);
    assert.equal(outcome.needsDecision, true);
    assert.match(outcome.rationale, /Best eligible score: 180\. Auto is off: preserved winning patch/);
    assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "250\n");
    const evidence = JSON.parse(await readFile(outcome.preservedPatches![0].evidencePath, "utf8"));
    assert.deepEqual([evidence.candidate, evidence.score, evidence.eligible], [1, 180, true]);
  } finally {
    if (outcome.preservedPatchesDir) await rm(outcome.preservedPatchesDir, { recursive: true, force: true });
  }
});

test("a comparative task still needs two measured candidates, even when the only one beats the baseline", async () => {
  // Breaks when: a score overrides the existing comparative-evidence rule and a lone candidate is applied.
  const repo = await makeScoredRepo();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Compare latency and decide which candidate is faster",
    ...candidates("180", { speed: "170", also: (worktree) => writeFile(join(worktree, "broken.txt"), "") }),
    verifyCommand: "node check.mjs",
    score: lowerIsBetter,
  });
  try {
    assert.equal(outcome.candidates[0].eligible, true);
    assert.equal(outcome.winnerIndex, null);
    assert.equal(outcome.applied, false);
    assert.equal(outcome.inconclusive, true);
    assert.equal(outcome.needsDecision, true);
    assert.match(outcome.rationale, /^Comparative evidence required: fewer than two candidates produced a score\./);
    assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "250\n");
  } finally {
    if (outcome.preservedPatchesDir) await rm(outcome.preservedPatchesDir, { recursive: true, force: true });
  }
});

test("cancelling before the measurements leaves every candidate unscored and applies nothing", async () => {
  // Breaks when: score runs ignore the tournament's signal and a cancelled tournament still applies a winner.
  const repo = await makeScoredRepo();
  const cancel = new AbortController();
  const plan = candidates("180", "230");
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    approaches: plan.approaches,
    runCandidate: async (input) => {
      const result = await plan.runCandidate(input);
      cancel.abort();
      return result;
    },
    signal: cancel.signal,
    score: lowerIsBetter,
  });
  assert.equal(outcome.score?.baseline, null);
  assert.match(outcome.score?.baselineError ?? "", /cancelled|aborted/i);
  assert.deepEqual(
    outcome.candidates.map((c) => [c.score, c.eligible]),
    [
      [undefined, false],
      [undefined, false],
    ],
  );
  assert.equal(outcome.winnerIndex, null);
  assert.equal(outcome.applied, false);
  assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "250\n");
});

test(
  "a score run whose cleanup cannot be confirmed stops the tournament before a winner is chosen and keeps that worktree",
  { skip: process.platform !== "linux" || process.arch !== "x64" },
  async () => {
    // Breaks when: an unconfirmed score run is treated as an ordinary failed measurement. The tournament would
    // then go on to pick and apply the other candidate while a process may still be running in that worktree.
    const repo = await makeScoredRepo();
    let stopped: Error | undefined;
    await runWorktreeTournament({
      repoRoot: repo,
      task: "Lower the latency",
      ...candidates({ speed: "180", also: (worktree) => writeFile(join(worktree, "orphan.txt"), "") }, "230"),
      // In the first candidate's worktree the command kills the helper that owns it, so no receipt is written.
      score: { ...lowerIsBetter, command: "if [ -f orphan.txt ]; then kill -9 $PPID; fi; node bench/score.mjs" },
    }).catch((error: Error) => {
      stopped = error;
    });
    const retained = /^Retained worktree (\S+): /.exec(stopped?.message ?? "")?.[1];
    const records = /Ownership records: (\S+)/.exec(stopped?.message ?? "")?.[1];
    try {
      assert.match(stopped?.message ?? "", /Score command cleanup unconfirmed/);
      assert.ok(retained && existsSync(retained), "the affected worktree is kept");
      assert.ok(records && existsSync(records), "its ownership records are kept");
      assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "250\n", "the other candidate was not applied");
      assert.equal(worktreeCount(repo), 2, "every other worktree was removed");
    } finally {
      if (retained) {
        execFileSync("git", ["-C", repo, "worktree", "remove", "--force", retained]);
        await rm(dirname(retained), { recursive: true, force: true });
      }
      if (records) await rm(records, { recursive: true, force: true });
    }
  },
);

test("without score a tournament result carries no score fields and restores nothing new", async () => {
  // Breaks when: scoring or the caller's protection leaks into a tournament that did not ask for it.
  const repo = await makeScoredRepo();
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Lower the latency",
    ...candidates(
      { speed: "240", also: (worktree) => writeFile(join(worktree, "bench", "score.mjs"), "console.log(1);\n") },
      "230",
    ),
    verifyCommand: "node check.mjs",
    applyWinner: false,
  });
  assert.equal("score" in outcome, false);
  for (const candidate of outcome.candidates) {
    for (const key of ["score", "eligible", "ineligibleReason", "protectedChanged"])
      assert.equal(key in candidate, false, key);
  }
  assert.deepEqual(outcome.candidates[0].changedFiles, ["bench/score.mjs", "speed.txt"]);
  assert.match(outcome.rationale, /^Selected Candidate \d \(cross-tests & smallest passing diff\)\.$/);
});
