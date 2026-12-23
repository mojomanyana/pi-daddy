import test from "node:test";
import assert from "node:assert/strict";
import { beginEfficiency, contextLines } from "../extensions/context-efficiency.ts";

function pair(id: string, name: string, args: Record<string, unknown>, body: string, extra = {}) {
  return [
    { role: "assistant", usage: { totalTokens: 99 }, content: [{ type: "toolCall", id, name, arguments: args }] },
    {
      role: "toolResult",
      toolName: name,
      toolCallId: id,
      isError: false,
      details: { complete: true },
      content: [{ type: "text", text: body }],
      ...extra,
    },
  ] as Parameters<NonNullable<ReturnType<typeof beginEfficiency>>["project"]>[0];
}
test("Bookie and Scout count repeated requests separately from identical replies and never alter the model view", () => {
  const meter = beginEfficiency({})!;
  const msg: Parameters<typeof meter.project>[0] = [];
  const add = (id: string, name: string, args: Record<string, unknown>, body: string, extra = {}) => {
    meter.started(id, name);
    msg.push(...pair(id, name, args, body, extra));
  };
  const ans = (n: number) =>
    JSON.stringify({ tool: "bookie_search", result: { results: [{ text: "privateNote".repeat(60), n }] } });
  add("a", "bookie_search", { query: "privateQuery", limit: 4 }, ans(1));
  add("b", "bookie_search", { limit: 4, query: "privateQuery" }, ans(1));
  add("c", "bookie_search", { query: "privateQuery", limit: 4 }, ans(2));
  add("d", "bookie_search", { query: "privateQuery", limit: 5 }, ans(2));
  add("e", "scout_research", { question: "privateQuestion", domains: ["first", "second"] }, "report".repeat(180));
  add("f", "scout_research", { domains: ["first", "second"], question: "privateQuestion" }, "report".repeat(180));
  add("g", "scout_research", { domains: ["second", "first"], question: "privateQuestion" }, "report".repeat(180));
  const before = structuredClone(msg);
  for (let i = 0; i < 2; i++) assert.equal(meter.project(msg, 100), undefined);
  assert.deepEqual(msg, before);
  assert.deepEqual(meter.stats.bookie, { calls: 4, repeated: 2, identical: 1 });
  assert.deepEqual(meter.stats.scout, { calls: 3, repeated: 1, identical: 1 });
  assert.equal(meter.stats.omittedTokens, 0);
  assert.equal(meter.stats.duplicateTokens, 0);
  const panel = contextLines(meter.stats)!.join(" ");
  assert.match(panel, /Bookie .*2\/4.*1 identical/);
  assert.match(panel, /Scout .*1\/3.*1 identical/);
  assert.doesNotMatch(JSON.stringify([panel, meter.stats]), /private|domain|report/);
});
test("a withheld reply, error, ambiguous input, orphan or compaction cannot establish an unchanged result", () => {
  const meter = beginEfficiency({})!;
  const tool = "bookie_read",
    args = { path: "private" };
  const full = JSON.stringify({ tool, result: { sourceText: "content" } });
  const call = (id: string, text = full, x = {}) => {
    meter.started(id, tool);
    return pair(id, tool, args, text, x);
  };
  const all = [
    ...call("a"),
    ...call("b", "Withheld"),
    ...call("c"),
    ...call("d", full, { isError: true }),
    ...call("e"),
    { role: "compactionSummary" },
    ...call("f"),
    ...call("g").slice(1),
  ] as Parameters<typeof meter.project>[0];
  meter.project(all, 100);
  assert.deepEqual(meter.stats.bookie, { calls: 4, repeated: 0, identical: 0 });
  assert.equal(meter.stats.scout, undefined);
});
