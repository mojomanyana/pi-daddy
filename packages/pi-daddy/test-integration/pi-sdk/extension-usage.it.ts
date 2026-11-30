/**
 * The model calls pi-daddy makes itself reach the session file with their usage, and the ambition benchmark's own
 * reader adds them to the session's total (decision 2026-12-01). The actual Pi CLI runs as the benchmark runs it
 * (print mode, JSON events, a seeded Ambitious session file, the benchmark's hermetic ecosystem settings) with the
 * scripted provider of `extension-usage-extension.ts`: the session calls `quick_review`, writes two files, and the
 * automatic cold review runs before it settles. No network, no credential.
 *
 * Breaks if: `quick_review` or the cold review stops recording `pi-daddy:model-usage:v1` entries, records them
 * without the provider's usage, or stops closing `quick_review` with its `tool` entry (the benchmark then reports
 * the session's total as unknown); if quick_review's result stops carrying its usage (Pi's own statistics miss it);
 * or if benchmarks/ambition/observe.mjs stops adding the recorded calls (the total misses 96 tokens).
 */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MODEL, PROVIDER } from "./scripted-provider.ts";
import { COLD_REVIEW, QUICK_REVIEW, ROOT_TURN } from "./extension-usage-extension.ts";

const cli =
  process.env.DADDY_TEST_PI_CLI ??
  fileURLToPath(new URL("./cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")));
const daddy = fileURLToPath(new URL("../../extensions/grants.ts", import.meta.url));
const provider = fileURLToPath(new URL("./extension-usage-extension.ts", import.meta.url));
const observePath = fileURLToPath(new URL("../../../../benchmarks/ambition/observe.mjs", import.meta.url));

test("quick_review and the cold review record their usage, and the benchmark's reader adds it", async (t) => {
  const observe = await import(pathToFileURL(observePath).href);
  const root = mkdtempSync(join(tmpdir(), "daddy-extension-usage-"));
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
      retry: { enabled: false },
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
      data: { version: 1, selection: { mode: "ambitious", emphases: ["depth"] } },
    },
  ];
  writeFileSync(sessionFile, seed.map((line) => JSON.stringify(line) + "\n").join(""));
  const args = [cli, "-p", "--mode", "json", "--session", sessionFile, "--approve", "--no-extensions"];
  args.push("-e", provider, "-e", daddy, "--provider", PROVIDER, "--model", MODEL);
  args.push("--tools", "read,write,quick_review", "Look at the README, then write a.mjs and b.mjs");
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
      PI_DADDY_LEAN_TOOLS: "0",
      PI_DADDY_LEDGER: join(root, "ledger.jsonl"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const reader = observe.createEventReader();
  let pending = "",
    stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) reader.line(line);
  });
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
  if (pending) reader.line(pending);
  const events = reader.result();
  assert.equal(events.tools.quick_review, 1, stderr);

  const session = observe.readSession(sessionFile);
  const purposes = session.modelUsage.calls.map((call: any) => [call.purpose, call.ended, call.unavailable]);
  assert.deepEqual(purposes, [
    ["quick-review", true, null],
    ["cold-review", true, null],
  ]);
  const [review, cold] = session.modelUsage.calls;
  assert.deepEqual(review.usage, QUICK_REVIEW);
  assert.equal(review.model, `${PROVIDER}/${MODEL}`);
  assert.deepEqual(cold.usage, COLD_REVIEW);
  assert.deepEqual(session.modelUsage.tools, { [review.toolCallId]: { toolName: "quick_review", calls: 1 } });

  const usage = observe.sessionUsage({
    events,
    ledger: observe.readLedger(join(root, "ledger.jsonl")),
    ecosystem: true,
    session,
  });
  const turns = events.assistantMessages;
  assert.deepEqual(usage.unmetered, []);
  assert.deepEqual(usage.root, { tokens: turns * ROOT_TURN.totalTokens, costUsd: turns * ROOT_TURN.cost.total });
  assert.deepEqual(usage.extension, {
    calls: 2,
    byPurpose: { "quick-review": 1, "cold-review": 1 },
    tokens: 96,
    costUsd: 0.375,
  });
  assert.deepEqual(usage.total, { tokens: turns + 96, costUsd: turns * 0.5 + 0.375 });

  // Pi's own accounting: quick_review's persisted tool result carries its usage.
  const entries = readFileSync(sessionFile, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const result = entries.find(
    (entry) =>
      entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === "quick_review",
  );
  assert.deepEqual(result.message.usage, QUICK_REVIEW);
});
