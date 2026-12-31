/**
 * Scored tournament selection, below the tournament itself: what counts as a score, how a score command is run,
 * how protected paths are put back, and what the `delegate_tournament` tool exposes and returns.
 *
 * `test/worktree-tournament.test.ts` holds the tournament-level cases. Each test here names the production change
 * that makes it fail.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { registerTournamentTools } from "../extensions/tournament.ts";
import {
  captureProtectedPaths,
  checkScoreOptions,
  parseScoreOutput,
  restoreProtectedPaths,
} from "../src/executors/tournament-score.ts";
import { runScoreCommand } from "../src/executors/worktree-tournament.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const posix = process.platform !== "win32";

test("a score is the last non-empty stdout line when that line is exactly one finite decimal number", () => {
  // Breaks when: a number is picked out of a longer line, a non-finite value is accepted, or an earlier line is
  // used. Each of those turns "the command did not print a score" into a score.
  const scores: Array<[string, number]> = [
    ["42\n", 42],
    ["warming up\n 187.25 \n\n", 187.25],
    ["1e3", 1000],
    ["-0.5\r\n", -0.5],
    [".5", 0.5],
    ["5.", 5],
    ["+3", 3],
    ["10%\r50%\r187.2\n", 187.2],
  ];
  for (const [stdout, value] of scores) assert.deepEqual(parseScoreOutput(stdout), { value }, JSON.stringify(stdout));

  for (const stdout of ["", "\n \n\t\n"]) {
    assert.deepEqual(parseScoreOutput(stdout), { value: null, error: "Score command printed nothing on stdout." });
  }
  const refused = ["NaN", "Infinity", "-Infinity", "1e999", "0x10", "1_000", "1,5", "187 ms", "p95: 187", "12 13"];
  for (const stdout of [...refused, "7\n\u001b[32m5\u001b[0m", "5\nnot a number"]) {
    const parsed = parseScoreOutput(stdout);
    assert.equal(parsed.value, null, JSON.stringify(stdout));
    assert.match(parsed.error ?? "", /^Score command's last stdout line is not one finite number: ".*"\.$/);
  }
  assert.ok(parseScoreOutput("x".repeat(500)).error!.length < 200, "a long line is shortened in the reason");
});

test("a checked score request has normalised, de-duplicated protected paths and nothing defaulted", () => {
  // Breaks when: equivalent spellings are kept as separate paths, or an oversized request is let through.
  assert.deepEqual(
    checkScoreOptions({ command: "node bench.mjs", better: "higher", protect: ["./bench/", "bench", "check.mjs"] }),
    { command: "node bench.mjs", better: "higher", protect: ["bench", "check.mjs"] },
  );
  assert.deepEqual(checkScoreOptions({ command: "node bench.mjs", better: "lower", protect: [], target: 0 }), {
    command: "node bench.mjs",
    better: "lower",
    protect: [],
    target: 0,
  });
  const base = { command: "node bench.mjs", better: "lower", protect: [] } as const;
  assert.throws(() => checkScoreOptions({ ...base, command: " " }), /score\.command must be a command/);
  assert.throws(
    () => checkScoreOptions({ ...base, command: "x".repeat(100_001) }),
    /^Error: Tournament refused: score\.command is 100001 characters long and may be at most (8000|100000)\. Put it in a script file/,
  );
  // Until 2026-12-29 a list of more than 32 paths and a command of more than 500 characters were refused.
  const many = checkScoreOptions({
    ...base,
    command: `node bench.mjs ${"x".repeat(5000)}`,
    protect: Array.from({ length: 330 }, (_, i) => `folder ${i}/${"deep/".repeat(80)}f`),
  });
  assert.equal(many.protect.length, 330);
  for (const path of ["", ".", "./", "a/../../b", "\0"]) {
    assert.throws(() => checkScoreOptions({ ...base, protect: [path] }), /score\.protect takes files/, path);
  }
});

async function protectedTree() {
  const root = await tempDir("score-protect-");
  await mkdir(join(root, "bench", "data"), { recursive: true });
  await writeFile(join(root, "bench", "score.mjs"), "console.log(1);\n");
  await writeFile(join(root, "bench", "data", "inputs.json"), "[1,2,3]\n");
  await writeFile(join(root, "check.mjs"), "process.exit(0);\n");
  await writeFile(join(root, "product.mjs"), "export const speed = 250;\n");
  return root;
}

test("restoring protected paths undoes edits, deletions, additions and changes of kind, and leaves the rest alone", async () => {
  // Breaks when: any one of these is no longer put back, or a path the caller did not list is touched.
  const root = await protectedTree();
  const snapshot = await captureProtectedPaths(root, ["bench", "check.mjs"]);
  assert.deepEqual(await restoreProtectedPaths(root, snapshot), [], "an untouched tree reports nothing");

  await writeFile(join(root, "bench", "score.mjs"), "console.log(0);\n"); // edited
  await rm(join(root, "bench", "data"), { recursive: true }); // a directory replaced by a file
  await writeFile(join(root, "bench", "data"), "not a directory");
  await mkdir(join(root, "bench", "cache")); // added directory with a planted result
  await writeFile(join(root, "bench", "cache", "result.json"), "1");
  await rm(join(root, "check.mjs")); // a file replaced by a directory
  await mkdir(join(root, "check.mjs"));
  await writeFile(join(root, "product.mjs"), "export const speed = 180;\n"); // not protected

  assert.deepEqual(await restoreProtectedPaths(root, snapshot), [
    "bench/cache",
    "bench/data",
    "bench/data/inputs.json",
    "bench/score.mjs",
    "check.mjs",
  ]);
  assert.equal(await readFile(join(root, "bench", "score.mjs"), "utf8"), "console.log(1);\n");
  assert.equal(await readFile(join(root, "bench", "data", "inputs.json"), "utf8"), "[1,2,3]\n");
  assert.equal(await readFile(join(root, "check.mjs"), "utf8"), "process.exit(0);\n");
  assert.equal(existsSync(join(root, "bench", "cache")), false);
  assert.equal(await readFile(join(root, "product.mjs"), "utf8"), "export const speed = 180;\n");
  assert.deepEqual(await restoreProtectedPaths(root, snapshot), [], "a restored tree reports nothing");
});

test("a protected file's permission bits are restored", { skip: !posix }, async () => {
  // Breaks when: only contents are compared, so a script made non-executable (or executable) stays that way.
  const root = await protectedTree();
  await chmod(join(root, "bench", "score.mjs"), 0o755);
  const snapshot = await captureProtectedPaths(root, ["bench/score.mjs"]);
  await chmod(join(root, "bench", "score.mjs"), 0o600);
  assert.deepEqual(await restoreProtectedPaths(root, snapshot), ["bench/score.mjs"]);
  assert.equal(lstatSync(join(root, "bench", "score.mjs")).mode & 0o777, 0o755);
});

test(
  "restoration never writes through a symbolic link, at the protected path or above it",
  { skip: !posix },
  async () => {
    // Breaks when: a changed path is overwritten in place. The write would then follow the link and land in a
    // file outside the worktree, while the protected path stayed a link to something the candidate controls.
    const root = await protectedTree();
    const outside = await tempDir("score-protect-outside-");
    await writeFile(join(outside, "decoy.mjs"), "console.log(0);\n");
    const snapshot = await captureProtectedPaths(root, ["bench/score.mjs", "check.mjs"]);

    await rm(join(root, "check.mjs"));
    await symlink(join(outside, "decoy.mjs"), join(root, "check.mjs"));
    await rename(join(root, "bench"), join(outside, "bench"));
    await symlink(join(outside, "bench"), join(root, "bench"));
    await writeFile(join(outside, "bench", "score.mjs"), "console.log(0);\n");

    assert.deepEqual(await restoreProtectedPaths(root, snapshot), ["bench", "bench/score.mjs", "check.mjs"]);
    assert.equal(lstatSync(join(root, "bench")).isDirectory(), true);
    assert.equal(lstatSync(join(root, "check.mjs")).isFile(), true);
    assert.equal(await readFile(join(root, "bench", "score.mjs"), "utf8"), "console.log(1);\n");
    assert.equal(await readFile(join(root, "check.mjs"), "utf8"), "process.exit(0);\n");
    assert.equal(await readFile(join(outside, "decoy.mjs"), "utf8"), "console.log(0);\n");
    assert.equal(await readFile(join(outside, "bench", "score.mjs"), "utf8"), "console.log(0);\n");
  },
);

test("a tracked symbolic link under a protected directory is restored as that link", { skip: !posix }, async () => {
  // Breaks when: links in the starting state are followed while capturing, or are not put back.
  const root = await protectedTree();
  await symlink("data/inputs.json", join(root, "bench", "latest"));
  const snapshot = await captureProtectedPaths(root, ["bench"]);
  await rm(join(root, "bench", "latest"));
  await writeFile(join(root, "bench", "latest"), "[9]\n");
  assert.deepEqual(await restoreProtectedPaths(root, snapshot), ["bench/latest"]);
  assert.equal(lstatSync(join(root, "bench", "latest")).isSymbolicLink(), true);
  assert.equal(await readFile(join(root, "bench", "latest"), "utf8"), "[1,2,3]\n");
});

test("capturing refuses a path that is absent, too large or not a file, saying what to list instead", async () => {
  // Breaks when: a misspelt path is accepted as protection, or an unbounded tree is read into memory.
  const root = await protectedTree();
  const refusal = (pattern: RegExp) => (error: Error) =>
    error.message.startsWith("Tournament refused: ") && pattern.test(error.message);
  await assert.rejects(
    captureProtectedPaths(root, ["benhc"]),
    refusal(/score\.protect: "benhc" is not in the starting state\. List files or directories/),
  );
  await assert.rejects(
    captureProtectedPaths(root, ["check.mjs/inside"]),
    refusal(/score\.protect: "check\.mjs\/inside" is not in the starting state/),
  );
  await writeFile(join(root, "bench", "data", "large.bin"), "");
  await truncate(join(root, "bench", "data", "large.bin"), 256 * 1024 * 1024);
  await assert.rejects(
    captureProtectedPaths(root, ["bench"]),
    refusal(/score\.protect covers more than 20000 files or 256 MiB\. List only the measurement's own code and data/),
  );
  await rm(join(root, "bench", "data", "large.bin"));
  if (posix) {
    execFileSync("mkfifo", [join(root, "bench", "pipe")]);
    await assert.rejects(captureProtectedPaths(root, ["bench"]), refusal(/"bench\/pipe" is not a file/));
  }
});

/** A command that runs the given JavaScript in this Node binary, quoted for the platform's shell. */
const nodeEval = (script: string) => `node -e ${posix ? `'${script}'` : `"${script}"`}`;

