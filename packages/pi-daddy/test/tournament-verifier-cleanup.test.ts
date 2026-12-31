import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { runScoreCommand, runVerifyCommand } from "../src/executors/worktree-tournament.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

type Identity = { role: string; pid: number; start: string };

const fixture = `import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
const role = process.argv[2];
process.on("SIGTERM", () => {});
const stat = readFileSync("/proc/self/stat", "utf8");
const start = stat.slice(stat.lastIndexOf(") ") + 2).split(" ")[19];
appendFileSync("processes", JSON.stringify({role, pid: process.pid, start}) + "\\n");
if (role === "worker") {
  spawn(process.execPath, ["tree.mjs", "grandchild"], { detached: true, stdio: "ignore" }).unref();
}
// Only used to release this fixture if the assertion or the baseline implementation fails.
setInterval(() => { if (existsSync("release")) process.exit(0); }, 20);
setTimeout(() => process.exit(2), 30_000);
`;

function identities(root: string): Identity[] {
  const file = join(root, "processes");
  return existsSync(file)
    ? readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];
}

function stillPresent(id: Identity): boolean {
  try {
    const stat = readFileSync(`/proc/${id.pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(") ") + 2).split(" ")[19] === id.start;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

for (const end of ["timeout", "abort"] as const) {
  test(
    `tournament verifier ${end} reaps a detached grandchild and leaves a same-directory sibling alone`,
    {
      skip: process.platform !== "linux" || process.arch !== "x64",
      timeout: 25_000,
    },
    async () => {
      const root = await tempDir("tournament-verifier-tree-");
      await writeFile(join(root, "tree.mjs"), fixture);
      const sibling = spawn(process.execPath, ["tree.mjs", "sibling"], { cwd: root, stdio: "ignore" });
      const siblingExit = once(sibling, "exit");
      const abort = new AbortController();
      // A TERM trap that exits zero must not convert an expired verification into a pass.
      const command = `trap 'echo TERM > shell-ended; exit 0' TERM; node tree.mjs worker | node tree.mjs pipe & wait`;
      const result = runVerifyCommand(root, command, abort.signal, end === "timeout" ? 5000 : 20_000);
      try {
        const deadline = Date.now() + 4500;
        while (identities(root).length < 4 && Date.now() < deadline) await delay(20);
        const ids = identities(root);
        assert.deepEqual(ids.map((id) => id.role).sort(), ["grandchild", "pipe", "sibling", "worker"]);
        if (end === "abort") abort.abort();
        const check = await result;
        const survivors = ids.filter((id) => id.role !== "sibling" && stillPresent(id));
        const siblingPresent = stillPresent(ids.find((id) => id.role === "sibling")!);
        assert.deepEqual(
          { passed: check.passed, survivors, siblingPresent },
          { passed: false, survivors: [], siblingPresent: true },
          "interrupted verification must fail, reap only its own identities and settle before returning",
        );
        assert.equal(check.exitCode, null);
        assert.match(check.output, end === "timeout" ? /timed out after 5000 ms/i : /cancelled/i);
      } finally {
        abort.abort();
        await writeFile(join(root, "release"), "");
        await Promise.all([result, siblingExit]);
        // The old implementation returns before its TERM-resistant children exit. Keep the release
        // marker in place until each fixture has observed it, even when the regression test fails.
        const deadline = Date.now() + 2000;
        while (identities(root).some(stillPresent) && Date.now() < deadline) await delay(20);
      }
    },
  );
}

test(
  "verifier with timeout zero accepts stdout and stderr up to their independent limits",
  {
    skip: process.platform !== "linux" || process.arch !== "x64",
  },
  async () => {
    const root = await tempDir("tournament-verifier-streams-");
    const command = `node -e 'setTimeout(() => {
    process.stdout.write("a".repeat(256 * 1024));
    process.stderr.write("b".repeat(256 * 1024));
  }, 30)'`;
    const check = await runVerifyCommand(root, command, undefined, 0);
    assert.equal(check.passed, true, check.output.slice(-200));
    assert.equal(check.exitCode, 0);
    assert.equal(
      check.output,
      `[Only the last 100000 of ${2 * 256 * 1024 + 1} characters are below.]\n${"b".repeat(100_000)}`,
    );
  },
);

test(
  "verifier rejects overflow on either output stream even if the command exits zero",
  {
    skip: process.platform !== "linux" || process.arch !== "x64",
  },
  async () => {
    const root = await tempDir("tournament-verifier-overflow-");
    for (const stream of ["stdout", "stderr"]) {
      const check = await runVerifyCommand(root, `node -e 'process.${stream}.write("x".repeat(64 * 1024 * 1024 + 1))'`);
      assert.equal(check.passed, false, stream);
      assert.match(check.output, /Verifier printed more than 64 MiB and was stopped\./);
      assert.ok(check.output.length <= 100_100);
    }
  },
);

test(
  "a timed-out score command reaps its detached grandchild and is no score, like a verifier",
  {
    skip: process.platform !== "linux" || process.arch !== "x64",
    timeout: 25_000,
  },
  async () => {
    // Breaks when: score commands run outside the owned runner on Linux x64. Their descendants would then
    // outlive the measurement, and the shell's zero exit after TERM would be read as a clean run with a score.
    const root = await tempDir("tournament-score-tree-");
    await writeFile(join(root, "tree.mjs"), fixture);
    const command = `trap 'echo 7; exit 0' TERM; node tree.mjs worker | node tree.mjs pipe & wait`;
    const result = runScoreCommand(root, command, undefined, 5000);
    try {
      const deadline = Date.now() + 4500;
      while (identities(root).length < 3 && Date.now() < deadline) await delay(20);
      const ids = identities(root);
      assert.deepEqual(ids.map((id) => id.role).sort(), ["grandchild", "pipe", "worker"]);
      const measured = await result;
      assert.deepEqual(
        { value: measured.value, error: measured.error, survivors: ids.filter(stillPresent) },
        { value: null, error: "Score command timed out after 5000 ms.", survivors: [] },
      );
    } finally {
      await writeFile(join(root, "release"), "");
      await result;
      const deadline = Date.now() + 2000;
      while (identities(root).some(stillPresent) && Date.now() < deadline) await delay(20);
    }
  },
);
