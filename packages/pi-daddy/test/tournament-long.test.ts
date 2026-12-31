/**
 * What a tournament does with large real work: long tasks, large files, many new files, much test output. Until
 * 2026-12-29 each of these was cut or left out, mostly without a word, and work that was already paid for was lost.
 * No model runs. Each test names the change that breaks it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { judgePassingCandidates, registerTournamentTools } from "../extensions/tournament.ts";
import { candidateOutputReader, runPiCandidate } from "../extensions/tournament-candidate.ts";
import {
  runScoreCommand,
  runVerifyCommand,
  runWorktreeTournament,
  type CandidateRunResult,
} from "../src/executors/worktree-tournament.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const posix = process.platform !== "win32";
const nodeEval = (script: string) => `node -e ${posix ? `'${script}'` : `"${script}"`}`;
const gitIn = (repo: string, ...args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** Lines that differ, so no diff can make them small. */
const lines = (name: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${name} line ${i} says "привет" and more\n`).join("");

async function makeRepo() {
  const repo = await tempDir("long-tournament-");
  gitIn(repo, "init", "-q");
  gitIn(repo, "config", "core.autocrlf", "false");
  await writeFile(join(repo, "page.txt"), "plain\n");
  await writeFile(join(repo, "big.txt"), "small so far\n");
  gitIn(repo, "add", "-A");
  gitIn(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "init");
  return repo;
}

test("a winner arrives whole: a change of more than 512 KiB and every one of 40 new files", async () => {
  // Breaks when: collectWorktreeChanges looks at a limited number of new files again, or a diff that is larger than
  // git's buffer counts as "no change".
  const repo = await makeRepo();
  const rewritten = lines("new", 20_000);
  assert.ok(rewritten.length > 700_000);
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Write the pages",
    approaches: ["all pages", "nothing"],
    runCandidate: async ({ index, worktree }) => {
      if (index === 0) {
        await writeFile(join(worktree, "big.txt"), rewritten);
        for (let i = 0; i < 40; i++) await writeFile(join(worktree, `page-${i}.txt`), lines(`page ${i}`, 1000));
      }
      return { ok: true, summary: "" };
    },
  });
  const [all] = outcome.candidates;
  assert.equal(outcome.winnerIndex, 0, outcome.rationale);
  assert.equal(all.changedFiles.length, 41);
  assert.equal(await readFile(join(repo, "big.txt"), "utf8"), rewritten);
  for (let i = 0; i < 40; i++)
    assert.equal(await readFile(join(repo, `page-${i}.txt`), "utf8"), lines(`page ${i}`, 1000), `page ${i}`);
  assert.ok(all.diff.includes("new line 19999 says"), "the diff has the end of the large change");
  assert.ok(all.diff.includes("page 39 line 999 says"), "and the last line of the last new file");
});

test("new files that a tournament does not take are named", async () => {
  // Breaks when: a new file that begins with a dot or ends in .log is left out without a word again. The working copy
  // of the candidate is deleted afterwards, so nobody could know that a part of the work is gone.
  const repo = await makeRepo();
  await writeFile(join(repo, ".env"), "of the person\n");
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Add the checks",
    approaches: ["with a workflow", "nothing"],
    runCandidate: async ({ index, worktree }) => {
      if (index === 0) {
        await mkdir(join(worktree, ".github"));
        await writeFile(join(worktree, ".github", "checks.yml"), "on: push\n");
        await writeFile(join(worktree, "run.log"), "done\n");
        await writeFile(join(worktree, "check.txt"), "checked\n");
      }
      return { ok: true, summary: "" };
    },
  });
  assert.deepEqual(outcome.candidates[0].changedFiles, ["check.txt"]);
  assert.deepEqual(outcome.candidates[0].leftOut, [".github/checks.yml", "run.log"]);
  assert.equal(outcome.candidates[1].leftOut, undefined);
});

test("candidates start from the person's uncommitted files, however large, and apply on top of them", async () => {
  // Breaks when: snapshotParentWorkspace leaves out a file because of its size. The candidate then starts from the
  // last commit, and applying its version throws the person's own uncommitted text away.
  const repo = await makeRepo();
  const mine = lines("mine", 60_000);
  assert.ok(mine.length > 2 * 1024 * 1024);
  await writeFile(join(repo, "big.txt"), mine);
  await writeFile(join(repo, "notes.txt"), mine);
  let started = "";
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Add a line",
    approaches: ["add it", "nothing"],
    runCandidate: async ({ index, worktree }) => {
      if (index === 0) {
        started = await readFile(join(worktree, "notes.txt"), "utf8");
        await writeFile(join(worktree, "big.txt"), (await readFile(join(worktree, "big.txt"), "utf8")) + "added\n");
      }
      return { ok: true, summary: "" };
    },
  });
  assert.equal(started, mine, "an untracked file is there");
  assert.equal(outcome.applied, true, outcome.rationale);
  assert.equal(await readFile(join(repo, "big.txt"), "utf8"), mine + "added\n");
});

test("files whose names have other than English letters are copied, applied and kept like any other", async () => {
  // Breaks when: Git writes such a name in its own way again ("\321\201…"). No file has that name, so it was missing
  // without a word: in what a candidate starts with, in what the winner brings, and in the patch of an exploring run.
  const repo = await makeRepo();
  await writeFile(join(repo, "страница.txt"), "committed\n");
  gitIn(repo, "add", "-A");
  gitIn(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "page");
  await writeFile(join(repo, "страница.txt"), "mine\n");
  await writeFile(join(repo, "Übersicht neu.txt"), "notes\n");
  const run = (explore: boolean) =>
    runWorktreeTournament({
      repoRoot: repo,
      task: "Add a line",
      approaches: ["add it", "nothing"],
      ...(explore ? { explore: true } : {}),
      runCandidate: async ({ index, worktree }) => {
        const page = await readFile(join(worktree, "страница.txt"), "utf8");
        assert.equal(page + (await readFile(join(worktree, "Übersicht neu.txt"), "utf8")), "mine\nnotes\n");
        if (index === 0) {
          await writeFile(join(worktree, "страница.txt"), page + "added\n");
          await writeFile(join(worktree, "новый файл.txt"), "new\n");
        }
        return { ok: true, summary: "" };
      },
    });
  const [shown] = (await run(true)).candidates;
  assert.equal(shown.error ?? shown.patchProblem, undefined);
  assert.match(await readFile(shown.patch!, "utf8"), /^\+added$[^]*^\+new$|^\+new$[^]*^\+added$/m);
  const outcome = await run(false);
  assert.deepEqual(outcome.candidates[0].changedFiles, ["новый файл.txt", "страница.txt"]);
  assert.equal(outcome.applied, true, outcome.rationale);
  assert.equal(await readFile(join(repo, "страница.txt"), "utf8"), "mine\nadded\n");
  assert.equal(await readFile(join(repo, "новый файл.txt"), "utf8"), "new\n");
});

test("a file that the person renamed is there under its new name, with the person's text", async () => {
  // Breaks when: git status names it "old -> new" again. No file has that name, so the candidate did not get it.
  const repo = await makeRepo();
  await writeFile(join(repo, "big.txt"), lines("mine", 100));
  gitIn(repo, "add", "-A");
  gitIn(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "text");
  gitIn(repo, "mv", "big.txt", "renamed.txt");
  await writeFile(join(repo, "renamed.txt"), lines("mine", 100) + "my last line\n");
  let started = "";
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Add a line",
    approaches: ["add it", "nothing"],
    runCandidate: async ({ index, worktree }) => {
      if (index === 0) {
        started = await readFile(join(worktree, "renamed.txt"), "utf8");
        await writeFile(join(worktree, "renamed.txt"), started + "added\n");
      }
      return { ok: true, summary: "" };
    },
  });
  assert.ok(started.endsWith("my last line\n"), outcome.candidates[0].error);
  assert.deepEqual(outcome.candidates[0].changedFiles, ["renamed.txt"]);
  assert.ok((await readFile(join(repo, "renamed.txt"), "utf8")).endsWith("my last line\nadded\n"));
});

test("the text of a candidate that is kept for the person is whole, and names what is not text", async () => {
  // Breaks when: the preserved patch is cut again (it was at 32,000 characters, and new files at 12,000), or leaves
  // a file out without a word.
  const repo = await makeRepo();
  const long = lines("kept", 5000);
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "Redesign the page",
    approaches: ["long", "short"],
    autoApplyAllowed: false,
    runCandidate: async ({ index, worktree }) => {
      await writeFile(join(worktree, "page.txt"), index === 0 ? long : "short\n");
      if (index === 0) {
        await writeFile(join(worktree, "new.txt"), long);
        await writeFile(join(worktree, "picture.bin"), Buffer.from([1, 0, 2, 0]));
      }
      return { ok: true, summary: "" };
    },
  });
  assert.equal(outcome.applied, false);
  const patch = await readFile(outcome.preservedPatches![0].patchPath, "utf8");
  assert.ok(patch.includes(`+++ b/new.txt\n${long}`), "the new file is there from its first to its last line");
  assert.ok(patch.includes("+kept line 4999 says"), "so is the last line of the changed file");
  assert.match(patch, /^\(new file b\/picture\.bin: 4 bytes, not text, so it is not shown here\)$/m);
});

test("a test run that prints 2 MiB still passes, and what is kept of it says what is missing", async () => {
  // Breaks when: the verifier's room is small again. A long but passing test run then counted as a failed one.
  const dir = await tempDir("long-verifier-");
  const chatty = nodeEval("for(let i=0;i<2048;i++)console.log(`x`.repeat(1023));console.log(`all passed`)");
  const check = await runVerifyCommand(dir, chatty);
  assert.equal(check.passed, true, check.output.slice(-300));
  assert.match(check.output, /^\[Only the last 100000 of 20\d{5} characters are below\.\]\n/);
  assert.match(check.output, /all passed$/);
  const score = await runScoreCommand(
    dir,
    nodeEval("for(let i=0;i<2048;i++)console.log(`x`.repeat(1023));console.log(7)"),
  );
  assert.equal(score.value, 7);
});

test("a command that Windows or Linux could not start is refused before anything is paid for", async () => {
  // Breaks when: the length is not checked. Every candidate would then run and "fail" its verification.
  const repo = await makeRepo();
  const most = posix ? 100_000 : 8_000;
  let started = 0;
  const run = (verifyCommand: string) =>
    runWorktreeTournament({
      repoRoot: repo,
      task: "x",
      approaches: ["a", "b"],
      verifyCommand,
      runCandidate: async () => ({ ok: ++started > 0, summary: "" }),
    });
  await assert.rejects(
    run(`node check.mjs ${"x".repeat(most)}`),
    new RegExp(
      `^Error: Tournament refused: verifyCommand is ${most + 15} characters long and may be at most ${most}\\. ` +
        "Put it in a script file and run that\\. Nothing was started\\.$",
    ),
  );
  assert.equal(started, 0);
  await run(`node -e 0 ${"x".repeat(6000)}`);
  assert.equal(started, 2, "a command of 6,000 characters runs");
});

const candidate = (index: number, diff: string, verifyOutput = "ok") =>
  ({ index, approach: `a${index}`, changedFiles: ["x.ts"], verifyOutput, diff }) as unknown as CandidateRunResult;

async function askJudge(task: string, candidates: CandidateRunResult[], rationale = "It is better.") {
  let prompt = "";
  const answer = { content: [{ type: "text", text: JSON.stringify({ winner: 2, rationale }) }] };
  const ctx = {
    model: { provider: "fixture", id: "active" },
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id }),
      streamSimple: (_model: unknown, context: { messages: { content: { text: string }[] }[] }) => {
        prompt = context.messages[0]!.content[0]!.text;
        return { result: async () => answer };
      },
    },
  } as unknown as ExtensionContext;
  return { verdict: await judgePassingCandidates(ctx, task, candidates), prompt: () => prompt };
}

test("the judge sees the whole task and the whole changes, and is told when a change is too long for it", async () => {
  // Breaks when: the judge's material is cut without a word: the task at 3,000 characters, a diff at 8,000.
  const task = lines("task", 2000),
    diff = lines("diff", 1800),
    reason = "because ".repeat(200);
  assert.ok(diff.length > 60_000);
  const whole = await askJudge(task, [candidate(0, diff), candidate(1, "+small")], reason);
  assert.ok(whole.prompt().includes(task));
  assert.ok(whole.prompt().includes(diff));
  assert.doesNotMatch(whole.prompt(), /Only the/);
  assert.deepEqual(whole.verdict, { winnerIndex: 1, rationale: reason });

  const huge = lines("huge", 20_000);
  const { prompt } = await askJudge(task, [candidate(0, huge), candidate(1, "+small"), candidate(2, "+tiny")]);
  assert.ok(prompt().length < task.length + 300_000);
  const note = `[Only the first 80000 of ${huge.length} characters of this diff are above. If the rest could decide, answer inconclusive.]`;
  assert.ok(prompt().includes(note));

  // Breaks when: a lock file, which Git names before src/, hides the lines that make the difference.
  const lock = `diff --git a/package-lock.json b/package-lock.json\n--- a/package-lock.json\n${huge}`;
  const changed = "diff --git a/src/app.ts b/src/app.ts\n@@ -1 +1 @@\n-slow\n+quick\n";
  const added = "\n--- /dev/null\n+++ b/src/new.ts\nthe new file 😀";
  const judged = await askJudge(task, [candidate(0, lock + changed + added), candidate(1, "+small")]);
  assert.ok(judged.prompt().includes("-slow\n+quick\n"));
  assert.ok(judged.prompt().includes("+++ b/src/new.ts\nthe new file 😀"));
  assert.match(
    judged.prompt(),
    /Only the first 119\d{3} of \d{6} characters of this file's diff are above\. If the rest/,
  );
});

test("a judge with a small model gets less, and a judge that could not answer is not passed over in silence", async () => {
  // Breaks when: every judge gets what only a large model holds, or the person reads "smallest passing diff" and not
  // that nobody compared the candidates.
  const huge = lines("huge", 20_000);
  let prompt = "";
  const refused = "prompt is too long: 70000 tokens > 64000 maximum";
  const ctx = {
    model: { provider: "local", id: "small", contextWindow: 64_000 },
    modelRegistry: {
      streamSimple: (_model: unknown, context: { messages: { content: { text: string }[] }[] }) => {
        prompt = context.messages[0]!.content[0]!.text;
        return { result: async () => ({ content: [], stopReason: "error", errorMessage: refused }) };
      },
    },
  } as unknown as ExtensionContext;
  const verdict = await judgePassingCandidates(ctx, "Pick one", [candidate(0, huge), candidate(1, "+small")]);
  assert.ok(prompt.length > 60_000 && prompt.length < 130_000, String(prompt.length));
  assert.deepEqual(verdict, {
    winnerIndex: 1,
    rationale: `Selected smallest clean passing diff. The judge gave no usable answer: ${refused}`,
  });
});

test("what a candidate says at the end is kept whole", () => {
  // Breaks when: candidateOutputReader().summary() keeps only the last 1,500 characters.
  const text = lines("I built", 200).trim();
  const reader = candidateOutputReader();
  reader.line(
    JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text }] } }),
  );
  assert.equal(reader.summary(), text);
});

test("very long lines of a candidate are read as they come, and no letter breaks", { timeout: 60_000 }, async (t) => {
  // Breaks when: the whole unfinished line is split again at every piece that comes. Pi's last line repeats all
  // messages of the run; for 64 MiB that took 11 seconds in which the window stood still. Or when a letter that
  // falls between two pieces of the error output is broken.
  const root = await tempDir("candidate-lines-");
  const cli = join(root, "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js");
  mkdirSync(dirname(cli), { recursive: true });
  const script = process.argv[1];
  t.after(() => (process.argv[1] = script!));
  process.argv[1] = cli;
  const run = async (code: string) => {
    writeFileSync(cli, code);
    let longest = 0,
      last = performance.now();
    const clock = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 20);
    const input = { task: "x", approach: "y", worktree: root, thinking: "low", timeoutMs: 50_000 };
    const result = await runPiCandidate(input).finally(() => clearInterval(clock));
    return { ...result, longest };
  };
  const answer = { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "built it 😀" }] };
  const built = await run(
    `process.stdout.write(${JSON.stringify(JSON.stringify({ type: "message_end", message: answer }) + "\n")});\n` +
      `process.stdout.write('{"type":"agent_end","messages":"' + "x".repeat(64 * 1024 * 1024) + '"}\\n');\n`,
  );
  assert.equal(built.summary, "built it 😀");
  assert.ok(built.longest < 1500, `the window stood still for ${Math.round(built.longest)} ms`);
  const failed = await run(
    `process.exitCode = 1;\nprocess.stderr.write(Buffer.from([0x61, 0xc3]));\n` +
      `setTimeout(() => process.stderr.write(Buffer.from([0xa9, 0x62])), 300);\n`,
  );
  assert.equal(failed.error, "aéb");
});

test("the tools name no length and no number of files for what the model writes", () => {
  // Breaks when: a maxLength or a maxItems comes back. The two that stay are the numbers of candidates.
  const tools = new Map<string, any>();
  registerTournamentTools({ registerTool: (tool: any) => tools.set(tool.name, tool) } as never, {} as never);
  const text = (name: string) => JSON.stringify(tools.get(name).parameters);
  assert.doesNotMatch(text("delegate_tournament"), /maxLength/);
  assert.deepEqual(text("delegate_tournament").match(/"maxItems":\d+/g), ['"maxItems":6']);
  assert.doesNotMatch(text("quick_review"), /maxLength|maxItems/);
});

test("uncommitted files that are too large to copy stop the tournament or are named, and stay as they are", async () => {
  // Breaks when: a changed file beyond the room is left out, so the winner would replace it with a version of the last
  // commit, or an untracked one is left out without a word.
  const repo = await makeRepo();
  const grow = (name: string) =>
    execFileSync(process.execPath, [
      "-e",
      `require("node:fs").closeSync(require("node:fs").openSync(process.argv[1], "a"));` +
        `require("node:fs").truncateSync(process.argv[1], 257 * 1024 * 1024)`,
      join(repo, name),
    ]);
  let started = 0;
  const run = () =>
    runWorktreeTournament({
      repoRoot: repo,
      task: "x",
      approaches: ["a", "b"],
      runCandidate: async ({ worktree }) => {
        started++;
        assert.equal(existsSync(join(worktree, "film.bin")), false);
        await writeFile(join(worktree, "page.txt"), "done\n");
        return { ok: true, summary: "" };
      },
    });
  grow("film.bin");
  const outcome = await run();
  assert.equal(outcome.applied, true);
  assert.deepEqual(outcome.notCopied, ["film.bin"]);
  grow("big.txt");
  started = 0;
  await assert.rejects(
    run(),
    /^Error: Tournament refused: the uncommitted changes have more than 256 MiB together \(big\.txt: 257 MiB\), and every candidate starts with a copy of them\. Commit big\.txt or undo its change, and call again\. Nothing was started\.$/,
  );
  assert.equal(started, 0);
  for (const name of ["film.bin", "big.txt"]) assert.equal((await stat(join(repo, name))).size, 257 * 1024 * 1024);
});
