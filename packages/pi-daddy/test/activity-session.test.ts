import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { activitySessionFor } from "../src/executors/activity-session.ts";
import { MAX_SESSION_BYTES } from "../src/executors/child-final.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);
const zero = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const user = () => ({ role: "user", content: "PRIVATE TASK", timestamp: 1 }) as const;
const answer = (input: number, total: number) =>
  ({
    role: "assistant",
    provider: "local",
    model: "model",
    api: "test",
    stopReason: "stop",
    content: [{ type: "text", text: "PRIVATE ANSWER" }],
    timestamp: 2,
    usage: { ...structuredClone(zero), input, totalTokens: input, cost: { ...zero.cost, total } },
  }) as const;
const bytes = (manager: SessionManager) =>
  `${[manager.getHeader(), ...manager.getEntries()].map((entry: unknown) => JSON.stringify(entry)).join("\n")}\n`;
async function fixture(source?: string | Buffer) {
  const path = join(await tempDir("activity-usage-"), "session.jsonl");
  if (source !== undefined) await writeFile(path, source);
  return activitySessionFor(["--print", "--session", path, "task"], "exec:usage-review");
}

test("usage follows actual SDK active ancestry, excluding abandoned user/model/usage branches", async () => {
  const manager = SessionManager.inMemory();
  manager.appendMessage(user());
  manager.appendMessage(answer(100, 10) as never);
  manager.appendModelChange("local", "model");
  manager.appendThinkingLevelChange("high");
  manager.appendMessage(user());
  const active = manager.appendMessage(answer(5, 0.25) as never);
  manager.appendMessage(user());
  manager.appendModelChange("foreign", "wrong");
  manager.appendThinkingLevelChange("low");
  manager.appendMessage(answer(90, 9) as never);
  manager.branch(active);
  manager.appendMessage(answer(7, 0.5) as never);
  const session = await fixture(bytes(manager));
  const result = await session.usage();
  assert.equal(result.usage?.input, 12);
  assert.equal(result.usage?.cost.total, 0.75);
  assert.equal(result.effectiveThinkingLevel, "high");
  assert.deepEqual(result.resolvedModel, { provider: "local", modelId: "model" });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
});

test("explicit zero cost remains observed; missing assistant cost never becomes zero", async () => {
  const manager = SessionManager.inMemory();
  manager.appendMessage(user());
  manager.appendMessage(answer(0, 0) as never);
  const session = await fixture(bytes(manager));
  assert.equal((await session.usage()).usage?.cost.total, 0);
  const rows = [manager.getHeader(), ...manager.getEntries()] as any[];
  delete rows.at(-1).message.usage.cost;
  await writeFile(session.path, `${rows.map((entry: unknown) => JSON.stringify(entry)).join("\n")}\n`);
  assert.deepEqual(await session.usage(), { unavailable: "session-invalid" });
});

test("additional current-turn SDK usage counts, and unmeasured compaction keeps aggregate unavailable", async () => {
  const manager = SessionManager.inMemory();
  const id = manager.appendMessage(user());
  manager.appendMessage(answer(2, 0.25) as never);
  manager.appendUsage("cache_warm", "local", "model", answer(3, 0.5).usage);
  manager.appendCompaction("PRIVATE SUMMARY", id, 2, undefined, undefined, answer(4, 0.75).usage);
  const session = await fixture(bytes(manager));
  assert.equal((await session.usage()).usage?.cost.total, 1.5);
  assert.equal((await session.usage()).usage?.input, 9);
  manager.appendCompaction("PRIVATE SUMMARY", id, 2);
  await writeFile(session.path, bytes(manager));
  const result = await session.usage();
  assert.equal(result.usage, undefined);
  assert.equal(result.unavailable, "usage-missing");
  assert.equal(result.compactionCount, 2);
});

test("malformed, incomplete, invalid UTF-8 and noncanonical tree files never yield usage", async () => {
  const manager = SessionManager.inMemory();
  manager.appendMessage(user());
  manager.appendMessage(answer(1, 1) as never);
  const good = bytes(manager),
    rows = JSON.parse(JSON.stringify([manager.getHeader(), ...manager.getEntries()]));
  const orphan = structuredClone(rows);
  orphan.at(-1).parentId = "missing";
  const duplicate = structuredClone(rows);
  duplicate.at(-1).id = duplicate[1].id;
  const noHeader = rows.slice(1);
  for (const source of [
    good.trimEnd(),
    Buffer.concat([Buffer.from(good.slice(0, -1)), Buffer.from([0xff, 0x0a])]),
    `${orphan.map((entry: unknown) => JSON.stringify(entry)).join("\n")}\n`,
    `${duplicate.map((entry: unknown) => JSON.stringify(entry)).join("\n")}\n`,
    `${noHeader.map((entry: unknown) => JSON.stringify(entry)).join("\n")}\n`,
    `${good}not-json\n`,
  ]) {
    const session = await fixture(source);
    assert.deepEqual(await session.usage(), { unavailable: "session-invalid" });
  }
  const missing = await fixture();
  assert.deepEqual(await missing.usage(), { unavailable: "session-missing" });
});

