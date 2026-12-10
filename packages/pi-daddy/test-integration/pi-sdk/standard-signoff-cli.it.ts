/**
 * Standard's sign-off is armed by the delivered change in a real session: the actual Pi CLI in JSON print mode, as
 * the ambition benchmark runs it, with pi-daddy's own extension (`extensions/grants.ts`), Pi's own skill discovery
 * and the scripted provider of `settle-exit-extension.ts` (two 50-line files written, an answer, then every later
 * call fails like a lost network). No network, no credential. AGENTS.md decision of 2026-12-03.
 *
 * The SDK tests beside this one give the rule a hand-made owner; this one checks the rule's conditions against the
 * session pi-daddy really builds. Breaks if signoffFollowsDelivery (extensions/final-review.ts) stops matching that
 * session (its `definitions`, `mayDelegate`, `maxDepth`, or the active `delegate` tool work-mode.ts looks for), so
 * the hold never comes; or if it stops requiring a spawnable `review` definition, so a session with nobody to ask
 * is held and ends BLOCKED on every two-file change.
 */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MODEL, PROVIDER } from "./scripted-provider.ts";

const cli =
  process.env.DADDY_TEST_PI_CLI ??
  fileURLToPath(new URL("./cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")));
const daddy = fileURLToPath(new URL("../../extensions/grants.ts", import.meta.url));
const provider = fileURLToPath(new URL("./settle-exit-extension.ts", import.meta.url));
const REVIEW_SKILL =
  "---\nname: review\ndescription: Use to review code before it lands.\nallowed-tools: read, grep, find, ls\n---\n" +
  "Review the change against the request.\n";

/**
 * A `git` that answers as Git 2.45 and newer do when `add -u` is given a pathspec that matches no tracked file, and
 * is the machine's own Git otherwise (decision 2026-12-10). Returns the directory to put first on PATH.
 */
function git245(root: string): string {
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const bin = join(root, "git-2-45");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "git"),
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
  chmodSync(join(bin, "git"), 0o755);
  return bin;
}

/**
 * One Standard request ("write two files") through the CLI; the custom entries it appended, in order. `fromScratch`
 * starts in a repository whose one commit is empty, as a benchmark task with no starting files does, under the Git
 * of `git245`.
 */
