/** The request's health line (extensions/request-health.ts, decision 2026-12-05). */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { claimSignoffReview, noteReviewRequest, settleReviewedRequest } from "../extensions/final-review.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { MODEL_USAGE_ENTRY } from "../src/executors/child-usage.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { initializeSessionAutoMode, closeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import { PLAN_NOT_STARTED_MESSAGE, registerWorkMode, initializeWorkMode } from "../extensions/work-mode.ts";
import {
  FINAL_REVIEW_BLOCKED_MESSAGE,
  FINAL_REVIEW_PASSED_ENTRY,
  FINAL_REVIEW_UNCONFIRMED_MESSAGE,
} from "../extensions/review-records.ts";
import {
  healthFlagContent,
  healthHistory,
  healthLine,
  recordRequestHealth,
  REQUEST_HEALTH_ENTRY,
  REQUEST_HEALTH_EVENT,
  REQUEST_HEALTH_MESSAGE,
  requestHealth,
  requestHealthFeed,
  SNAPSHOT_FAILED_FLAG,
} from "../extensions/request-health.ts";

after(cleanupTempDirs);

const priced = (total: number, totalFromProvider = false) => ({
  input: 10,
  output: 5,
  cost: { total, totalFromProvider },
});
const assistant = (usage?: unknown) => ({ type: "message", message: { role: "assistant", content: [], usage } });
const result = (
  toolName: string,
  text: string,
  options: { isError?: boolean; usage?: unknown; toolCallId?: string } = {},
) => ({
  type: "message",
  message: { role: "toolResult", toolName, content: [{ type: "text", text }], ...options },
});
const custom = (customType: string, data: Record<string, unknown> = {}) => ({ type: "custom", customType, data });
const shown = (customType: string) => ({ type: "custom_message", customType, content: "x", display: true });

test("a request's line counts its calls, cost, delegations and reviews from the records already written", () => {
  // Breaks if: Daddy's calls made inside a tool are counted twice (they are in that tool's result usage), the
  // started record counts as a call, the sign-off count is not the gate's, or a passing request is flagged.
  const health = requestHealth(
    [
      { type: "message", message: { role: "user", content: [{ type: "text", text: "do it" }] } },
      assistant(priced(0.002)),
      result("delegate", "VERDICT: PASS", { usage: priced(0.01), toolCallId: "t1" }),
      custom(MODEL_USAGE_ENTRY, { v: 1, kind: "started", call: "c1", purpose: "classifier-test" }),
      custom(MODEL_USAGE_ENTRY, { v: 1, kind: "call", call: "c1", purpose: "classifier-test", usage: priced(0.001) }),
      custom(MODEL_USAGE_ENTRY, { v: 1, kind: "call", call: "c2", purpose: "x", toolCallId: "t1", usage: priced(5) }),
      custom(MODEL_USAGE_ENTRY, { v: 1, kind: "tool", toolCallId: "t1", toolName: "delegate", calls: 1 }),
      custom(FINAL_REVIEW_PASSED_ENTRY, { candidate: "x" }),
      assistant(priced(0.003)),
    ],
    4_240,
    1,
  );
  assert.equal(health.modelCalls, 2);
  assert.equal(health.daddyCalls, 1);
  assert.equal(health.delegations, 1);
  assert.equal(Math.round(health.costUsd * 1e6), 16_000);
  assert.equal(health.costIncomplete, false);
  assert.deepEqual(health.reviews, { signoff: 1, refused: 0 });
  assert.equal(health.outcome, "passed");
  assert.deepEqual(health.flags, []);
  assert.equal(
    healthLine(health),
    "2 model calls (+1 by Daddy) · tokens unknown · 4.2 s · $0.0160 · 1 delegation · reviews: 1 verify review · signed off",
  );
  assert.equal(healthFlagContent(health), undefined, "nothing off: nothing in the chat");
});

test("what went wrong is flagged: a refusal loop, a plan sent on, reminders, errors, the verdict", () => {
  // Breaks if: a refusal by Daddy's limits counts as a tool error (or any error saying "did not run" counts as a
  // refusal), a sent-on plan goes unflagged, or the thresholds move.
  const refusal = "delegate did not run: this request already had 2 review rounds and a request allows 2";
  const entries = [
    assistant(priced(0.001)),
    shown(PLAN_NOT_STARTED_MESSAGE),
    result("delegate", refusal, { isError: true }),
    result("quick_review", "quick_review did not run: Standard allows one check", { isError: true }),
    result("bash", "Checks and setup after the failure did not run", { isError: true }),
    shown("principal-verify-before-settle"),
    shown("principal-verify-before-settle"),
    shown(FINAL_REVIEW_BLOCKED_MESSAGE),
  ];
  const health = requestHealth(entries, 1000);
  assert.equal(health.reviews.refused, 2);
  assert.equal(health.toolErrors, 1);
  assert.equal(health.sentOn, 1);
  assert.equal(health.verifyNudges, 2);
  assert.equal(health.outcome, "blocked");
  assert.deepEqual(health.flags, [
    "the delivery settled BLOCKED",
    "2 calls refused by Daddy's limits",
    "the request was sent on after only announcing a plan",
    "2 reminders to verify the work",
  ]);
  assert.match(
    healthFlagContent(health)!,
    /^Request health: 1 model call · tokens unknown · 1 s · \$0\.0010 · reviews: 2 refused · BLOCKED\nCheck: the delivery settled BLOCKED/,
  );

  const one = requestHealth(
    [result("delegate", refusal, { isError: true }), shown("principal-verify-before-settle")],
    0,
  );
  assert.deepEqual(one.flags, [], "one refusal and one reminder are ordinary");
  const errors = requestHealth(
    Array.from({ length: 5 }, () => result("bash", "exit 1", { isError: true })),
    0,
  );
  assert.deepEqual(errors.flags, ["5 tool calls failed"]);
  const unconfirmed = requestHealth([shown(FINAL_REVIEW_UNCONFIRMED_MESSAGE)], 0);
  assert.equal(unconfirmed.outcome, "unconfirmed");
  assert.deepEqual(unconfirmed.flags, ["the verify review could not confirm everything"]);
  // Breaks if a request whose start could not be snapshotted in a Git working copy settles with nothing said
  // (decision 2026-12-10): that state took Standard's sign-off from 33 benchmark sessions and showed nowhere.
  const unpinned = requestHealth([assistant(priced(0.001))], 0, 0, undefined, true);
  assert.deepEqual(unpinned.flags, [SNAPSHOT_FAILED_FLAG]);
  assert.match(
    healthFlagContent(unpinned)!,
    /\nCheck: the working copy could not be snapshotted when the request began/,
  );
  assert.deepEqual(requestHealth([assistant(priced(0.001))], 0, 0, undefined, false).flags, []);
  // Breaks if a model call Daddy stopped for silence goes unsaid (decision 2026-12-10).
  const silent = requestHealth(
    [assistant(priced(0.001)), { type: "custom", customType: "pi-daddy-model-silence", data: { v: 1 } }],
    0,
  );
  assert.equal(silent.silenceStops, 1);
  assert.deepEqual(silent.flags, ["Daddy stopped 1 model call that sent nothing for the limit"]);
  assert.equal(requestHealth([assistant(priced(0.001))], 0).silenceStops, undefined);
});

test("a zero without the provider's own figure is no price: the line says unknown or at least, never a false total", () => {
  // Breaks if: cost reading drops observe.mjs's rule (a catalog with no price records 0), a delegation result that
  // reports nothing passes as free, or the line prints $0.0000 for a cost nobody measured.
  const unpriced = requestHealth([assistant(priced(0))], 0);
  assert.equal(unpriced.costIncomplete, true);
  assert.match(healthLine(unpriced), / · cost unknown · /);
  const billedZero = requestHealth([assistant(priced(0, true))], 0);
  assert.equal(billedZero.costIncomplete, false);
  assert.match(healthLine(billedZero), / · \$0\.0000 · /);
  const partly = requestHealth([assistant(priced(0.5)), result("delegate", "done")], 0);
  assert.equal(partly.costIncomplete, true, "a delegation result without usage spent what nothing recorded");
  assert.match(healthLine(partly), / · at least \$0\.5000 · /);
  const daddy = requestHealth(
    [
      assistant(priced(0.5)),
      custom(MODEL_USAGE_ENTRY, {
        v: 1,
        kind: "call",
        call: "c",
        purpose: "classifier-test",
        usageUnavailable: "none",
      }),
    ],
    0,
  );
  assert.equal(daddy.costIncomplete, true);
  assert.equal(requestHealth([], 0).costIncomplete, true, "nothing measured is not a measured zero");
});

test("recording: the entry and the event always, the chat and stderr only when something is off, never when stopped", (t) => {
  // Breaks if: a clean request posts a chat message, a flagged one does not, print mode hides it, a request the
  // user stopped is flagged, or a failed write throws into Pi's settle.
  const calls: { kind: string; value: unknown }[] = [];
  const pi = {
    appendEntry: (customType: string, data: unknown) => calls.push({ kind: "entry:" + customType, value: data }),
    sendMessage: (message: unknown) => calls.push({ kind: "message", value: message }),
    events: { emit: (name: string, data: unknown) => calls.push({ kind: "event:" + name, value: data }), on() {} },
  } as unknown as ExtensionAPI;
  const written: string[] = [];
  const write = process.stderr.write;
  t.after(() => {
    process.stderr.write = write;
  });
  process.stderr.write = ((chunk: string) => written.push(String(chunk)) > 0) as typeof process.stderr.write;

  recordRequestHealth(pi, requestHealth([assistant(priced(0.001))], 500), { print: true });
  assert.deepEqual(
    calls.map((c) => c.kind),
    ["entry:" + REQUEST_HEALTH_ENTRY, "event:" + REQUEST_HEALTH_EVENT],
  );
  assert.equal(
    (calls[0]!.value as { line: string }).line,
    "1 model call · tokens unknown · 0.5 s · $0.0010 · reviews: none",
  );
  assert.deepEqual(written, []);

  calls.length = 0;
  const flagged = requestHealth([shown(FINAL_REVIEW_BLOCKED_MESSAGE)], 0);
  recordRequestHealth(pi, flagged, { print: true });
  assert.deepEqual(
    calls.map((c) => c.kind),
    ["entry:" + REQUEST_HEALTH_ENTRY, "event:" + REQUEST_HEALTH_EVENT, "message"],
  );
  assert.deepEqual(calls[2]!.value, {
    customType: REQUEST_HEALTH_MESSAGE,
    content: healthFlagContent(flagged),
    display: true,
  });
  assert.deepEqual(written, [healthFlagContent(flagged) + "\n"]);

  calls.length = 0;
  written.length = 0;
  recordRequestHealth(pi, flagged, { print: true, aborted: true });
  assert.deepEqual(
    calls.map((c) => c.kind),
    ["entry:" + REQUEST_HEALTH_ENTRY, "event:" + REQUEST_HEALTH_EVENT],
  );
  assert.equal((calls[0]!.value as { aborted?: boolean }).aborted, true);
  assert.match((calls[0]!.value as { line: string }).line, / · stopped$/);
  assert.deepEqual(written, []);

  const failing = {
    appendEntry: () => {
      throw Error("disk full");
    },
  } as unknown as ExtensionAPI;
  const error = console.error;
  t.after(() => {
    console.error = error;
  });
  console.error = () => {};
  assert.doesNotThrow(() => recordRequestHealth(failing, flagged));
});

test("the dashboard card reads the last five records back from the branch and adds each new one", () => {
  // Breaks if: a resumed session shows an empty card, the card grows without bound, or a payload that is not a
  // record (another extension on the bus) is shown.
  const records = Array.from({ length: 7 }, (_, i) => ({
    ...custom(REQUEST_HEALTH_ENTRY, { line: `request ${i}`, flags: i === 6 ? ["the delivery settled BLOCKED"] : [] }),
    timestamp: `2026-12-05T10:00:0${i}.000Z`,
  }));
  assert.deepEqual(
    healthHistory([assistant(), ...records]).map((h) => [h.at.slice(17, 19), h.line, h.flags.length]),
    [
      ["02", "request 2", 0],
      ["03", "request 3", 0],
      ["04", "request 4", 0],
      ["05", "request 5", 0],
      ["06", "request 6", 1],
    ],
  );
  const listeners = new Map<string, (payload: unknown) => void>();
  const pi = { events: { on: (name: string, fn: (payload: unknown) => void) => listeners.set(name, fn) } };
  let changed = 0;
  const feed = requestHealthFeed(pi as unknown as ExtensionAPI, () => changed++);
  feed.read({ sessionManager: { getBranch: () => records } });
  assert.equal(feed.lines.length, 5);
  listeners.get(REQUEST_HEALTH_EVENT)!({ line: "request 7", flags: [] });
  listeners.get(REQUEST_HEALTH_EVENT)!({ unrelated: true });
  assert.deepEqual(
    feed.lines.map((h) => h.line),
    ["request 3", "request 4", "request 5", "request 6", "request 7"],
  );
  assert.equal(changed, 1);
});

test("work mode records each owning request's health once it has settled, counted from where it began", async () => {
  // Breaks if: the start index is not taken at before_agent_start (an earlier request's calls are counted), the
  // record waits for the settle hook (which another extension's hook can still continue), or a child session
  // records one.
  for (const depth of [0, 1]) {
    const session = {
      episodeId: "health",
      ownerBound: true,
      depth,
      reloadLifecycle: { root: {} },
    } as unknown as GrantsSession;
    const branch: unknown[] = [assistant(priced(1)), assistant(priced(1))];
    const recorded: { customType: string; data: any }[] = [];
    const hooks = new Map<string, (...args: any[]) => any>();
    const pi = {
      appendEntry: (customType: string, data: unknown) => recorded.push({ customType, data }),
      sendMessage: () => {},
      on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler),
      registerCommand: () => {},
    } as unknown as ExtensionAPI;
    const ctx = {
      sessionManager: { getSessionId: () => "health", getEntries: () => [], getBranch: () => branch },
      ui: { notify: () => {} },
    } as unknown as ExtensionContext;
    await initializeSessionAutoMode(session, {}, "health");
    try {
      registerWorkMode(pi, session);
      initializeWorkMode(pi, session, ctx, "startup", {});
      hooks.get("before_agent_start")!({ prompt: "fix it", systemPromptOptions: {} }, ctx);
      branch.push(assistant(priced(0.25)), result("bash", "exit 1", { isError: true }), assistant(priced(0.25)));
      const health = () => recorded.filter((r) => r.customType === REQUEST_HEALTH_ENTRY);
      assert.equal(health().length, 0, "nothing before the request settles");
      hooks.get("agent_settled")!({ aborted: false }, ctx);
      if (depth) {
        assert.equal(health().length, 0, "a child session's parent accounts for it");
        continue;
      }
      assert.equal(health().length, 1);
      assert.equal(health()[0]!.data.modelCalls, 2);
      assert.equal(health()[0]!.data.costUsd, 0.5);
      assert.equal(health()[0]!.data.toolErrors, 1);
      hooks.get("agent_settled")!({ aborted: false }, ctx);
      assert.equal(health().length, 1, "once per request");
    } finally {
      await closeSessionAutoMode(session);
    }
  }
});

