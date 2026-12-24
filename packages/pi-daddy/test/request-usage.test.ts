import assert from "node:assert/strict";
import test from "node:test";
import { MODEL_USAGE_ENTRY } from "../src/executors/child-usage.ts";
import { requestHealth, scoutCounters, healthItem, healthLine } from "../extensions/request-health.ts";

const usage = (n: number) => ({
  input: 3 * n,
  output: n,
  cacheRead: 5 * n,
  cacheWrite: n,
  totalTokens: 10 * n,
  cost: { total: n / 10, totalFromProvider: true },
});
const message = (value: unknown) => ({ type: "message", message: value });
const assistant = (n: number) => message({ role: "assistant", usage: usage(n), content: "PRIVATE" });
const entry = (data: Record<string, unknown>) => ({
  type: "custom",
  customType: MODEL_USAGE_ENTRY,
  data: { v: 1, purpose: "quick-review", ...data },
});
const receipt = {
  scoutUsage: {
    source: "host-provider-responses",
    calls: { started: 2, measured: 2 },
    tokens: usage(2),
    unpricedCalls: 0,
  },
};
const nested = () => new Map([["r", scoutCounters({ details: receipt, usage: usage(2) })]]);

test("inclusive parent, nested research, direct review and classifier each count once", () => {
  // Independent leaf sum: parent 10, children 20+30, Scout 20, reviewer 40, classifier 50.
  const h = requestHealth(
    [
      assistant(1),
      message({
        role: "toolResult",
        toolName: "delegate",
        toolCallId: "d",
        usage: usage(7),
        details: { childUsage: { reported: true, measured: 2, unmeasured: 0 } },
        nestedCalls: { calls: [{ id: "r", name: "scout_research" }] },
      }),
      entry({ kind: "started", call: "PRIVATE", toolCallId: "q" }),
      entry({ kind: "call", call: "PRIVATE", toolCallId: "q", usage: usage(4) }),
      message({ role: "toolResult", toolName: "quick_review", toolCallId: "q", usage: usage(4) }),
      entry({ kind: "call", call: "c", usage: usage(5) }),
    ],
    1000,
    0,
    undefined,
    false,
    nested(),
  );
  assert.equal(h.reportedTokens, 170);
  assert.deepEqual(h.tokens, { input: 51, output: 17, cacheRead: 85, cacheWrite: 17, unclassified: 0 });
  assert.equal(h.scout?.tokens, 20);
  assert.ok(Math.abs(h.costUsd - 1.7) < 1e-9);
  assert.equal(h.providerUsd, h.costUsd);
  assert.equal(!!h.usageIncomplete, false);
  assert.equal(h.costIncomplete, false);
  assert.doesNotMatch(JSON.stringify(h), /PRIVATE/);
  assert.match(healthItem({ ...h, line: healthLine(h) })!.line, /51 fresh.*85 cached.*17 written.*17 output/);
});
test("an interrupted call preserves measured lower bounds and a missing response never becomes free", () => {
  const h = requestHealth(
    [
      assistant(1),
      entry({ kind: "started", call: "a" }),
      entry({ kind: "call", call: "a", usage: usage(3), usageUnavailable: "stopped" }),
      entry({ kind: "started", call: "b" }),
    ],
    1,
  );
  assert.equal(h.reportedTokens, 40);
  assert.equal(h.tokens?.output, 4);
  assert.equal(h.costIncomplete, true);
  assert.equal(h.usageIncomplete, true);
  assert.match(healthLine(h), /at least 40/);
  const missing = requestHealth([assistant(1), entry({ kind: "started", call: "c", toolCallId: "q" })], 1);
  assert.ok(missing.usageIncomplete && missing.costIncomplete);
  const replay = requestHealth(
    [entry({ kind: "call", call: "a", usage: usage(2) }), entry({ kind: "call", call: "a", usage: usage(2) })],
    1,
  );
  assert.equal(replay.reportedTokens, 20);
  assert.ok(replay.usageIncomplete);
});
test("unmeasured workers, contradictory totals and malformed usage cannot silently improve coverage", () => {
  const result = (details: unknown, u: unknown) =>
    message({ role: "toolResult", toolName: "delegate", details, usage: u });
  const h = requestHealth(
    [assistant(1), result({ childUsage: { reported: true, measured: 1, unmeasured: 1 } }, usage(2))],
    1,
  );
  assert.ok(h.usageIncomplete && h.costIncomplete);
  assert.equal(h.reportedTokens, 30);
  const partial = requestHealth(
    [
      message({ role: "assistant", usage: { ...usage(1), input: 11, cost: { total: 0.1 } } }),
      message({ role: "assistant", usage: { totalTokens: 12 } }),
    ],
    1,
  );
  assert.equal(partial.reportedTokens, 22);
  assert.equal(partial.tokens?.unclassified, 22);
  assert.equal(partial.tokens?.input, 0);
  assert.equal(partial.providerUsd, undefined);
  assert.doesNotMatch(healthLine(partial), /0 fresh/);
  for (const n of [-1, Infinity, NaN, 0.5, Number.MAX_SAFE_INTEGER]) {
    const invalid = requestHealth(
      [assistant(1), message({ role: "assistant", usage: { totalTokens: n, cost: { total: 1e25 } } })],
      1,
    );
    assert.equal(invalid.reportedTokens, 10);
    assert.equal(invalid.costUsd, 0.1);
    assert.ok(invalid.usageIncomplete && invalid.costIncomplete);
  }
});
test("a legitimate zero, including zero price, stays distinct from no report", () => {
  const zero = requestHealth([assistant(0)], 1);
  assert.equal(zero.reportedTokens, 0);
  assert.equal(zero.providerUsd, 0);
  assert.equal(zero.costIncomplete, false);
  assert.equal(!!zero.usageIncomplete, false);
  const absent = requestHealth([message({ role: "assistant" })], 1);
  assert.equal(absent.reportedTokens, undefined);
  assert.equal(absent.providerUsd, undefined);
  assert.equal(absent.usageIncomplete, true);
});
test("nested research is recoverable once when aggregate usage is lost", () => {
  const h = requestHealth(
    [
      assistant(1),
      message({
        role: "toolResult",
        toolName: "delegate",
        nestedCalls: {
          calls: [
            { id: "r", name: "scout_research" },
            { id: "r", name: "scout_research" },
          ],
        },
      }),
    ],
    1,
    0,
    undefined,
    false,
    nested(),
  );
  assert.equal(h.reportedTokens, 30);
  assert.equal(h.scout?.tokens, 20);
  assert.equal(h.costIncomplete, true);
  assert.equal(h.usageIncomplete, true);
});
test("Scout direct receipts preserve token kinds even when only the host measured usage", () => {
  const h = requestHealth([message({ role: "toolResult", toolName: "scout_research", details: receipt })], 1);
  assert.deepEqual(h.tokens, { input: 6, output: 2, cacheRead: 10, cacheWrite: 2, unclassified: 0 });
  assert.equal(h.reportedTokens, 20);
  assert.equal(h.providerUsd, undefined);
  assert.equal(h.costIncomplete, true);
});

