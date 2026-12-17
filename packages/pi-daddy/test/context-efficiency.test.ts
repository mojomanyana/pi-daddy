import assert from "node:assert/strict";
import test from "node:test";
import {
  beginEfficiency,
  clearEfficiency,
  contextLines,
  currentEfficiency,
  projectContext,
} from "../extensions/context-efficiency.ts";
import { healthItem } from "../extensions/request-health.ts";
import type { GrantsSession } from "../extensions/session.ts";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerWebDashboard } from "../extensions/web-dashboard.ts";

const text = "fresh body ".repeat(200);
function pair(
  id: string,
  body = text,
  input = 20,
  name = "read",
  args: Record<string, unknown> = { path: "notes" },
  extra = {},
): any[] {
  return [
    {
      role: "assistant",
      usage: { input, cacheRead: 0, output: 0, cacheWrite: 0 },
      content: [{ type: "toolCall", id, name, arguments: args }],
    },
    {
      role: "toolResult",
      toolName: name,
      toolCallId: id,
      content: [{ type: "text", text: body }],
      isError: false,
      ...extra,
    },
  ];
}
const view = (m: any[]) => projectContext(m, 100, true, () => {}) ?? m;
test("preserves interleaved system changes and ignores stale usage of retained turns after compaction", () => {
  const patch = { role: "system", content: "updated tools" };
  const [a, x] = pair("a", text, 85),
    [b, y] = pair("b"),
    [c, z] = pair("c", text, 80);
  const messages = [
    { role: "compactionSummary", timestamp: 20 },
    { ...a, timestamp: 10 },
    x,
    patch,
    { ...b, timestamp: 21, usage: { totalTokens: 60 } },
    y,
    { ...c, timestamp: 25 },
    z,
  ];
  const projected = view(messages);
  assert.equal(projected[3], patch);
  assert.equal(projected[2], x);
  assert.match(projected[5].content[0].text, /verified unchanged.*\s+.*growing/);
  assert.match(projected[7].content[0].text, /nearly full/);
  assert.deepEqual(view(messages.slice(0, 6)), projected.slice(0, 6));
});
test("a recycled tool ID counts the new result once and ignores a failed retry", () => {
  const session = {} as GrantsSession;
  const m = beginEfficiency(session)!;
  const history = [...pair("a"), ...pair("a")];
  m.started("a", "read");
  m.project(history, 100);
  m.project(history, 100);
  assert.equal(m.stats.reads, 1);
  assert.equal(m.stats.repeatReads, 1);
  m.started("a", "read");
  m.project([...history, ...pair("a", text, 20, "read", { path: "notes" }, { isError: true })], 100);
  assert.equal(m.stats.reads, 1);
});
test("the dashboard clears the old request on branch change even if its hook runs first", () => {
  const hooks = new Map<string, Function>();
  const pi = {
    on(name: string, fn: Function) {
      hooks.set(name, fn);
    },
    events: { on() {}, emit() {} },
    registerCommand() {},
  } as unknown as ExtensionAPI;
  const session = { cwd: process.cwd(), depth: 0, episodeId: "ep", reloadLifecycle: {} } as unknown as GrantsSession;
  registerWebDashboard(pi, session);
  assert.ok(beginEfficiency(session));
  hooks.get("session_tree")!({}, { sessionManager: { getBranch: () => [] } });
  assert.equal(currentEfficiency(session), undefined);
});
test("the provider view keeps the first result, latest revision and all tool links without editing saved history", () => {
  const original = [...pair("a"), ...pair("b"), ...pair("c", text + "!"), ...pair("d"), ...pair("e")];
  const before = structuredClone(original);
  const v = view(original);
  assert.deepEqual(original, before);
  assert.equal(v.length, original.length);
  assert.deepEqual(
    v.filter((x) => x.role === "toolResult").map((x) => x.toolCallId),
    ["a", "b", "c", "d", "e"],
  );
  assert.match(v[3].content[0].text, /verified unchanged/);
  assert.equal(v[5].content[0].text, text + "!");
  assert.equal(v[7].content[0].text, text);
  assert.match(v[9].content[0].text, /verified unchanged/);
  assert.deepEqual(view(original.slice(2))[1], original[3]);
  assert.deepEqual(view([...pair("a"), { role: "compactionSummary" }, ...pair("b")]).at(-1), original[3]);
});
test("no reuse of another range, another file, an error, truncation, a rich response, an orphan or a short result", () => {
  const a = pair("a"),
    b = pair("b");
  for (const tail of [
    pair("b", text, 10, "read", { path: "notes", offset: 2 }),
    pair("b", text, 10, "read", { path: "other" }),
    ...[
      { isError: true },
      { details: { truncation: { truncated: true } } },
      { content: [{ type: "image", data: "AAA" }] },
      { structuredContent: { s: "extra" } },
    ].map((extra) => pair("b", text, 20, "read", { path: "notes" }, extra)),
    [b[1]],
    pair("b", "short"),
    pair("b", text, 20, "bookie_read"),
  ]) {
    const m = [...a, ...tail];
    assert.deepEqual(view(m), m);
  }
});
test("provider null optionals match exactly, including parallel read batches", () => {
  const args = { path: "notes", offset: null, limit: null };
  const [a, x] = pair("a", text, 10, "read", args),
    [b, y] = pair("b", text, 10, "read", { limit: null, offset: null, path: "notes" });
  const grouped = [{ ...a, content: [...a.content, ...b.content] }, x, y];
  assert.match(view(grouped)[2].content[0].text, /verified unchanged/);
  const ranged = pair("c", text, 10, "read", { ...args, limit: 10 });
  assert.deepEqual(view([...grouped, ...ranged]).at(-1), ranged[1]);
});
test("window guidance stays anchored, preserves new text and tightens only at each band", () => {
  const cmd = (id: string, p: number) => pair(id, text, p, "bash", { command: "test" });
  const small = [...cmd("a", 30), ...cmd("b", 40)];
  assert.deepEqual(view(small), small);
  const large = [...small, ...cmd("c", 60), ...cmd("d", 70)];
  const v = view(large);
  assert.deepEqual(v.slice(0, 4), small);
  assert.match(v[5].content[0].text, /ran successfully/);
  assert.equal(JSON.stringify(v).split("Context is growing").length, 2);
  const full = view([...large, ...pair("e", text, 81), ...pair("f", text, 84)]);
  assert.deepEqual(full.slice(0, large.length), v);
  assert.ok(full[9].content[0].text.startsWith(text));
  assert.equal(JSON.stringify(full).split("nearly full").length, 2);
  assert.equal(
    projectContext(large, 0, true, () => {}),
    undefined,
  );
});
test("counters are per request and once per call, with no bodies or file names in the dashboard", (t) => {
  const saved = process.env.PI_DADDY_CONTEXT;
  t.after(() => {
    if (saved === undefined) delete process.env.PI_DADDY_CONTEXT;
    else process.env.PI_DADDY_CONTEXT = saved;
  });
  const session = {} as GrantsSession;
  const m = [
    ...pair("a"),
    ...pair("b"),
    ...pair("c", text, 10, "bash", { command: "private" }),
    ...pair("d", text, 10, "bash", { command: "private" }),
  ];
  for (const mode of ["auto", "observe"]) {
    process.env.PI_DADDY_CONTEXT = mode;
    const meter = beginEfficiency(session)!;
    meter.started("b", "read");
    meter.started("c", "bash");
    meter.started("d", "bash");
    meter.usage({ input: 10, cacheRead: 90 }, 200);
    for (let n = 0; n < 3; n++) assert.equal(Boolean(meter.project(m, 100)), mode === "auto");
    const s = meter.stats;
    assert.equal(s.reads, 1);
    assert.equal(s.repeatReads, 1);
    assert.equal(s.repeatOthers, 1);
    assert.equal(s.duplicateTokens, 1100);
    assert.equal(s.omittedTokens > 0, mode === "auto");
    const lines = contextLines(s)!;
    assert.match(lines[0]!, /50%.*90%/);
    assert.doesNotMatch(JSON.stringify([s, lines]), /notes|private|fresh body/);
    assert.deepEqual(healthItem({ line: "ok", contextStats: s })?.contextUse, lines);
    assert.equal(currentEfficiency(session), s);
    clearEfficiency(session);
    assert.equal(currentEfficiency(session), undefined);
  }
  process.env.PI_DADDY_CONTEXT = "off";
  assert.equal(beginEfficiency(session), undefined);
  assert.equal(contextLines({ reads: "unknown" }), undefined);
});
