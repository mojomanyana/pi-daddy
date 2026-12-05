/**
 * After a request settles with a blocked final review because the provider is unreachable, the actual Pi CLI in
 * JSON mode, as the ambition benchmark runs it, exits promptly with pi-daddy loaded. Scripted provider; no network.
 */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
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

// Breaks if anything pi-daddy starts on this path (a timer, socket, server, child process or continuation that is
// never resolved) keeps the process alive after `agent_settled`, or if the blocked final review stops being reached.
test("a request whose final review is blocked by provider errors settles and the CLI exits promptly", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "daddy-settle-exit-"));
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
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd });
  git("init", "-q");
  writeFileSync(join(cwd, "README.md"), "fixture\n");
  git("add", ".");
  git("commit", "-qm", "start");
  const now = new Date().toISOString();
  const sessionFile = join(root, "session.jsonl");
  const seed = [
    { type: "session", version: 3, id: randomUUID(), timestamp: now, cwd },
    {
      type: "custom",
      id: "a1b2c3d4",
      parentId: null,
      timestamp: now,
      customType: "pi-daddy:work-mode:v1",
      data: { version: 1, selection: { mode: "ambitious", emphases: [] } },
    },
  ];
  writeFileSync(sessionFile, seed.map((line) => JSON.stringify(line) + "\n").join(""));
  const args = [cli, "-p", "--mode", "json", "--session", sessionFile, "--approve", "--no-extensions"];
  args.push("-e", provider, "-e", daddy, "--provider", PROVIDER, "--model", MODEL, "Write a.mjs and b.mjs");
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
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "",
    stderr = "",
    settledAt: number | undefined;
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
    if (settledAt === undefined && stdout.includes('"type":"agent_settled"')) settledAt = Date.now();
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const outcome = await new Promise<{ code: number | null; closedAt: number } | "alive">((resolve) => {
    const limit = setTimeout(() => {
      child.kill("SIGKILL");
      resolve("alive");
    }, 60_000);
    child.on("close", (code) => {
      clearTimeout(limit);
      resolve({ code, closedAt: Date.now() });
    });
  });
  assert.notEqual(outcome, "alive", `the CLI was still running after 60 s\n${stderr}`);
  const { code, closedAt } = outcome as { code: number | null; closedAt: number };
  const events = stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const appended = events
    .filter((event) => event.type === "entry_appended")
    .map((event) => event.entry?.customType)
    .filter(Boolean);
  // The cold review's model call is recorded too (decision 2026-12-01): started, then ended with no usable answer.
  const metered = events
    .filter((event) => event.type === "entry_appended" && event.entry?.customType === "pi-daddy:model-usage:v1")
    .map((event) => [event.entry.data.kind, event.entry.data.purpose, event.entry.data.usageUnavailable]);
  assert.deepEqual(metered, [
    ["started", "cold-review", undefined],
    ["call", "cold-review", "call-failed"],
  ]);
  // The cold review that met the provider error says so in the session (decision 2026-12-02), not only in a UI.
  assert.deepEqual(
    appended.filter((type) => type !== "pi-daddy:model-usage:v1"),
    [
      "pi-daddy-cold-review-unavailable",
      "pi-daddy-final-review",
      "pi-daddy-final-review-blocked",
      "pi-daddy-request-health",
    ],
    stderr,
  );
  // The request's health line comes after the request settled and, since something was off, reaches the chat as a
  // shown message (decision 2026-12-05).
  const health = events.find((event) => event.entry?.customType === "pi-daddy-request-health").entry.data;
  assert.equal(health.outcome, "blocked");
  assert.equal(health.reviews.unavailable, 1);
  assert.deepEqual(health.flags, ["1 review could not finish and ran no check", "the delivery settled BLOCKED"]);
  const flag = events.find(
    (event) => event.type === "message_end" && event.message?.customType === "pi-daddy-request-health-flag",
  );
  assert.equal(flag?.message.content, `Request health: ${health.line}\nCheck: ${health.flags.join("; ")}.`);
  // JSON mode carries it as typed events; only plain print mode, which shows no custom message, repeats it on stderr.
  assert.ok(!stderr.includes("Request health:"), stderr);
  const unavailable = events.find((event) => event.entry?.customType === "pi-daddy-cold-review-unavailable");
  assert.equal(unavailable.entry.data.reason, "provider-error");
  assert.equal(
    events.filter((event) => event.type === "message_end" && event.message.stopReason === "error").length,
    2,
    "the continuation and its retry both failed",
  );
  assert.deepEqual(events.at(-1), { type: "agent_settled", aborted: false });
  assert.ok(settledAt !== undefined);
  assert.ok(closedAt - settledAt < 5_000, `exited ${closedAt - settledAt} ms after agent_settled`);
  assert.equal(code, 0, stderr);
});
