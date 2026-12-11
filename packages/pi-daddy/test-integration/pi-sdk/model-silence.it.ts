/**
 * The limit on a silent model call in a real session (extensions/model-silence.ts, AGENTS.md decision of
 * 2026-12-10): the actual Pi CLI in JSON print mode, as the ambition benchmark runs it, with pi-daddy's own extension
 * and the scripted provider of `silence-extension.ts`. No network, no credential. The limit is set to 2 seconds.
 *
 * Breaks if Daddy stops waiting on a call that sends nothing; if its continuation is lost in print mode; if the
 * continuation starts a new request, so the verify review no longer sees the change made before the stop; if a call that
 * keeps sending is stopped; or if the continuations do not end after MAX_SILENCE_CONTINUATIONS.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MODEL, PROVIDER } from "./scripted-provider.ts";

const cli =
  process.env.DADDY_TEST_PI_CLI ??
  fileURLToPath(new URL("./cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")));
const daddy = fileURLToPath(new URL("../../extensions/grants.ts", import.meta.url));
const provider = fileURLToPath(new URL("./silence-extension.ts", import.meta.url));
const REVIEW_SKILL =
  "---\nname: review\ndescription: Use to review code before it lands.\nallowed-tools: read, grep, find, ls\n---\n" +
  "Review the change against the request.\n";

async function run(t: test.TestContext, script: string[]) {
  const root = mkdtempSync(join(tmpdir(), "daddy-model-silence-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const agent = join(root, "agent"),
    cwd = join(root, "work");
  mkdirSync(join(agent, "skills", "review"), { recursive: true });
  mkdirSync(cwd);
  writeFileSync(join(agent, "skills", "review", "SKILL.md"), REVIEW_SKILL);
  writeFileSync(join(agent, "auth.json"), "{}");
  writeFileSync(
    join(agent, "settings.json"),
    JSON.stringify({
      defaultProjectTrust: "always",
      enableAnalytics: false,
      cacheWarming: "off",
      compaction: { enabled: false },
      retry: { enabled: true, maxRetries: 1, baseDelayMs: 1, maxAgentDelayMs: 10 },
    }),
  );
  writeFileSync(
    join(agent, "ecosystem.json"),
    JSON.stringify({
      autoOnStartup: true,
      models: {},
      dashboard: { autoStart: false, autoSplit: false },
      harvest: { mode: "off" },
    }),
  );
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd });
  git("init", "-q");
  writeFileSync(join(cwd, "README.md"), "fixture\n");
  git("add", ".");
  git("commit", "-qm", "start");
  const args = [cli, "-p", "--mode", "json", "--approve", "--no-extensions", "-e", provider, "-e", daddy];
  args.push("--provider", PROVIDER, "--model", MODEL, "Write a.mjs and b.mjs");
  const started = Date.now();
  const child = spawn(process.execPath, args, {
    cwd,
    env: {
      PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: root,
      PI_CODING_AGENT_DIR: agent,
      PI_OFFLINE: "1",
      PI_SKIP_VERSION_CHECK: "1",
      NO_COLOR: "1",
      PI_DADDY_AUTO_MODE: "1",
      PI_DADDY_LEDGER: join(root, "ledger.jsonl"),
      PI_DADDY_MODEL_SILENCE: "2",
      // The verify review on, so the change made before a stop is held and its hold names it (decision 2026-12-11).
      PI_DADDY_FEATURES: "editcheck,brief,answer,verify",
      SILENCE_SCRIPT: script.join(","),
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
    }, 90_000);
    child.on("close", (exit) => {
      clearTimeout(limit);
      resolve(exit);
    });
  });
  assert.notEqual(code, "alive", `the CLI was still running after 90 s\n${stderr}`);
  const events = stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const appended = events.filter((event) => event.type === "entry_appended" && event.entry?.customType);
  const of = (type: string) => appended.filter((event) => event.entry.customType === type).map((e) => e.entry);
  return {
    seconds: (Date.now() - started) / 1000,
    stops: of("pi-daddy-model-silence"),
    // A custom message reaches the stream as a message, not as an appended entry.
    continuations: events
      .filter(
        (event) =>
          event.type === "message_end" &&
          event.message?.role === "custom" &&
          event.message.customType === "pi-daddy-model-silence-continue",
      )
      .map((event) => event.message),
    health: of("pi-daddy-request-health"),
    hold: String(of("pi-daddy-final-review")[0]?.content ?? ""),
    review: appended.map((event) => event.entry.customType as string).filter((t) => t.startsWith("pi-daddy-final")),
    assistantTexts: events
      .filter((event) => event.type === "message_end" && event.message?.role === "assistant")
      .map((event) => (event.message.content ?? []).map((part: { text?: string }) => part.text ?? "").join("")),
    stderr,
  };
}

// Breaks if a call that sends nothing is waited on, if the continuation is lost in print mode, or if it starts a new
// request: the sign-off hold would then not name the two files written before the stop.
test("a call that sends nothing is stopped after the limit and asked again, in the same request", async (t) => {
  const result = await run(t, ["write", "hang", "done", "error"]);
  assert.equal(result.stops.length, 1, result.stderr);
  assert.deepEqual(result.stops[0].data, { v: 1, seconds: 2, continuation: 1 });
  assert.equal(result.continuations.length, 1);
  assert.match(
    String(result.continuations[0].content),
    /sent nothing for 2 seconds, so Daddy stopped it and is asking/,
  );
  assert.match(result.stderr, /The model call sent nothing for 2 seconds; Daddy stopped it and is asking again/);
  assert.ok(result.assistantTexts.includes("done"), "the continuation got its answer");
  // The same request: the sign-off is owed for the change made before the stop, and there is one health line.
  assert.match(result.hold, /this request changed 2 files \(100 lines added or removed\)/, result.stderr);
  assert.deepEqual(result.review, ["pi-daddy-final-review", "pi-daddy-final-review-blocked"]);
  assert.equal(result.health.length, 1);
});

// Breaks if a call that keeps sending, slowly, is stopped as silent.
test("a slow call that keeps sending is never stopped", async (t) => {
  const result = await run(t, ["write", "slow", "error"]);
  assert.equal(result.stops.length, 0, result.stderr);
  assert.equal(result.continuations.length, 0);
  assert.ok(
    result.assistantTexts.some((text) => text.includes("piece 5")),
    "the slow answer arrived whole",
  );
});

// Breaks if the continuations do not end: after MAX_SILENCE_CONTINUATIONS the stop stands and the request ends.
test("after two continuations a third silent call ends the request, with the reason", async (t) => {
  const result = await run(t, ["write", "hang", "hang", "hang"]);
  assert.equal(result.stops.length, 3, result.stderr);
  assert.deepEqual(
    result.stops.map((entry: { data: { continuation: number | null } }) => entry.data.continuation),
    [1, 2, null],
  );
  assert.equal(result.continuations.length, 2);
  assert.match(result.stderr, /It had already asked again 2 times in this request, the most it does/);
  assert.equal(result.health.length, 1);
  assert.ok(result.seconds < 60, `ended after ${result.seconds} s`);
});
