import { BoundedReadCleanupError } from "../src/kernel/bounded-read.ts";
import assert from "node:assert/strict";
import { test, after } from "node:test";
import { writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { ChildFinalCapture } from "../src/executors/child-final.ts";
import { tempDir, cleanupTempDirs } from "./tmp.ts";
after(cleanupTempDirs);
const visible = "  complete first\nsecond\u2028third\u2029  ";
const header = {
  type: "session",
  version: 3,
  id: "01a113b7-4fa2-777b-83eb-e8d6177bb10d",
  timestamp: "2026-10-07T00:00:00.000Z",
  cwd: "/tmp",
};
const user = { role: "user", content: [{ type: "text", text: "current" }], timestamp: 1 };
const assistant = { role: "assistant", content: [{ type: "text", text: visible }], stopReason: "stop", timestamp: 2 };
const row = (id: string, parentId: string | null, message: unknown) => ({
  type: "message",
  id,
  parentId,
  message,
  timestamp: "2026-10-07T00:00:00.000Z",
});
const entries = [header, row("u", null, user), row("a", "u", assistant)];
const events = [
  header,
  { type: "agent_start" },
  { type: "message_end", message: user },
  { type: "message_end", message: assistant },
  { type: "agent_end", willRetry: false },
  { type: "agent_settled" },
];
async function capture(stream: unknown[] = events, persisted: unknown[] = entries, step = 7) {
  const root = await tempDir("child-final-");
  const path = join(root, "session.jsonl");
  await writeFile(path, persisted.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const reader = new ChildFinalCapture();
  const bytes = Buffer.from(stream.map((e) => JSON.stringify(e)).join("\n") + "\n");
  // Force UTF-8 and JSON records across arbitrary byte boundaries.
  for (let i = 0; i < bytes.length; i += step) reader.observe(bytes.subarray(i, i + step));
  return { reader, path, result: await reader.finish(path) };
}
test("complete final retains all visible whitespace with exact current turn and branch identity", async () => {
  const { result } = await capture();
  assert.equal(result.state, "complete");
  if (result.state === "complete") {
    assert.equal(result.text, visible);
    assert.equal(result.messageId, "a");
    assert.equal(result.leafId, "a");
  }
});
test("agent_end without settlement never supplies an eligible final", async () => {
  const { result } = await capture(events.slice(0, -1));
  assert.equal(result.state, "unavailable");
  if (result.state === "unavailable") assert.match(result.reason, /not settled/);
});
test("successful-looking earlier run is invalidated by a later error", async () => {
  const error = { ...assistant, stopReason: "error", content: [], timestamp: 3 };
  const { result } = await capture(
    [
      ...events.slice(0, -1),
      { type: "agent_start" },
      { type: "message_end", message: error },
      { type: "agent_settled" },
    ],
    [...entries, row("e", "a", error)],
  );
  assert.equal(result.state, "unavailable");
});
test("foreign session and alternate branch finals are unavailable", async () => {
  assert.equal(
    (await capture(events, [{ ...header, id: "foreign" }, ...entries.slice(1)])).result.state,
    "unavailable",
  );
  assert.equal(
    (
      await capture(events, [
        ...entries,
        row("b", "u", { ...assistant, content: [{ type: "text", text: "other branch" }] }),
      ])
    ).result.state,
    "unavailable",
  );
});
test("empty/pending/tool-use terminal and unfinished tool calls are unavailable", async () => {
  for (const stopReason of ["pending", "error", "aborted", "length", "toolUse"]) {
    const message = { ...assistant, stopReason };
    assert.equal(
      (
        await capture(
          [header, { type: "message_end", message: user }, { type: "message_end", message }, { type: "agent_settled" }],
          [header, row("u", null, user), row("a", "u", message)],
        )
      ).result.state,
      "unavailable",
    );
  }
  assert.equal(
    (
      await capture([
        ...events.slice(0, -1),
        { type: "tool_execution_start", toolCallId: "x" },
        { type: "agent_settled" },
      ])
    ).result.state,
    "unavailable",
  );
});
test("torn malformed or duplicate protocol identity never promotes an old answer", async () => {
  for (const extra of ["{bad}\n", "null\n", JSON.stringify(header) + "\n"]) {
    const { reader, path } = await capture();
    reader.observe(Buffer.from(extra));
    assert.equal((await reader.finish(path)).state, "unavailable");
  }
});
test("actual Pi 1.0.4 captures parse without changing line-separator text; persistence remains required", async () => {
  for (const name of ["success", "nested", "retry", "error", "stop-then-error"]) {
    const reader = new ChildFinalCapture();
    reader.observe(await readFile(new URL(`../test-integration/pi-sdk/fixtures/${name}.jsonl`, import.meta.url)));
    const result = await reader.finish("/missing-current-session");
    assert.equal(result.state, "unavailable");
    if (result.state === "unavailable" && ["success", "nested", "retry"].includes(name)) {
      assert.match(result.reason, /session read unavailable/);
      assert.equal(
        result.diagnosticText,
        visible
          .replace("complete first", "final first")
          .replace("second", "final second")
          .replace("third", "final third"),
      );
    }
  }
});

// Until 2026-12-29 the parent got the first 8,192 characters of such an answer; the rest of paid work was gone.
test("an answer that cannot count as the final one is still handed back whole", async () => {
  const text = "What I found so far, пример 漢字.\n".repeat(20_000);
  const cutOff = { ...assistant, content: [{ type: "text", text }], stopReason: "length" };
  const { result } = await capture(
    [header, { type: "message_end", message: user }, { type: "message_end", message: cutOff }],
    [header, row("u", null, user), row("a", "u", cutOff)],
    65_536,
  );
  assert.equal(result.state, "unavailable");
  assert.equal(result.state === "unavailable" && result.diagnosticText, text);
});

// Pi repeats every message of a run in one line at its end. Until 2026-12-29 a run that had looked at a few dozen
// pictures lost its answer, because that line was over 32 MiB or its session over 64 MiB.
test("a run that looked at many large pictures keeps its answer, and is read quickly", async () => {
  const picture = { type: "image", data: "A".repeat(4 * 1024 * 1024), mimeType: "image/png" };
  const seen = Array.from({ length: 20 }, (_, i) => ({
    role: "toolResult",
    toolCallId: `t${i}`,
    toolName: "read",
    content: [picture],
    isError: false,
    timestamp: 2,
  }));
  const from = Date.now();
  const { result } = await capture(
    [
      header,
      { type: "message_end", message: user },
      ...seen.map((message) => ({ type: "message_end", message })),
      { type: "message_end", message: assistant },
      { type: "agent_end", messages: [user, ...seen, assistant] },
      { type: "agent_settled" },
    ],
    [
      header,
      row("u", null, user),
      ...seen.map((message, i) => row(`t${i}`, i ? `t${i - 1}` : "u", message)),
      row("a", "t19", assistant),
    ],
    65_536,
  );
  assert.equal(result.state, "complete", JSON.stringify(result).slice(0, 300));
  assert.equal(result.state === "complete" && result.text, visible);
  assert.ok(Date.now() - from < 15_000, `took ${Date.now() - from} ms`);
});

test("unresolved final read cleanup stays attached to the initiating owner", async () => {
  const cleanup = new BoundedReadCleanupError(Error("close failed"), async () => {});
  const stream = Buffer.from(events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const unowned = new ChildFinalCapture();
  unowned.observe(stream);
  await assert.rejects(
    () =>
      unowned.finish("unused", undefined, async () => {
        throw cleanup;
      }),
    (e) => e === cleanup,
  );
  let retained: unknown;
  const owned = new ChildFinalCapture(undefined, (e) => {
    retained = e;
  });
  owned.observe(stream);
  const result = await owned.finish("unused", undefined, async () => {
    throw cleanup;
  });
  assert.equal(result.state, "unavailable");
  assert.equal(retained, cleanup);
});

test("post-final tool or message activity needs a new final and settlement", async () => {
  const cases = [
    [
      { type: "tool_execution_start", toolCallId: "late" },
      { type: "agent_settled" },
      { type: "tool_execution_end", toolCallId: "late" },
    ],
    [
      { type: "tool_execution_start", toolCallId: "late" },
      { type: "tool_execution_end", toolCallId: "late" },
      { type: "agent_settled" },
    ],
    [{ type: "message_start", message: { role: "user" } }],
    [{ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "late" } }],
    [{ type: "message_end", message: { role: "toolResult", content: [] } }],
    [{ type: "turn_start" }],
  ];
  for (const tail of cases)
    assert.equal((await capture([...events, ...tail])).result.state, "unavailable", JSON.stringify(tail));
});

test("persisted message object key order is irrelevant but content order and metadata must match", async () => {
  const reorderedUser = { timestamp: 1, content: [{ text: "current", type: "text" }], role: "user" };
  const reorderedFinal = {
    timestamp: 2,
    stopReason: "stop",
    content: [{ text: visible, type: "text" }],
    role: "assistant",
  };
  assert.equal(
    (await capture(events, [header, row("u", null, reorderedUser), row("a", "u", reorderedFinal)])).result.state,
    "complete",
  );
  for (const altered of [
    { ...assistant, timestamp: 3 },
    { ...assistant, content: [{ type: "text", text: visible + "changed" }] },
  ])
    assert.equal(
      (await capture(events, [header, row("u", null, user), row("a", "u", altered)])).result.state,
      "unavailable",
    );
  const blocks = {
    ...assistant,
    content: [
      { type: "text", text: "first" },
      { type: "text", text: "second" },
    ],
  };
  assert.equal(
    (
      await capture(
        [
          header,
          { type: "message_end", message: user },
          { type: "message_end", message: blocks },
          { type: "agent_settled" },
        ],
        [header, row("u", null, user), row("a", "u", { ...blocks, content: [...blocks.content].reverse() })],
      )
    ).result.state,
    "unavailable",
  );
});

test("shared Pi 1.0.4 final conformance agrees with skill-harness", async () => {
  const fixtureRoot = new URL("../test-integration/pi-sdk/fixtures/", import.meta.url);
  const table = JSON.parse(await readFile(new URL("final-conformance.json", fixtureRoot), "utf8"));
  for (const item of table.cases) {
    const stream = item.input.fixture
      ? await readFile(new URL(item.input.fixture, fixtureRoot), "utf8")
      : item.input.records.map((record: unknown) => JSON.stringify(record)).join("\n") +
        "\n" +
        (item.input.rawSuffix ?? "");
    const records = stream
      .split("\n")
      .filter(Boolean)
      .flatMap((line: string) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
    const persisted: unknown[] = [records.find((record: any) => record?.type === "session")];
    let parentId: string | null = null;
    for (const record of records) {
      if (record?.type !== "message_end" || !record.message || typeof record.message !== "object") continue;
      const id = `m${persisted.length}`;
      persisted.push(row(id, parentId, record.message));
      parentId = id;
    }
    const root = await tempDir("shared-final-");
    const path = join(root, "session.jsonl");
    await writeFile(path, persisted.map((record) => JSON.stringify(record)).join("\n") + "\n");
    const reader = new ChildFinalCapture();
    reader.observe(Buffer.from(stream));
    const result = await reader.finish(path);
    assert.equal(result.state === "complete", item.expected.available, `${item.id}: ${JSON.stringify(result)}`);
    if (result.state === "complete") assert.equal(result.text, item.expected.finalText, item.id);
  }
});
// 2026-11-17: Pi's JSON mode exits 0 after a failed model request, so the settled terminal message is the only
// record that the provider failed. Breaks if the mark is dropped, or set for any other missing final.
test("a settled run ending in a failed model request is marked as a provider failure, nothing else is", async () => {
  const run = (message: Record<string, unknown>, settled = true) =>
    capture(
      [
        header,
        { type: "message_end", message: user },
        { type: "message_end", message },
        ...(settled ? [{ type: "agent_settled" }] : []),
      ],
      [header, row("u", null, user), row("a", "u", message)],
    );
  const failed = (await run({ ...assistant, stopReason: "error", errorMessage: "overloaded" })).result;
  assert.deepEqual(failed, {
    state: "unavailable",
    reason: "Error: the request to the model failed: overloaded",
    diagnosticText: visible,
    providerError: true,
  });
  for (const stopReason of ["pending", "aborted", "length", "toolUse"]) {
    const other = (await run({ ...assistant, stopReason })).result;
    assert.equal(other.state, "unavailable", stopReason);
    assert.equal("providerError" in other, false, stopReason);
  }
  const unsettled = (await run({ ...assistant, stopReason: "error" }, false)).result;
  assert.equal("providerError" in unsettled, false, "a run still in progress has not failed yet");
  assert.equal("providerError" in (await capture()).result, false);
});
// 2026-12-30: a task, its context or a review can now be longer than a small model takes. Breaks if the provider's own
// words ("prompt is too long: ...") are dropped, so that nobody learns that a shorter task or a larger model helps, or
// if an answer that stopped at the model's greatest length only gets a sentence that nobody understands.
test("a failed request is told in the provider's words, and an answer that became too long says so", async () => {
  const reason = async (message: Record<string, unknown>) => {
    const whole = { ...assistant, ...message };
    const events = [header, { type: "message_end", message: user }, { type: "message_end", message: whole }];
    const { result } = await capture(
      [...events, { type: "agent_settled" }],
      [header, row("u", null, user), row("a", "u", whole)],
    );
    return result.state === "unavailable" ? result.reason : "";
  };
  const tooLong = '400 {"error":{"message":"prompt is too long: 512345 tokens > 200000 maximum"}}';
  assert.equal(
    await reason({ content: [], stopReason: "error", errorMessage: `${tooLong}\n` }),
    `Error: the request to the model failed: ${tooLong}`,
  );
  const page = await reason({ stopReason: "error", errorMessage: `<html>\n${"<p>bad gateway</p>\n".repeat(200)}` });
  assert.match(page, /^Error: the request to the model failed: <html> <p>bad gateway<\/p> /);
  assert.ok(page.length < 700 && !page.includes("\n"), page);
  assert.equal(
    await reason({ stopReason: "length" }),
    "Error: the answer stopped at the greatest length of this model; ask for a shorter answer, or for one in a file",
  );
  assert.equal(
    await reason({ stopReason: "error" }),
    "Error: no eligible current terminal assistant message",
    "without a word from the provider",
  );
});
