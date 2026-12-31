/**
 * The review rounds the model may start itself follow the stated task size, in Standard and Ambitious alike (AGENTS.md
 * decisions of 2026-11-30, 2026-12-03 and 2026-12-11), and the verify review Daddy asks for is not one of them. These
 * are limits; nothing here shows that sized work is better or cheaper.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentBeforeSettleEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  finalReviewAssignment,
  noteReviewRequest,
  readRequestStart,
  settleReviewedRequest,
  startIndependentReview,
} from "../extensions/final-review.ts";
import { nativeOutcome } from "./final-review-harness.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { initializeSessionAutoMode, closeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import {
  initializeWorkMode,
  PLAN_NOT_STARTED_MESSAGE,
  registerWorkMode,
  setWorkMode,
} from "../extensions/work-mode.ts";
import {
  announcedPlanOnly,
  REVIEW_ROUNDS_BY_SIZE,
  delegationUnits,
  standardWorkMode,
  startsReviewRound,
  statedTaskSize,
} from "../src/kernel/work-mode.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const balanced = { mode: "ambitious" as const, emphases: [] };

/**
 * An owning parent with no `review` definition, so the verify review cannot follow the delivered change: where verify
 * is on (Ambitious, or a request that asks for a review), a review the model ran arms it, the rule of 2026-12-02. With
 * a reviewer, the delivered change arms it: test/standard-signoff.test.ts.
 */
async function fixture(t: { after: (fn: () => unknown) => void }) {
  const session = {
    episodeId: "work-mode-effort",
    ownerBound: true,
    depth: 0,
    reloadLifecycle: { root: {} },
  } as unknown as GrantsSession;
  const hooks = new Map<string, (...args: any[]) => any>();
  const records: unknown[] = [];
  const pi = {
    appendEntry: (customType: string, data: unknown) => records.push({ type: "custom", customType, data }),
    on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler),
    registerCommand: () => {},
  } as unknown as ExtensionAPI;
  const ctx = {
    sessionManager: { getSessionId: () => "effort-native", getEntries: () => records, getBranch: () => records },
    ui: { notify: () => {} },
  } as unknown as ExtensionContext;
  await initializeSessionAutoMode(session, {}, "effort-native");
  t.after(() => closeSessionAutoMode(session));
  registerWorkMode(pi, session);
  initializeWorkMode(pi, session, ctx, "startup", {});
  const start = (prompt = "Fix the pagination bug") =>
    hooks.get("before_agent_start")!({ prompt, systemPromptOptions: { sections: {} } }, ctx);
  const say = (text: string) =>
    hooks.get("message_end")!({ message: { role: "assistant", content: [{ type: "text", text }] } });
  const call = (toolName: string, input: unknown = {}) =>
    hooks.get("tool_call")!({ type: "tool_call", toolCallId: "c", toolName, input });
  return { session, hooks, ctx, start, say, call };
}

test("statedTaskSize reads the last size line, tolerating Markdown emphasis", () => {
  assert.equal(statedTaskSize("Size: small (one file, test given)"), "small");
  assert.equal(statedTaskSize("**Size:** Medium — three files"), "medium");
  assert.equal(statedTaskSize("- `Size: large`"), "large");
  assert.equal(statedTaskSize("Size: small\nmore work found\nSize: large"), "large");
  assert.equal(statedTaskSize("The page size: small screens break"), undefined, "only a line that starts with Size");
  assert.equal(statedTaskSize("Size: smallish"), undefined);
  assert.equal(statedTaskSize(""), undefined);
});

test("delegationUnits counts the children each delegation tool would start", () => {
  assert.equal(delegationUnits("delegate", {}), 1);
  assert.equal(delegationUnits("quick_review", { role: "review" }), 1);
  assert.equal(delegationUnits("delegate_all", { children: [{}, {}, {}] }), 3);
  assert.equal(delegationUnits("delegate_tournament", { approaches: ["a", "b"] }), 2);
  assert.equal(delegationUnits("delegate_describe", {}), undefined, "describing starts no child");
  assert.equal(delegationUnits("read", { path: "x" }), undefined);
});