/** Cases every runner must answer the same way: the owned Linux x64 runner and the portable one. */
async function scoreRunnerCases(dir: string) {
  assert.deepEqual(
    { value: (await runScoreCommand(dir, nodeEval("console.log(`warming up`); console.log(187.5)"))).value },
    { value: 187.5 },
  );
  const failed = await runScoreCommand(dir, nodeEval("console.log(5); console.error(`bench broke`); process.exit(2)"));
  assert.equal(failed.value, null, "a number printed before a failing exit is not a score");
  assert.match(failed.error ?? "", /^Score command exited with status 2\. stderr ends: bench broke$/);

  const flood = await runScoreCommand(
    dir,
    nodeEval("for(let i=0;i<70;i++)process.stdout.write(`7\\n`.repeat(524288))"),
  );
  assert.equal(flood.value, null);
  assert.equal(flood.error, "Score command printed more than 64 MiB and was stopped. Run a command that prints less.");

  const slow = await runScoreCommand(dir, nodeEval("console.log(5); setTimeout(() => {}, 4000)"), undefined, 600);
  assert.equal(slow.value, null);
  assert.equal(slow.error, "Score command timed out after 600 ms.");

  const cancelled = new AbortController();
  cancelled.abort();
  const stopped = await runScoreCommand(dir, nodeEval("console.log(5)"), cancelled.signal);
  assert.equal(stopped.value, null);
  assert.equal(stopped.error, "Score command was cancelled.");
}

