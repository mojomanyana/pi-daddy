import test from "node:test";
import assert from "node:assert/strict";
import { requestHealth, healthLine } from "../extensions/request-health.ts";

const receipt = { source: "host-provider-responses", calls: { started: 3, measured: 3 }, tokens: { totalTokens: 245 } };
const parent = { type: "message", message: { role: "assistant", usage: { totalTokens: 55, cost: { total: 0.4 } } } };
const result = (details: unknown, usage?: unknown) => ({
  type: "message",
  message: { role: "toolResult", toolName: "scout_research", details, usage },
});

test("count one copy of Scout usage across host, worker and Pi; prices come only from Pi", () => {
  const h = requestHealth(
    [
      parent,
      result(
        {
          scoutUsage: { ...receipt, unpricedCalls: 0 },
          runtime: { usage: receipt },
          result: { usage: { totalTokens: 245 } },
          researchStatus: "incomplete",
        },
        { totalTokens: 245, cost: { total: 0.1 } },
      ),
    ],
    1000,
  );
  assert.equal(h.modelCalls, 1);
  assert.equal(h.reportedTokens, 300);
  assert.equal(h.costUsd, 0.5);
  assert.equal(h.costIncomplete, false);
  assert.match(healthLine(h), /Scout: 3 calls, 245 tokens, 1 partial/);
  assert.match(healthLine(h), /300 reported tokens/);
});
test("legacy, failed, duplicate and limited results keep spend distinct from failed launches", () => {
  const h = requestHealth(
    [
      parent,
      result({ runtime: { usage: receipt } }),
      result({ failure: { usage: { ...receipt, calls: { started: 3, measured: 2 } } } }),
      result({
        stopped: "tokens",
        scoutUsage: { ...receipt, calls: { started: 0, measured: 0 }, tokens: { totalTokens: 0 } },
      }),
      result({ stopped: "duplicate" }),
      result({ result: { usage: { totalTokens: 600 } } }),
    ],
    1000,
  );
  assert.deepEqual(h.scout, { calls: 6, tokens: 490, unmeasured: 1, partial: 0, stopped: 1 });
  assert.equal(h.reportedTokens, 545);
  assert.equal(h.costIncomplete, true);
  assert.match(healthLine(h), /at least \$0.4000/);
  assert.match(healthLine(h), /1 unmeasured/);
  assert.match(healthLine(h), /1 limited/);
});
test("Scout price gaps survive partial pricing and malformed counters cannot inflate the total", () => {
  const h = requestHealth(
    [
      result({ scoutUsage: { ...receipt, unpricedCalls: 1 } }, { cost: { total: 0.33 }, totalTokens: 245 }),
      result({ runtime: { usage: { ...receipt, tokens: { totalTokens: -403 } } } }),
    ],
    1,
  );
  assert.equal(h.reportedTokens, 245);
  assert.equal(h.costIncomplete, true);
  assert.equal(h.costUsd, 0.33);
});

test("a partial price alone makes the total a lower bound; an explicitly free response does not", () => {
  const partial = requestHealth(
    [result({ scoutUsage: { ...receipt, unpricedCalls: 1 } }, { cost: { total: 0.35 }, totalTokens: 245 })],
    1,
  );
  assert.equal(partial.costIncomplete, true);
  assert.equal(partial.costUsd, 0.35);
  const free = requestHealth(
    [
      result(
        { scoutUsage: { ...receipt, unpricedCalls: 0 } },
        { cost: { total: 0, totalFromProvider: true }, totalTokens: 245 },
      ),
    ],
    1,
  );
  assert.equal(free.costIncomplete, false);
  assert.equal(free.costUsd, 0);
});
test("a direct Scout observation also in the transcript is charged only once", () => {
  const entry = result({ scoutUsage: { ...receipt, unpricedCalls: 0 } }, { cost: { total: 0.25 }, totalTokens: 245 });
  const seen = new Map([
    ["a", { costIncomplete: false, scout: { calls: 3, tokens: 245, unmeasured: 0, stopped: 0, partial: 0 } }],
  ]);
  const h = requestHealth([{ ...entry, message: { ...entry.message, toolCallId: "a" } }], 1, 0, undefined, false, seen);
  assert.equal(h.scout?.calls, 3);
  assert.equal(h.reportedTokens, 245);
  assert.equal(h.costUsd, 0.25);
});
