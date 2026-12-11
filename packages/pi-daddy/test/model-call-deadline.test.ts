/**
 * A model call pi-daddy makes itself waits a bounded time, and one that cannot finish is metered as such (AGENTS.md
 * decision of 2026-12-02). Until 2.0.0 this file also covered the automatic cold review, removed by the decision of
 * 2026-12-11; the tournament judge is the one such call left.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { usageMeter } from "../extensions/model-usage.ts";
import { JUDGE_TIMEOUT_SEC } from "../extensions/review-deadline.ts";
import { judgePassingCandidates } from "../extensions/tournament.ts";

const zero = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const some = { ...zero, input: 900, totalTokens: 900, cost: { ...zero.cost, input: 0.01, total: 0.01 } };

// Breaks if meteredStream or the metered `classify` (extensions/model-usage.ts) records an aborted or errored answer's
// usage as a known figure again: the benchmark then read a stopped call as costing nothing.
test("metering records an aborted answer as stopped and an errored one as call-failed, never as zero usage", async () => {
  const entries: any[] = [];
  const meter = usageMeter({ appendEntry: (_type: string, data: unknown) => entries.push(data) });
  const answers = [
    { stopReason: "aborted", usage: zero },
    { stopReason: "aborted", usage: some },
    { stopReason: "error", usage: zero },
    { stopReason: "stop", usage: some },
  ];
  let next = 0;
  const registry = meter.registry(
    {
      streamSimple: (_model: unknown) => ({ result: async () => answers[next++] }),
      classify: async (_model: unknown) => ({ stopReason: "error", usage: zero, provider: "p", model: "c" }),
    },
    "tournament-judge",
  );
  for (let i = 0; i < answers.length; i++) await registry.streamSimple({ provider: "p", id: "m" }).result();
  await registry.classify({ provider: "p", id: "c" });
  const ended = entries
    .filter((entry) => entry.kind === "call")
    .map(({ usage, usageUnavailable }) => ({ usage, usageUnavailable }));
  assert.deepEqual(ended, [
    { usage: undefined, usageUnavailable: "stopped" },
    { usage: some, usageUnavailable: "stopped" },
    { usage: undefined, usageUnavailable: "call-failed" },
    { usage: some, usageUnavailable: undefined },
    { usage: undefined, usageUnavailable: "call-failed" },
  ]);
  assert.deepEqual(meter.usage, {
    ...some,
    input: 1800,
    totalTokens: 1800,
    cost: { ...some.cost, input: 0.02, total: 0.02 },
  });
});

// Breaks if judgePassingCandidates (extensions/tournament.ts) stops bounding the judge with deadline(JUDGE_TIMEOUT_SEC)
// or goes back to a 15 s limit: the judge's signal would not be aborted at 60 s of (mocked) time, or would be at 15 s.
test("the tournament judge waits 60 s, then falls back to the smallest passing diff", async (t) => {
  assert.equal(JUDGE_TIMEOUT_SEC, 60);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const candidate = (index: number, diff: string) =>
    ({ index, approach: `a${index}`, changedFiles: ["x.ts"], verifyOutput: "ok", diff }) as never;
  let signal!: AbortSignal;
  const called = new Promise<void>((resolve) => {
    (globalThis as { streamed?: () => void }).streamed = resolve;
  });
  const ctx = {
    model: { provider: "fixture", id: "active" },
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id }),
      streamSimple: (_m: unknown, _c: unknown, options: { signal: AbortSignal }) => {
        signal = options.signal;
        (globalThis as { streamed?: () => void }).streamed?.();
        return {
          result: () =>
            new Promise((resolve) =>
              options.signal.addEventListener("abort", () => resolve({ stopReason: "aborted", content: [] })),
            ),
        };
      },
    },
  } as unknown as ExtensionContext;
  const judging = judgePassingCandidates(ctx, "task", [candidate(0, "a larger diff"), candidate(1, "small")]);
  await called;
  t.mock.timers.tick(15_000);
  assert.equal(signal.aborted, false, "still waiting at 15 s");
  t.mock.timers.tick(45_000);
  assert.equal(signal.aborted, true, "stopped at 60 s");
  const verdict = await judging;
  assert.deepEqual(verdict, { winnerIndex: 1, rationale: "Selected smallest clean passing diff." });
});