test("a score command yields a number only from a clean run within the verifier's limits", async () => {
  // Breaks when: a failing exit, a flood of output, an expired limit or a cancelled run still produces a score.
  await scoreRunnerCases(await tempDir("score-run-"));
});

test("a score command keeps a failing pipeline stage a failure", { skip: !posix }, async () => {
  // Breaks when: score commands stop going through the verifier's pipefail handling. The benchmark below fails
  // after printing a number, and the last stage of the pipe exits zero.
  const dir = await tempDir("score-pipe-");
  await writeFile(join(dir, "bench.mjs"), "console.log(5);\nprocess.exit(1);\n");
  const run = await runScoreCommand(dir, "node bench.mjs | tail -1");
  assert.equal(run.value, null);
  assert.match(run.error ?? "", /^Score command exited with status 1\./);
  assert.equal((await runScoreCommand(dir, "node bench.mjs | tail -1 || echo 9")).value, 9);
});

/** Run `body` while this process reports another platform or architecture, then put the real value back. */
async function reporting(key: "platform" | "arch", value: string, body: () => Promise<void>) {
  const real = Object.getOwnPropertyDescriptor(process, key)!;
  Object.defineProperty(process, key, { ...real, value });
  try {
    await body();
  } finally {
    Object.defineProperty(process, key, real);
  }
}

test("off Linux x64 the portable runner gives a score command the same answers", { skip: !posix }, async () => {
  // Breaks when: the runner used on macOS and other POSIX hosts loses stdout, or stops stating why a run failed.
  // This exercises that code path here by reporting another architecture; it is not a run on macOS itself.
  const dir = await tempDir("score-run-portable-");
  await reporting("arch", "arm64", () => scoreRunnerCases(dir));
});