test("oversized session reads are refused before parsing or returning partial totals", async () => {
  const session = await fixture();
  const handle = await open(session.path, "w");
  try {
    await handle.truncate(MAX_SESSION_BYTES + 1);
  } finally {
    await handle.close();
  }
  assert.deepEqual(await session.usage(), { unavailable: "session-invalid" });
});

test("FIFO session cannot block the bounded usage reader", async (t) => {
  if (process.platform !== "linux") return t.skip("POSIX FIFO fixture");
  const session = await fixture();
  execFileSync("mkfifo", [session.path]);
  // A separate process gives the regression a real outer deadline if a blocking open is restored.
  const module = new URL("../src/executors/activity-session.ts", import.meta.url).href;
  const script = `import {activitySessionFor} from ${JSON.stringify(module)}; const s=await activitySessionFor(['--session',${JSON.stringify(session.path)},'task'],'exec:fifo'); console.log(JSON.stringify(await s.usage()));`;
  const result = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    timeout: 5000,
  });
  assert.deepEqual(JSON.parse(result), { unavailable: "session-invalid" });
});

test("a child's own usage counts its extension calls once, and an extension call without usage leaves it unknown", async () => {
  // Breaks if: src/executors/activity-session.ts stops reading `pi-daddy:model-usage:v1` entries (the cold review's
  // 16 tokens go missing from the child's ledger usage), adds a call made inside a tool as well as that tool's
  // result usage (quick_review's 32 tokens arrive twice), or treats a call without usage, or one started and never
  // ended, as zero instead of leaving the child's own usage unknown (decision 2026-12-01).
  const entry = "pi-daddy:model-usage:v1";
  const manager = SessionManager.inMemory();
  manager.appendMessage(user());
  manager.appendMessage(answer(1, 0.5) as never);
  manager.appendCustomEntry(entry, { v: 1, kind: "started", call: "q", purpose: "quick-review", toolCallId: "t" });
  manager.appendCustomEntry(entry, {
    v: 1,
    kind: "call",
    call: "q",
    purpose: "quick-review",
    toolCallId: "t",
    usage: answer(32, 0.25).usage,
  });
  manager.appendCustomEntry(entry, { v: 1, kind: "tool", toolName: "quick_review", toolCallId: "t", calls: 1 });
  manager.appendMessage({
    role: "toolResult",
    toolCallId: "t",
    toolName: "quick_review",
    content: [{ type: "text", text: "ok" }],
    isError: false,
    timestamp: 3,
    usage: answer(32, 0.25).usage,
  } as never);
  manager.appendCustomEntry(entry, { v: 1, kind: "started", call: "c", purpose: "cold-review" });
  manager.appendCustomEntry(entry, {
    v: 1,
    kind: "call",
    call: "c",
    purpose: "cold-review",
    usage: answer(16, 2).usage,
  });
  const session = await fixture(bytes(manager));
  const counted = await session.usage();
  assert.equal(counted.usage?.input, 49);
  assert.equal(counted.usage?.cost.total, 2.75);

  manager.appendCustomEntry(entry, { v: 1, kind: "started", call: "open", purpose: "cold-review" });
  await writeFile(session.path, bytes(manager));
  assert.equal((await session.usage()).unavailable, "usage-missing", "started and never ended");
  manager.appendCustomEntry(entry, {
    v: 1,
    kind: "call",
    call: "open",
    purpose: "cold-review",
    usageUnavailable: "call-failed",
  });
  await writeFile(session.path, bytes(manager));
  const failed = await session.usage();
  assert.equal(failed.unavailable, "usage-missing", "a failed call is unknown, not zero");
  assert.equal(failed.usage, undefined);
});

