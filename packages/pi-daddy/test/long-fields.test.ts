/**
 * The smaller fields of a delegation: caption, files of an inspection, briefs, labels of a workflow. Until 2026-12-29
 * one character or one entry too many refused the whole call, and the refusal often did not say what was too long.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { registerDashboardLive } from "../extensions/dashboard-live.ts";
import { registerDelegationTools } from "../extensions/delegation.ts";
import { inspectionReader, pinInspection, validWindow } from "../extensions/inspection.ts";
import { healthItem, requestHealth } from "../extensions/request-health.ts";
import { SIGNOFF_NOTES_RULE } from "../extensions/review-records.ts";
import { SIGNOFF_ANSWER_FORMAT } from "../extensions/review-rules.ts";
import { assessPartialEditRecovery, snapshotWorkspaceDirtyState } from "../extensions/specialist-helpers.ts";
import { MODEL_USAGE_ENTRY } from "../src/executors/child-usage.ts";
import { beginExecutionRetention, parseExecutionRetentionManifest } from "../src/governance/execution-retention.ts";
import { normaliseCorrelation } from "../src/kernel/correlation.ts";
import { safeDashboardSummary } from "../src/products/activity-summary.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

// Breaks if a caption over 160 characters refuses the job again, or disappears instead of being shortened.
test("a long caption is shortened for the dashboard, and what is stored stays as short as v4 expects", () => {
  const long = `Check that every stale cache entry is refreshed ${"again and ".repeat(40)}again`;
  const shown = safeDashboardSummary(long)!;
  assert.ok(shown.startsWith("Check that every stale cache entry is refreshed again"));
  assert.ok(shown.endsWith("…") && shown.length <= 160, shown);
  assert.equal(safeDashboardSummary(shown), shown, "a stored caption reads the same");
  assert.equal(safeDashboardSummary(`${long} at https://example.invalid`), undefined, "a private part still hides it");
});

// Breaks if a maxLength or maxItems returns to what the model writes. The two that stay: an operation id is an
// identifier, and the jobs of one call are a number of sub-agents.
test("the delegate tools name no length and no number except the id's and the jobs' of one call", () => {
  const tools = new Map<string, { parameters: unknown }>();
  registerDelegationTools(
    { registerTool: (tool: { name: string; parameters: unknown }) => tools.set(tool.name, tool) } as never,
    { definitions: new Map(), mayDelegate: true } as never,
  );
  const numbers = (name: string) => JSON.stringify(tools.get(name)!.parameters).match(/"max(?:Length|Items)":\d+/g);
  assert.deepEqual(numbers("delegate"), ['"maxLength":160']);
  assert.deepEqual(numbers("delegate_all"), ['"maxLength":160', '"maxItems":8']);
});

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const model = {
  provider: "test",
  id: "selected",
  api: "mock",
  baseUrl: "https://local.invalid",
  contextWindow: 8192,
  maxTokens: 512,
};
const inspection = (files: string[]) =>
  pinInspection(
    { model: "test/selected", thinking: "low", inspection: files },
    { model, modelRegistry: { find: () => model } } as never,
    () => "low",
  );

// Breaks if a read-only inspection takes four files again, or a larger one does not say how many it may have.
test("an inspection takes 200 files; more is refused with both numbers", () => {
  const files = (count: number) => Array.from({ length: count }, (_, i) => `${digest(i)}:${digest([i])}`);
  assert.equal(validWindow(files(200)), true);
  assert.equal(inspection(files(200)).scope.files.length, 200);
  // Windows takes 32,767 characters for one value of the environment, which carries the list.
  assert.ok(JSON.stringify(inspection(files(200)).scope).length < 32_000);
  assert.throws(() => inspection(files(201)), /201 files[\s\S]*at most 200[\s\S]*[Ss]plit/);
});

// Breaks if a deep path cannot be read, or a file that is too large is reported as if it were not assigned.
test("an assigned file is read whatever its path length, and one that is too large says so", async () => {
  const cwd = await tempDir("inspection-");
  const read = async (path: string, bytes: number) => {
    await writeFile(join(cwd, path), "assigned text\n");
    if (bytes) await truncate(join(cwd, path), bytes);
    const text = bytes ? "" : "assigned text\n";
    const file = createHash("sha256").update(text).digest("hex");
    const profile = digest([
      model.provider,
      model.id,
      model.api,
      model.baseUrl,
      model.contextWindow,
      model.maxTokens,
      "low",
    ]);
    let tool: any;
    inspectionReader(
      { on() {}, registerTool: (each: unknown) => (tool = each), getThinkingLevel: () => "low" } as never,
      JSON.stringify({ files: [`${digest(path)}:${file}`], profile }),
    );
    assert.doesNotMatch(JSON.stringify(tool.parameters), /maxLength/);
    return tool.execute("id", { path }, undefined, undefined, { cwd, model });
  };
  const name = `${"long name ".repeat(18)}end.txt`;
  assert.match((await read(name, 0)).content[0].text, /assigned text/);
  await assert.rejects(read("large.txt", 500 * 1024), /large\.txt \(512000 bytes; one request holds 409600 bytes/);
});

// Breaks if a refusal of workflow labels goes back to naming only the limit.
test("a refused workflow label says how long it was, how long it may be, and what to do", () => {
  const refusalOf = (value: object) => {
    try {
      normaliseCorrelation(value as never);
    } catch (error) {
      return String((error as Error).message);
    }
    return "";
  };
  assert.match(
    refusalOf({ task_id: "x".repeat(600) }),
    /task_id exceeds 512 characters: it has 600\. Use a short label here and put the text in the task/,
  );
  const selectors = Array.from({ length: 300 }, (_, i) => `selector-number-${i}`);
  assert.match(
    refusalOf({ assurance_scope: { type: "selectors", selectors } }),
    /assurance_scope exceeds 4096 bytes: it has \d{4}\. Name fewer selectors/,
  );
});

// Breaks if the card of the dashboard shows less than the health line in the conversation: a flag that was cut in the
// middle, or a ninth one that is missing.
test("the health card of the dashboard shows the line and every flag whole", () => {
  const line = `Request: ${"changed a file, ".repeat(40)}done`;
  const flags = Array.from({ length: 12 }, (_, i) => `flag ${i}: ${"the reason in full, ".repeat(20)}end`);
  assert.deepEqual([healthItem({ line, flags })?.line, healthItem({ line, flags })?.flags], [line, flags]);
});

// Breaks if a reviewer is told how many of its findings it may name, or the worker how many of them to pass on.
test("no rule for a review names a number of notes", () => {
  assert.match(SIGNOFF_ANSWER_FORMAT, /NOTES \(one line each, or none\)/);
  assert.match(SIGNOFF_NOTES_RULE, /report the reviews' notes \(one line each\)/);
});

// Breaks if a sub-agent that stopped in the middle of thousands of files fills the parent's conversation with names.
test("the warning about files changed by an interrupted sub-agent names 200 and counts the rest", async () => {
  const cwd = await tempDir("partial-");
  execFileSync("git", ["init", "-q"], { cwd });
  const before = new Map(Array.from({ length: 1_000 }, (_, i) => [`file-${String(i).padStart(4, "0")}`, "x"]));
  const recovery = assessPartialEditRecovery(cwd, before, { ok: false, granted: [] })!;
  assert.match(recovery.guidance, /file-0000, file-0001/);
  assert.match(recovery.guidance, /file-0199 and 800 more \(git status lists them\)/);
  assert.equal(recovery.partialFilesModified.length, 1_000);
});

// Breaks if Git writes such names in its own way again ("\321\201…", "old -> new"). No file has that name, so a change in
// it was missing from the warning, and the job looked safe to repeat.
test("the warning names a changed file that was renamed, or whose name has other than English letters", async () => {
  const cwd = await tempDir("partial-");
  const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });
  git("init", "-q");
  await writeFile(join(cwd, "old.txt"), "a text of the person\n".repeat(50));
  git("add", "-A");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "init");
  git("mv", "old.txt", "new.txt");
  await writeFile(join(cwd, "new.txt"), "a text of the person\n".repeat(51));
  await writeFile(join(cwd, "страница.txt"), "mine\n");
  const before = snapshotWorkspaceDirtyState(cwd)!;
  await writeFile(join(cwd, "new.txt"), "a text of the person\n".repeat(52));
  await writeFile(join(cwd, "страница.txt"), "half done\n");
  const recovery = assessPartialEditRecovery(cwd, before, { ok: false, granted: [] })!;
  assert.deepEqual(recovery.partialFilesModified, ["new.txt", "страница.txt"]);
});

// Breaks if an id that a model provider made is refused for its length. Pi's own code names one provider with more than
// 450 characters. Above 200 the dashboard lost the call, above 256 the cost of the request counted as incomplete, and
// above 512 the archive of the run was not written.
test("a tool call with a very long id of its provider is counted, shown and archived like any other", async () => {
  const id = `call_${"a".repeat(24)}|${"Zx9+/".repeat(200)}`;
  const usage = { input: 3, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 4, cost: { total: 0.1 } };
  const receipt = (data: object) => ({
    type: "custom",
    customType: MODEL_USAGE_ENTRY,
    data: { v: 1, purpose: "quick-review", call: "c", toolCallId: id, ...data },
  });
  const health = requestHealth(
    [
      receipt({ kind: "started" }),
      receipt({ kind: "call", usage }),
      { type: "message", message: { role: "toolResult", toolName: "quick_review", toolCallId: id, usage } },
    ],
    1000,
  );
  assert.equal(health.reportedTokens, 4);
  assert.equal(!!health.usageIncomplete, false);

  const hooks = new Map<string, (event: unknown, ctx: unknown) => void>();
  const owner = { sessionId: "s", cwd: "/work" };
  const live = registerDashboardLive(
    { on: (name: string, handler: never) => hooks.set(name, handler) } as never,
    () => owner as never,
  );
  const emit = (name: string, event: object) =>
    hooks.get(name)!(event, { sessionManager: { getSessionId: () => "s" } });
  emit("agent_start", {});
  emit("tool_execution_start", { toolName: "bash", toolCallId: id, args: { command: "npm test" } });
  emit("tool_execution_end", { toolName: "bash", toolCallId: id, isError: false });
  assert.ok(live().activity.at(-1)?.details?.includes("Purpose: Run the project tests"));

  const kept = beginExecutionRetention(
    {
      executionId: "execution:a",
      parentExecutionId: null,
      childId: "child",
      toolCallId: id,
      executor: "process",
      taskDigest: "a".repeat(64),
      definitionDigest: null,
      configurationDigest: "b".repeat(64),
      workspaceId: null,
    },
    await tempDir("long-id-archive-"),
  );
  kept.finish({ code: 0, signal: null, timedOut: false, aborted: false, truncated: false, failed: false });
  const { manifestPath } = await kept.flush();
  assert.ok(manifestPath, "the run is archived");
  assert.equal(parseExecutionRetentionManifest(await readFile(manifestPath, "utf8")).identity.toolCallId, id);
});