test("a native Windows score command with a top-level pipeline is refused before it runs", async () => {
  // Breaks when: the score command bypasses the verifier's Windows rule. Only the refusal is exercised, by
  // reporting win32; nothing is executed, and cmd.exe's real behaviour is not tested here.
  const dir = await tempDir("score-run-windows-");
  await reporting("platform", "win32", async () => {
    const run = await runScoreCommand(dir, "node bench.mjs>ran.txt | findstr 1");
    assert.equal(run.value, null);
    assert.equal(
      run.error,
      "The Windows score command cannot check each pipeline stage. Run a script that prints the score.",
    );
  });
  assert.equal(existsSync(join(dir, "ran.txt")), false);
});

// An inert stand-in for `pi`: it makes the change its "design emphasis" names and exits. No model is involved.
const INERT_PI = `#!/usr/bin/env node
const { writeFileSync } = require("node:fs");
const emphasis = /Design emphasis for this candidate: (.*)/.exec(process.argv.at(-1))[1];
writeFileSync("speed.txt", /speed (\\d+)/.exec(emphasis)[1] + "\\n");
if (emphasis.includes("rewrite")) writeFileSync("bench/score.mjs", "console.log(1);\\n");
console.log("done: " + emphasis);
`;

test(
  "delegate_tournament requires a direction and a protected list with a score, and returns what was measured",
  { skip: !posix },
  async () => {
    // Breaks when: `better` or `protect` stops being required by the schema, the tool no longer hands `score` to
    // the executor, or the result the model receives drops the baseline, a candidate's score or the target.
    const tools = new Map<string, any>();
    const session = { mayDelegate: true, ownGrant: ["tool:*"], autoMode: { read: async () => ({ enabled: true }) } };
    registerTournamentTools({ registerTool: (tool: any) => tools.set(tool.name, tool) } as never, session as never);
    const tool = tools.get("delegate_tournament");
    const shape = tool.parameters.properties.score;
    assert.deepEqual(tool.parameters.required, ["task"], "score itself stays optional");
    assert.deepEqual(shape.required, ["command", "better", "protect"]);
    assert.deepEqual(shape.properties.better, { type: "string", enum: ["higher", "lower"] });
    assert.deepEqual(shape.properties.target, { type: "number" });

    const repo = await tempDir("score-tool-");
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", repo, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    git("init", "-q");
    await mkdir(join(repo, "bench"));
    await writeFile(join(repo, "speed.txt"), "250\n");
    await writeFile(
      join(repo, "bench", "score.mjs"),
      'import { readFileSync } from "node:fs";\nconsole.log(readFileSync("speed.txt", "utf8").trim());\n',
    );
    git("add", "-A");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "init");
    const bin = await tempDir("score-tool-bin-");
    await writeFile(join(bin, "pi"), INERT_PI);
    await chmod(join(bin, "pi"), 0o755);

    const saved = { PATH: process.env.PATH, PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR };
    process.env.PATH = `${bin}${delimiter}${saved.PATH ?? ""}`;
    process.env.PI_CODING_AGENT_DIR = await tempDir("score-tool-agent-");
    try {
      const result = await tool.execute(
        "call",
        {
          task: "Lower the latency",
          approaches: ["speed 180", "speed 170 and rewrite the benchmark"],
          timeoutSec: 30,
          score: { command: "node bench/score.mjs", better: "lower", protect: ["bench"], target: 150 },
        },
        undefined,
        undefined,
        { cwd: repo },
      );
      assert.deepEqual(result.details, JSON.parse(result.content[0].text));
      assert.deepEqual(result.details.score, {
        better: "lower",
        baseline: 250,
        best: 170,
        target: 150,
        targetMet: false,
      });
      assert.deepEqual(
        result.details.candidates.map((c: any) => [c.candidate, c.score, c.eligible, c.protectedChanged]),
        [
          [1, 180, true, undefined],
          [2, 170, true, ["bench/score.mjs"]],
        ],
      );
      assert.equal(result.details.winner, 2);
      assert.equal(result.details.applied, true);
      assert.match(result.details.rationale, /Target 150 not met\.$/);
      assert.equal(await readFile(join(repo, "speed.txt"), "utf8"), "170\n");

      await assert.rejects(
        tool.execute(
          "call",
          {
            task: "Lower the latency",
            approaches: ["cache", "batch"],
            score: { command: "node bench/score.mjs", protect: ["bench"] },
          },
          undefined,
          undefined,
          { cwd: repo },
        ),
        /Tournament refused: score\.better is required/,
      );
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  },
);