test("the verify reviews on the line are the ones the gate counted, read before the request's review state is cleared", async () => {
  // Breaks if: agent_settled forgets the reviewed request (forgetReviewedRequest) before the line is computed, so
  // every line says no sign-off ran.
  const cwd = await tempDir("request-health-");
  execFileSync("git", ["init", "--quiet"], { cwd });
  await writeFile(join(cwd, "app"), "before");
  execFileSync("git", ["add", "app"], { cwd });
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-qm", "base"], { cwd });
  const session = {
    episodeId: "h",
    ownerBound: true,
    depth: 0,
    reloadLifecycle: { root: {} },
  } as unknown as GrantsSession;
  const recorded: { customType: string; data: any }[] = [];
  const hooks = new Map<string, (...args: any[]) => any>();
  const pi = {
    appendEntry: (customType: string, data: unknown) => recorded.push({ customType, data }),
    sendMessage: () => {},
    on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler),
    registerCommand: () => {},
  } as unknown as ExtensionAPI;
  const ctx = {
    cwd,
    sessionManager: { getSessionId: () => "h", getEntries: () => [], getBranch: () => [] },
    ui: { notify: () => {} },
  } as unknown as ExtensionContext;
  await initializeSessionAutoMode(session, {}, "h");
  try {
    registerWorkMode(pi, session);
    initializeWorkMode(pi, session, ctx, "startup", {});
    hooks.get("before_agent_start")!({ prompt: "fix it and review it", systemPromptOptions: {} }, ctx);
    await writeFile(join(cwd, "app"), "delivered");
    noteReviewRequest(session, "review", cwd);
    const hold = settleReviewedRequest(session, { outcome: "completed", entries: [], continue: false } as never);
    assert.equal((hold?.entries?.at(-1) as { customType?: string })?.customType, "pi-daddy-final-review");
    assert.equal(claimSignoffReview(session, cwd), "open");
    hooks.get("agent_settled")!({ aborted: false }, ctx);
    const health = recorded.find((r) => r.customType === REQUEST_HEALTH_ENTRY);
    assert.equal(health?.data.reviews.signoff, 1);
  } finally {
    await closeSessionAutoMode(session);
  }
});

test("dashboard resume stops as soon as its bounded page is full", () => {
  const older = {
    get type() {
      throw Error("old history read");
    },
  };
  const record = (line: string) => ({ type: "custom", customType: REQUEST_HEALTH_ENTRY, data: { line, flags: [] } });
  assert.deepEqual(
    healthHistory([older, record("a"), assistant(), record("b")], 2).map((h) => h.line),
    ["a", "b"],
  );
  assert.deepEqual(healthHistory([older], 0), []);
});