async function standardRequest(t: test.TestContext, reviewSkill: string | undefined, fromScratch = false) {
  const root = mkdtempSync(join(tmpdir(), "daddy-standard-signoff-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const agent = join(root, "agent"),
    cwd = join(root, "work");
  mkdirSync(agent);
  mkdirSync(cwd);
  writeFileSync(join(agent, "auth.json"), "{}");
  writeFileSync(
    join(agent, "settings.json"),
    JSON.stringify({
      defaultProjectTrust: "always",
      enableAnalytics: false,
      enableInstallTelemetry: false,
      cacheWarming: "off",
      compaction: { enabled: false },
      retry: { enabled: true, maxRetries: 1, baseDelayMs: 1, maxAgentDelayMs: 10 },
    }),
  );
  // The benchmark's hermetic ecosystem settings (benchmarks/ambition/arms.mjs).
  writeFileSync(
    join(agent, "ecosystem.json"),
    JSON.stringify({
      autoOnStartup: true,
      models: {},
      dashboard: { autoStart: false, autoSplit: false },
      escalation: { auto: false },
      harvest: { mode: "off" },
    }),
  );
  if (reviewSkill) {
    mkdirSync(join(agent, "skills", "review"), { recursive: true });
    writeFileSync(join(agent, "skills", "review", "SKILL.md"), reviewSkill);
  }
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd });
  git("init", "-q");
  if (!fromScratch) writeFileSync(join(cwd, "README.md"), "fixture\n");
  git("add", ".");
  git("commit", "-q", "--allow-empty", "-m", "start");
  const path = `${dirname(process.execPath)}:/usr/bin:/bin`;
  // No session file is seeded: a new session is in Standard.
  const args = [cli, "-p", "--mode", "json", "--approve", "--no-extensions", "-e", provider, "-e", daddy];
  args.push("--provider", PROVIDER, "--model", MODEL, "Write a.mjs and b.mjs");
  const child = spawn(process.execPath, args, {
    cwd,
    env: {
      PATH: fromScratch ? `${git245(root)}:${path}` : path,
      HOME: root,
      PI_CODING_AGENT_DIR: agent,
      PI_OFFLINE: "1",
      PI_SKIP_VERSION_CHECK: "1",
      NO_COLOR: "1",
      PI_DADDY_AUTO_MODE: "1",
      PI_DADDY_LEDGER: join(root, "ledger.jsonl"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "",
    stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const code = await new Promise<number | null | "alive">((resolve) => {
    const limit = setTimeout(() => {
      child.kill("SIGKILL");
      resolve("alive");
    }, 60_000);
    child.on("close", (exit) => {
      clearTimeout(limit);
      resolve(exit);
    });
  });
  assert.notEqual(code, "alive", `the CLI was still running after 60 s\n${stderr}`);
  const events = stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const appended = events.filter((event) => event.type === "entry_appended" && event.entry?.customType);
  // Every request ends with its health line (decision 2026-12-05); what is under test here is the review entries.
  const health = appended.filter((event) => event.entry.customType === "pi-daddy-request-health");
  assert.equal(health.length, 1, stderr);
  return {
    flags: health[0].entry.data?.flags as string[],
    types: appended
      .map((event) => event.entry.customType as string)
      .filter((type) => type !== "pi-daddy-request-health"),
    hold: String(appended.find((event) => event.entry.customType === "pi-daddy-final-review")?.entry.content),
    settled: events.at(-1),
    stderr,
  };
}

// Breaks if signoffFollowsDelivery stops recognising the real session as able to ask (so armByDelivery never
// holds), or if Standard's automatic cold review runs again for an unsized request.
test("Standard with a review definition: a two-file change is held once for sign-off, with no cold review", async (t) => {
  const run = await standardRequest(t, REVIEW_SKILL);
  // The hold's continuation meets the scripted provider error, so this request ends blocked; what is under test is
  // that the hold came, from the delivery alone, and that no automatic cold review ran before it.
  assert.deepEqual(run.types, ["pi-daddy-final-review", "pi-daddy-final-review-blocked"], run.stderr);
  assert.match(run.hold, /this request changed 2 files \(100 lines added or removed\) and no independent review/);
  assert.match(run.hold, /delegate with agent "review" and a task, and no other argument/);
  assert.deepEqual(run.settled, { type: "agent_settled", aborted: false });
});

// Breaks if the request snapshot (extensions/request-snapshot.ts) is lost again in a repository with nothing tracked
// under Git 2.45 and newer: the request then has no start to measure from, nothing is held, and the session ends
// with no review entry at all. That is what 33 live Standard sessions of from-scratch tasks did (2026-12-10).
test("Standard in a repository with nothing tracked, under Git 2.45's `add -u`: the change is still held", async (t) => {
  const run = await standardRequest(t, REVIEW_SKILL, true);
  assert.deepEqual(run.types, ["pi-daddy-final-review", "pi-daddy-final-review-blocked"], run.stderr);
  assert.match(run.hold, /this request changed 2 files \(100 lines added or removed\) and no independent review/);
  assert.ok(!run.flags.some((flag) => /could not be snapshotted/.test(flag)), run.flags.join("; "));
});

// Breaks if signoffFollowsDelivery stops requiring a `review` definition that declares `allowed-tools`.
test("Standard with no review definition, or one that declares no tools: nothing is held", async (t) => {
  for (const skill of [undefined, REVIEW_SKILL.replace("allowed-tools: read, grep, find, ls\n", "")]) {
    const run = await standardRequest(t, skill);
    assert.deepEqual(run.types, [], `${skill ? "inline review skill" : "no review skill"}\n${run.stderr}`);
    assert.deepEqual(run.settled, { type: "agent_settled", aborted: false });
  }
});
