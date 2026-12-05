/**
 * A review model call pi-daddy makes itself waits a realistic time, and one that cannot finish is recorded and spends
 * nothing (AGENTS.md decision of 2026-12-02, "A cold review that cannot finish is recorded and is not a round"). In
 * the 2026-12-02 live run every automatic cold review hit its 15 s limit, the provider answered `stopReason: "aborted"`
 * with zero usage, and the request went on unreviewed with nothing in print or JSON mode saying so.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { after } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { MODEL_USAGE_ENTRY, usageMeter } from "../extensions/model-usage.ts";
import {
  JUDGE_TIMEOUT_SEC,
  REVIEW_TIMEOUT_SEC,
  REVIEW_UNAVAILABLE_ENTRY,
  reviewTimeoutSec,
} from "../extensions/review-deadline.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import { judgePassingCandidates } from "../extensions/tournament.ts";
import { initializeWorkMode, registerWorkMode } from "../extensions/work-mode.ts";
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
const some = { ...zero, input: 900, totalTokens: 900, cost: { ...zero.cost, input: 0.01, total: 0.01 } };
const flush = () => new Promise((resolve) => setImmediate(resolve));

type Answer = (signal: AbortSignal) => Promise<Record<string, unknown>>;

/**
 * A Standard request at `Size: medium` of an owner with no `review` definition to ask for sign-off, so it keeps the
 * 2026-12-02 budget in which the automatic cold review is medium's one round (decision 2026-12-03 moves Standard's
 * cold review to large work wherever sign-off can follow the delivery). The deadline and the record are the same
 * wherever the cold review runs.
 */

async function settingRequest(t: test.TestContext, answer: Answer) {
  const cwd = await tempDir("cold-deadline-");
  execFileSync("git", ["init", "--quiet"], { cwd });
  const previous = { ...process.env };
  t.after(() => {
    for (const key of ["PI_DADDY_AUTO_REVIEW", "PI_ECO_MODEL_STRONG", "PI_CODING_AGENT_DIR"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.PI_DADDY_AUTO_REVIEW = "1";
  process.env.PI_CODING_AGENT_DIR = cwd;
  process.env.PI_ECO_MODEL_STRONG = "fixture/strong";
  const session = {
    episodeId: "cold-deadline",
    ownerBound: true,
    depth: 0,
    reloadLifecycle: { root: {} },
  } as unknown as GrantsSession;
  const hooks = new Map<string, (...args: any[]) => any>();
  const records: { customType: string; data: any }[] = [];
  const pi = {
    appendEntry: (customType: string, data: unknown) => records.push({ customType, data: structuredClone(data) }),
    on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler),
    registerCommand: () => {},
  } as unknown as ExtensionAPI;
  const base = {
    sessionManager: { getSessionId: () => "cold-native", getEntries: () => records, getBranch: () => records },
    ui: { notify: () => {} },
  } as unknown as ExtensionContext;
  await initializeSessionAutoMode(session, {}, "cold-native");
  t.after(() => closeSessionAutoMode(session));
  registerWorkMode(pi, session);
  initializeWorkMode(pi, session, base, "startup", {});
  let streamed!: () => void;
  const called = new Promise<void>((resolve) => (streamed = resolve));
  const ctx = {
    ...base,
    cwd,
    hasUI: false,
    model: { provider: "fixture", id: "active" },
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id }),
      streamSimple: (_model: unknown, _context: unknown, options: { signal: AbortSignal }) => {
        streamed();
        return { result: () => answer(options.signal) };
      },
    },
  };
  hooks.get("before_agent_start")!({ prompt: "Build the limiter", systemPromptOptions: { sections: {} } }, ctx);
  hooks.get("message_end")!({
    message: { role: "assistant", content: [{ type: "text", text: "Size: medium. Changed the files." }] },
  });
  await writeFile(join(cwd, "a.ts"), "export const a = 1;\n".repeat(40));
  await writeFile(join(cwd, "b.ts"), "export const b = 1;\n".repeat(40));
  const call = (toolName: string, input: unknown) =>
    hooks.get("tool_call")!({ type: "tool_call", toolCallId: "c", toolName, input }, ctx);
  const of = (type: string) => records.filter((record) => record.customType === type).map((record) => record.data);
  return { settle: () => hooks.get("agent_before_settle")!({}, ctx), called, call, of };
}