test("a completed tool call survives a missing result once, even across a partial abort", () => {
  const worker = [
    entry({ kind: "started", call: "a", toolCallId: "worker" }),
    entry({ kind: "call", call: "a", toolCallId: "worker", usage: usage(2) }),
    entry({ kind: "started", call: "b", toolCallId: "worker" }),
    entry({ kind: "call", call: "b", toolCallId: "worker", usage: usage(1) }),
    entry({ kind: "tool", toolCallId: "worker", calls: 2 }),
  ];
  for (const tail of [[], [message({ role: "toolResult", toolCallId: "worker", isError: true })]]) {
    const h = requestHealth([assistant(1), ...worker, ...tail], 12);
    assert.equal(h.reportedTokens, 40);
    assert.equal(h.providerUsd, 0.4);
    assert.ok(h.usageIncomplete && h.costIncomplete);
  }
  const parent = message({
    role: "toolResult",
    toolCallId: "parent",
    toolName: "director_work",
    usage: usage(5),
    nestedCalls: { calls: [{ id: "worker", name: "quick_review" }] },
  });
  const h = requestHealth([assistant(1), ...worker, parent], 10);
  assert.equal(h.reportedTokens, 60);
  assert.ok(!h.usageIncomplete && !h.costIncomplete);
  const inner = message({ role: "toolResult", toolName: "quick_review", toolCallId: "worker", usage: usage(3) });
  const replayed = requestHealth([assistant(1), ...worker, parent, inner], 10);
  assert.equal(replayed.reportedTokens, 60);
  assert.ok(replayed.usageIncomplete);
  const reverse = requestHealth([assistant(1), ...worker, inner, parent], 10);
  assert.equal(reverse.reportedTokens, 40);
  assert.ok(reverse.usageIncomplete);
  const repeated = requestHealth([assistant(1), ...worker, parent, parent], 10);
  assert.equal(repeated.reportedTokens, 60);
  assert.ok(repeated.usageIncomplete);
});
test("Scout cannot overflow either the direct or nested counters", () => {
  const huge = { scoutUsage: { ...receipt.scoutUsage, tokens: { totalTokens: 1e13 } } };
  const direct = message({ role: "toolResult", toolName: "scout_research", details: huge });
  const second = scoutCounters({ details: huge });
  for (const h of [
    requestHealth([direct, direct], 12),
    requestHealth([direct], 12, 0, undefined, false, new Map([["x", second]])),
  ]) {
    assert.equal(h.scout?.tokens, 1e13);
    assert.ok(h.usageIncomplete);
  }
});

test("mismatched helper identities cannot turn a tool total into a second charge", () => {
  const begin = { v: 1, kind: "started", call: "private-call", purpose: "quick-review" };
  const end = { ...begin, kind: "call", usage: usage(2) };
  const tool = message({ role: "toolResult", toolName: "quick_review", toolCallId: "t", usage: usage(2) });
  for (const rows of [
    [entry({ ...begin, toolCallId: "t" }), entry(end), tool],
    [entry(begin), entry({ ...end, purpose: "classifier-test" }), tool],
    [entry({ ...begin, toolCallId: "t" }), entry({ ...end, toolCallId: "other" }), tool],
    [entry({ ...end, call: "" }), tool],
    [entry({ ...end, v: 2 }), tool],
  ]) {
    const record = requestHealth([assistant(1), ...rows], 1);
    assert.equal(record.reportedTokens, 30);
    assert.ok(record.usageIncomplete && record.costIncomplete);
    assert.equal(record.daddyCalls, 0);
    assert.doesNotMatch(JSON.stringify(record), /private-call/);
  }
  const twice = requestHealth([entry(begin), entry(begin), entry(end)], 1);
  assert.ok(twice.usageIncomplete && twice.costIncomplete);
  assert.equal(twice.reportedTokens, 20);
});