test("inspection credit requires the literal assigned bytes and the final's exact session snapshot", async () => {
  // Breaks if metadata alone, a different branch, or a coerced tool result ID is trusted.
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const path = "a.ts";
  const data = "export const count = 1;\r\n";
  const receipt = hash(JSON.stringify(path)) + ":" + hash(data);
  const text = "=== FILE: " + path + " ===\n" + data;
  for (const [index, change] of [
    {},
    { content: [{ type: "text", text: text.trimEnd() }] },
    { content: [{ type: "text", text: "fake" }] },
    { toolCallId: 1 },
    {
      content: [
        { type: "text", text },
        { type: "text", text: "extra" },
      ],
    },
    { content: [{ type: "text", text: text.replace("a.ts", "b.ts") }] },
    { isError: true },
  ].entries()) {
    const manager = SessionManager.inMemory();
    manager.appendMessage(user());
    manager.appendMessage({
      ...answer(1, 0),
      stopReason: "toolUse",
      content: [{ type: "toolCall", id: "1", name: "read", arguments: { path } }],
    } as never);
    manager.appendMessage({
      role: "toolResult",
      toolName: "read",
      toolCallId: "1",
      isError: false,
      details: { inspectionRead: receipt },
      content: [{ type: "text", text }],
      timestamp: 3,
      ...change,
    } as never);
    const leafId = manager.appendMessage(answer(3, 0) as never);
    const source = bytes(manager);
    const session = await fixture(source);
    const captured = { path: session.path, sha256: hash(source), sessionId: manager.getSessionId(), leafId };
    const outcome = await session.usage([receipt], captured);
    assert.equal(outcome.inspection?.complete, index === 0);
    assert.equal(outcome.usage?.input, 4);
    if (index === 0) {
      assert.equal((await session.usage([receipt])).inspection, undefined);
      assert.equal(
        (await session.usage([receipt], { ...captured, path: captured.path + ".old" })).inspection,
        undefined,
      );
      await writeFile(session.path, source.replace("PRIVATE TASK", "ANOTHER TASK"));
      const changed = await session.usage([receipt], captured);
      assert.equal(changed.inspection, undefined);
      assert.equal(changed.usage?.input, 4);
    }
  }
});

test("a replayed priced tool result cannot add its usage twice in one turn", async () => {
  const manager = SessionManager.inMemory();
  const tool = {
    role: "toolResult",
    toolCallId: "t",
    toolName: "quick_review",
    usage: answer(4, 0.2).usage,
    content: [{ type: "text", text: "ok" }],
    isError: false,
    timestamp: 3,
  };
  const session = await fixture();
  const wrapper = { ...tool, toolCallId: "wrap", nestedCalls: { calls: [{ id: "t", name: "quick_review" }] } };
  for (const reports of [[tool], [tool, tool], [tool, wrapper], [wrapper, tool]]) {
    manager.appendMessage(user());
    manager.appendMessage(answer(1, 0.1) as never);
    for (const report of reports) manager.appendMessage(report as never);
    await writeFile(session.path, bytes(manager));
    const counted = await session.usage();
    if (reports.length === 1) assert.equal(counted.usage?.input, 5);
    else {
      assert.equal(counted.usage, undefined);
      assert.ok(counted.unavailable);
    }
  }
});
test("extension usage stays unconfirmed after a replay, a crossed receipt or a lost tool result", async () => {
  const manager = SessionManager.inMemory();
  manager.appendMessage(user());
  manager.appendMessage(answer(1, 0.5) as never);
  const session = await fixture(bytes(manager));
  const started = { v: 1, kind: "started", call: "same", purpose: "quick-review" };
  const completed = { ...started, kind: "call", usage: answer(12, 0.75).usage };
  for (const rows of [
    [started, completed, completed],
    [started, started, completed],
    [started, { ...completed, purpose: "classifier-test" }],
    [{ ...started, toolCallId: "tool" }, completed],
    [
      { ...started, toolCallId: "tool" },
      { ...completed, toolCallId: "tool" },
    ],
  ]) {
    manager.appendMessage(user());
    manager.appendMessage(answer(1, 0.5) as never);
    for (const data of rows) manager.appendCustomEntry("pi-daddy:model-usage:v1", data);
    await writeFile(session.path, bytes(manager));
    const result = await session.usage();
    assert.equal(result.usage, undefined);
    assert.ok(result.unavailable);
  }
  manager.appendMessage(user());
  manager.appendMessage(answer(1, 0.5) as never);
  manager.appendCustomEntry("pi-daddy:model-usage:v1", { ...started, toolCallId: "tool" });
  manager.appendCustomEntry("pi-daddy:model-usage:v1", { ...completed, toolCallId: "tool" });
  manager.appendMessage({
    role: "toolResult",
    toolCallId: "parent",
    toolName: "director_work",
    nestedCalls: { calls: [{ id: "tool", name: "quick_review" }] },
    usage: answer(12, 0.75).usage,
    content: [{ type: "text", text: "ok" }],
    isError: false,
    timestamp: 3,
  } as never);
  await writeFile(session.path, bytes(manager));
  assert.equal((await session.usage()).usage?.input, 13);
});