// Breaks if runColdDiffReview (extensions/work-mode.ts) goes back to a 15 s limit, if a provider's
// `stopReason: "aborted"` answer is dropped without the `pi-daddy-cold-review-unavailable` entry, if
// assessBeforeSettle counts a review that gave no verdict as a round again (budget.countColdReview before the
// verdict), or if meteredStream (extensions/model-usage.ts) records the aborted answer's zero usage as usage.
test("a cold review that times out waits 120 s, is recorded as unavailable, and spends no review round", async (t) => {
  assert.equal(REVIEW_TIMEOUT_SEC, 120);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await settingRequest(
    t,
    (signal) =>
      new Promise((resolve) =>
        signal.addEventListener("abort", () => resolve({ stopReason: "aborted", usage: zero, content: [] })),
      ),
  );
  let settled = false;
  const settling = Promise.resolve(f.settle()).then((decision) => ((settled = true), decision));
  await f.called;
  t.mock.timers.tick(15_000);
  await flush();
  assert.equal(settled, false, "still waiting for the review at 15 s");
  assert.deepEqual(f.of(REVIEW_UNAVAILABLE_ENTRY), []);
  t.mock.timers.tick(105_000);
  const decision = await settling;
  // The cold review that touched the checkout still activates the final sign-off gate (README); no blocker of its own.
  assert.notEqual(decision?.entries?.at(-1)?.customType, "pi-daddy-cold-review");
  assert.deepEqual(f.of(REVIEW_UNAVAILABLE_ENTRY), [
    {
      v: 1,
      purpose: "cold-review",
      reason: "timeout",
      scope: f.of(REVIEW_UNAVAILABLE_ENTRY)[0].scope,
      timeoutSec: 120,
    },
  ]);
  const ended = f.of(MODEL_USAGE_ENTRY).filter((entry) => entry.kind === "call");
  assert.deepEqual(
    ended.map(({ purpose, usage, usageUnavailable }) => ({ purpose, usage, usageUnavailable })),
    [{ purpose: "cold-review", usage: undefined, usageUnavailable: "stopped" }],
  );
  assert.equal(f.call("delegate", { agent: "review" }), undefined, "medium's one round is still there");
  assert.equal(f.call("delegate", { agent: "review" })?.block, true, "and it is the only one");
});

// Breaks if runColdDiffReview treats a provider's `stopReason: "error"` answer as anything but an unavailable review
// that spends no round, or meteredStream records it as other than `call-failed` (partial usage kept).
test("a provider error is recorded with its message, metered as call-failed, and spends no round", async (t) => {
  const f = await settingRequest(t, async () => ({
    stopReason: "error",
    errorMessage: "upstream 503",
    usage: some,
    content: [],
  }));
  assert.notEqual((await f.settle())?.entries?.at(-1)?.customType, "pi-daddy-cold-review");
  const [entry] = f.of(REVIEW_UNAVAILABLE_ENTRY);
  assert.equal(entry.reason, "provider-error");
  assert.equal(entry.detail, "upstream 503");
  const ended = f.of(MODEL_USAGE_ENTRY).find((data) => data.kind === "call");
  assert.equal(ended.usageUnavailable, "call-failed");
  assert.deepEqual(ended.usage, some, "non-zero partial usage is kept as a lower bound");
  assert.equal(f.call("delegate", { agent: "review" }), undefined);
});

// Breaks if reviewTimeoutSec stops reading `delegation.reviewTimeoutSec` from ecosystem.json, or that setting is no
// longer validated (src/kernel/ecosystem-config.ts), which would let a malformed file shorten every review to nothing.
test("delegation.reviewTimeoutSec overrides the review limit; a malformed value is not used", async () => {
  const dir = await tempDir("review-timeout-config-");
  const env = { PI_CODING_AGENT_DIR: dir } as NodeJS.ProcessEnv;
  assert.equal(reviewTimeoutSec(env), 120);
  await writeFile(join(dir, "ecosystem.json"), JSON.stringify({ delegation: { reviewTimeoutSec: 300 } }));
  assert.equal(reviewTimeoutSec(env), 300);
  await writeFile(join(dir, "ecosystem.json"), JSON.stringify({ delegation: { reviewTimeoutSec: 1 } }));
  assert.equal(reviewTimeoutSec(env), 120);
});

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
    "cold-review",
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