// Breaks if the verify review the settle hold asks for is counted as a round or refused by the size bound: the request
// would then end BLOCKED after MAX_CONTINUATIONS. Also breaks if a review stops arming the verify review where it is
// on and the delivery cannot be measured, or starts arming it where verify is off (Standard, decision 2026-12-11).
test("a pending verify review is allowed and uncounted at any stated size; Standard owes none", async (t) => {
  const cwd = await tempDir("effort-signoff-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd });
  git("init", "--quiet");
  await writeFile(join(cwd, "app"), "before");
  git("add", "app");
  git("commit", "-qm", "base");
  const f = await fixture(t);
  const ctx = { ...f.ctx, cwd };
  const call = (toolName: string, input: unknown) =>
    f.hooks.get("tool_call")!({ type: "tool_call", toolCallId: "c", toolName, input }, ctx);
  const settle = () =>
    settleReviewedRequest(f.session, {
      outcome: "completed",
      entries: [],
      continue: false,
    } as unknown as AgentBeforeSettleEvent);
  setWorkMode(f.session, balanced, "session");
  f.hooks.get("before_agent_start")!({ prompt: "Fix the app", systemPromptOptions: { sections: {} } }, ctx);
  f.say("Size: small (one file)");
  assert.equal(call("delegate", { agent: "review" })?.block, true, "no verify review pending: small refuses a review");
  await writeFile(join(cwd, "app"), "after");
  noteReviewRequest(f.session, "review", cwd);
  assert.equal(settle()?.continue, true, "the settle hold asks for the verify review");
  assert.equal(call("delegate", { agent: "review" }), undefined, "the requested verify review runs at small");
  assert.equal(call("delegate", { agent: "review" }), undefined, "and is not counted against the size");
  assert.equal(call("delegate", { agent: "build" }), undefined, "other children are not bounded by size");
  assert.equal(call("delegate", { agent: "review", workspace: "elsewhere" })?.block, true, "only the checkout review");
  f.hooks.get("agent_settled")!();

  // Standard: a review the model ran owes no verify review.
  setWorkMode(f.session, standardWorkMode(), "session");
  f.hooks.get("before_agent_start")!({ prompt: "Fix the app", systemPromptOptions: { sections: {} } }, ctx);
  f.say("Size: large");
  await writeFile(join(cwd, "app"), "after again");
  assert.equal(call("quick_review", { role: "review" }), undefined, "large allows one round");
  noteReviewRequest(f.session, "review", cwd);
  assert.equal(settle(), undefined, "Standard asks for no verify review");
  f.hooks.get("agent_settled")!();

  // Standard, and the request asks for a review: one round at any size, and it arms the verify review.
  f.hooks.get("before_agent_start")!(
    { prompt: "Fix the app and review it", systemPromptOptions: { sections: {} } },
    ctx,
  );
  f.say("Size: small");
  await writeFile(join(cwd, "app"), "after a third time");
  assert.equal(call("quick_review", { role: "review" }), undefined);
  assert.equal(call("quick_review", { role: "review" })?.block, true, "rounds spent");
  noteReviewRequest(f.session, "review", cwd);
  assert.equal(settle()?.continue, true);
  assert.equal(call("delegate", { agent: "review" }), undefined, "the verify review is not a round");
});

// Breaks if startsReviewRound stops recognising a review call, or counts parallel reviewers as separate rounds.
test("startsReviewRound counts one round per review call, parallel reviewers included", () => {
  assert.equal(startsReviewRound("delegate", { agent: "review" }), true);
  assert.equal(startsReviewRound("delegate", { agent: "review-security", workspace: "w" }), true);
  assert.equal(startsReviewRound("delegate", { agent: "build" }), false);
  assert.equal(startsReviewRound("delegate_all", { children: [{ agent: "build" }, { agent: "review-perf" }] }), true);
  assert.equal(startsReviewRound("delegate_all", { children: [{ agent: "build" }] }), false);
  assert.equal(startsReviewRound("quick_review", { role: "review" }), true);
  assert.equal(startsReviewRound("quick_review", { role: "architect" }), false);
  assert.equal(startsReviewRound("read", { agent: "review" }), false);
});

// Breaks if REVIEW_ROUNDS_BY_SIZE is loosened, if the tool_call hook (extensions/review-budget.ts) stops applying it,
// applies a different table in Ambitious, stops resetting it per request, or stops allowing one round when the
// user's request asks for a review. AGENTS.md decisions of 2026-12-02 (3 to 5 reviews in every Standard session of the
// 2026-12-01 benchmark) and 2026-12-11 (one table for both modes).
test("review rounds follow the stated size in both modes: none below large, one at large or when asked", async (t) => {
  assert.deepEqual(REVIEW_ROUNDS_BY_SIZE, { small: 0, medium: 0, large: 1 });
  const cwd = await tempDir("effort-sized-");
  execFileSync("git", ["init", "--quiet"], { cwd });
  const f = await fixture(t);
  const ctx = { ...f.ctx, cwd };
  const call = (toolName: string, input: unknown) =>
    f.hooks.get("tool_call")!({ type: "tool_call", toolCallId: "c", toolName, input }, ctx);
  const start = (prompt = "Build the limiter") =>
    f.hooks.get("before_agent_start")!({ prompt, systemPromptOptions: { sections: {} } }, ctx);
  for (const selection of [standardWorkMode(), balanced]) {
    setWorkMode(f.session, selection, "session");
    for (const size of ["small", "medium"]) {
      start();
      f.say(`Size: ${size}`);
      const refused = call("quick_review", { role: "review" });
      assert.equal(refused?.block, true, `${selection.mode}: no review at ${size}`);
      assert.match(refused.reason, /a review during the work is for large work[\s\S]*finish the work/);
      f.hooks.get("agent_settled")!();
    }
    start();
    f.say("Size: large");
    assert.equal(call("delegate", { agent: "review" }), undefined, `${selection.mode}: one review at large`);
    const second = call("delegate", { agent: "review-perf" });
    assert.equal(second?.block, true, `${selection.mode}: a second review at large is refused`);
    assert.match(second.reason, /already had 1 review round, all it allows/);
    f.hooks.get("agent_settled")!();
    start("Add the limiter, then have it reviewed");
    f.say("Size: small");
    assert.equal(call("delegate", { agent: "review" }), undefined, `${selection.mode}: asked for, one at small`);
    assert.equal(call("delegate", { agent: "review" })?.block, true);
    f.hooks.get("agent_settled")!();
  }
});

// Breaks if the tool_call hook stops refusing a review after a passing sign-off (extensions/review-budget.ts,
// signoffPassed) or stops claiming pending sign-off calls (claimSignoffReview): both let one request run review after
// review, as floor-area did five times in the 2026-12-01 release benchmark.
test("after a passing verify review another review is refused; verify calls are capped at two", async (t) => {
  const cwd = await tempDir("effort-passed-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd });
  git("init", "--quiet");
  await writeFile(join(cwd, "app"), "before");
  git("add", "app");
  git("commit", "-qm", "base");
  const f = await fixture(t);
  const ctx = { ...f.ctx, cwd };
  const call = (toolName: string, input: unknown) =>
    f.hooks.get("tool_call")!({ type: "tool_call", toolCallId: "c", toolName, input }, ctx);
  const settle = () =>
    settleReviewedRequest(f.session, { outcome: "completed", entries: [], continue: false } as never);
  setWorkMode(f.session, balanced, "session");
  // Pi runs every tool_call hook before the first change; this fake keeps only the last one, so the start is read here.
  f.hooks.get("before_agent_start")!({ prompt: "Fix the app", systemPromptOptions: { sections: {} } }, ctx);
  await readRequestStart(f.session);
  await writeFile(join(cwd, "app"), "after");
  noteReviewRequest(f.session, "review", cwd);
  assert.equal(settle()?.continue, true);
  assert.equal(call("delegate", { agent: "review" }), undefined, "the requested sign-off runs");
  // A passing verdict on the fully read candidate (stands in for the governed child run-delegation.ts starts).
  const assignment = finalReviewAssignment(f.session, "review", cwd)!;
  startIndependentReview(f.session, "review", cwd, ["tool:read"], "pass", assignment)!.finish(
    await nativeOutcome(cwd, ["app"]),
  );
  const refused = call("quick_review", { role: "review" });
  assert.equal(refused?.block, true, "no review after a pass");
  assert.match(refused.reason, /already passed[\s\S]*check only the changed files/);
  assert.equal(call("delegate", { agent: "build" }), undefined, "other work is not refused");
  // A new request starts afresh; two sign-off calls without a verdict spend the hold.
  f.hooks.get("agent_settled")!();
  f.hooks.get("before_agent_start")!(
    { prompt: "Fix it again and review it", systemPromptOptions: { sections: {} } },
    ctx,
  );
  await readRequestStart(f.session);
  await writeFile(join(cwd, "app"), "after again");
  assert.equal(call("delegate", { agent: "review" }), undefined, "a fresh request that asks may review");
  noteReviewRequest(f.session, "review", cwd);
  assert.equal(settle()?.continue, true);
  assert.equal(call("delegate", { agent: "review" }), undefined);
  assert.equal(call("delegate", { agent: "review" }), undefined);
  const spent = call("delegate", { agent: "review" });
  assert.equal(spent?.block, true, "a third sign-off call is refused");
  assert.match(spent.reason, /every final sign-off review this request allows has run/);
});

// Breaks if announcedPlanOnly stops recognising the replies that ended three Ambitious sessions of the first Luna
// run before any work (2026-12-03) or the bare `Size: small` that ended one in the 2026-12-05 run, or starts
// treating a question to the user, a reply with no size line or one that reports work as an unstarted plan.
test("announcedPlanOnly reads a size line followed by a first-person plan, or nothing but the size, not a question", () => {
  for (const reply of [
    "Size: small (one file; behavior fully specified). I’ll check the project layout, add `lru.cjs`, and run a quick demonstration.",
    "Size: small (diagnosis only).\n\nI’ll trace how `loadSettings()` reads and applies `timeoutMs`, then check why the configured value might be overridden.",
    "**Size:** medium\nLet me read the billing module first.",
    "Size: small",
    "**Size: medium** (two files).\n\nDone when:\n- totals add up\n- an empty list gives 0",
  ])
    assert.equal(announcedPlanOnly(reply), true, reply);
  for (const reply of [
    "Size: small\nThe function already handles that case; no change is needed.",
    "Size: medium. Before I start: which of the two exporters should I change?",
    "I'll read the file first.",
    "Size: small. Changed `lru.cjs`; the demonstration printed 3 then undefined.",
  ])
    assert.equal(announcedPlanOnly(reply), false, reply);
});

// Breaks if the owning parent may settle a request whose only reply stated a size and a plan with no tool run, if
// it is sent on more than once, or if a request that ran a tool is sent on. AGENTS.md decision 2026-12-04.
test("a request that only announced its plan is sent on once; one that ran a tool is not", async (t) => {
  const cwd = await tempDir("effort-unstarted-");
  execFileSync("git", ["init", "--quiet"], { cwd });
  const f = await fixture(t);
  const ctx = { ...f.ctx, cwd, model: { provider: "fixture", id: "active" } };
  const start = () =>
    f.hooks.get("before_agent_start")!({ prompt: "Write lru.cjs", systemPromptOptions: { sections: {} } }, ctx);
  const settle = () => f.hooks.get("agent_before_settle")!({}, ctx);
  const plan = "Size: small (one file). I’ll add `lru.cjs` and run a quick demonstration.";
  for (const selection of [balanced, standardWorkMode()]) {
    setWorkMode(f.session, selection, "session");
    start();
    f.say(plan);
    const sent = await settle();
    assert.equal(sent?.continue, true, `${selection.mode}: sent on`);
    assert.equal(sent.entries.at(-1).customType, PLAN_NOT_STARTED_MESSAGE);
    assert.match(sent.entries.at(-1).content, /nothing has run yet in this request\. Do it now/);
    f.say(plan);
    assert.notEqual((await settle())?.entries?.at(-1)?.customType, PLAN_NOT_STARTED_MESSAGE, "only once");
    f.hooks.get("agent_settled")!();
    start();
    f.say(plan);
    f.hooks.get("tool_call")!({ type: "tool_call", toolCallId: "r", toolName: "read", input: { path: "x" } }, ctx);
    assert.notEqual((await settle())?.entries?.at(-1)?.customType, PLAN_NOT_STARTED_MESSAGE, "a tool ran");
    f.hooks.get("agent_settled")!();
  }
});
