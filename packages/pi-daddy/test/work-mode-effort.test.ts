/**
 * Ambitious effort follows the stated task size (AGENTS.md decision of 2026-11-30, "Ambitious effort follows the
 * stated task size"). These are limits and guidance; nothing here shows that sized work is better or cheaper.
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
  AMBITIOUS_CHILDREN_BY_SIZE,
  announcedPlanOnly,
  ambitiousEffortRefusal,
  REVIEW_ROUNDS_BY_SIZE,
  delegationUnits,
  standardWorkMode,
  startsReviewRound,
  statedTaskSize,
  workModeGuidance,
} from "../src/kernel/work-mode.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const balanced = { mode: "ambitious" as const, emphases: [] };

/**
 * An owning parent with no `review` definition to ask for sign-off. Its Standard requests therefore keep the round
 * budget of 2026-12-02 (rounds by size, sign-off after a review), which the Standard arms below pin. Standard with a
 * reviewer has no rounds below large and one sign-off armed by its delivery (decision 2026-12-03):
 * test/standard-signoff.test.ts.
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
  assert.equal(delegationUnits("delegate_chain", { steps: [{}, {}] }), 2);
  assert.equal(delegationUnits("delegate_tournament", { approaches: ["a", "b"] }), 2);
  assert.equal(delegationUnits("delegate_describe", {}), undefined, "describing starts no child");
  assert.equal(delegationUnits("read", { path: "x" }), undefined);
});

// Breaks if AMBITIOUS_CHILDREN_BY_SIZE is loosened (small > 0, medium > 2) or the tournament check in
// ambitiousEffortRefusal stops requiring large.
test("ambitiousEffortRefusal maps stated size to delegated children and tournaments", () => {
  assert.deepEqual(AMBITIOUS_CHILDREN_BY_SIZE, { small: 0, medium: 2, large: undefined });
  assert.match(ambitiousEffortRefusal("small", 0, "delegate", {})!, /Size: small.*allows 0.*Edit directly/);
  assert.match(ambitiousEffortRefusal("small", 0, "quick_review", {})!, /allows 0/);
  assert.equal(ambitiousEffortRefusal("medium", 0, "delegate", {}), undefined);
  assert.equal(ambitiousEffortRefusal("medium", 1, "quick_review", {}), undefined);
  assert.match(ambitiousEffortRefusal("medium", 2, "delegate", {})!, /allows 2 delegated children.*2 already ran/);
  assert.match(ambitiousEffortRefusal("medium", 0, "delegate_all", { children: [{}, {}, {}] })!, /needs 3/);
  assert.equal(ambitiousEffortRefusal(undefined, 1, "delegate", {}), undefined, "unsized is medium, not small");
  assert.match(ambitiousEffortRefusal(undefined, 2, "delegate", {})!, /unsized request/);
  for (const size of ["small", "medium", undefined] as const)
    assert.match(
      ambitiousEffortRefusal(size, 0, "delegate_tournament", { approaches: ["a", "b"] })!,
      /reserves tournaments for `Size: large`/,
    );
  assert.equal(ambitiousEffortRefusal("large", 0, "delegate_tournament", { approaches: ["a", "b"] }), undefined);
  assert.equal(ambitiousEffortRefusal("large", 40, "delegate_all", { children: [{}, {}] }), undefined);
  assert.equal(ambitiousEffortRefusal("small", 0, "edit", {}), undefined, "non-delegation tools are never gated");
  assert.match(ambitiousEffortRefusal("small", 0, "delegate", {})!, /state the new size on its own line/);
});

// Breaks if the tool_call/message_end hooks in registerWorkMode stop gating Ambitious parents, start gating
// Standard, or stop resetting the size and count in before_agent_start.
test("the Ambitious parent hook blocks by stated size; Standard and restated sizes pass", async (t) => {
  const f = await fixture(t);
  setWorkMode(f.session, balanced, "session");
  f.start();
  f.say("Size: small (one file, failing test given)");
  const blocked = f.call("delegate", { agent: "review" });
  assert.equal(blocked?.block, true);
  assert.match(blocked.reason, /Size: small/);
  f.say("Size: large (user asked for a second reviewer)");
  assert.equal(f.call("delegate", { agent: "review" }), undefined);
  assert.equal(f.call("delegate_tournament", { approaches: ["a", "b"] }), undefined);
  f.hooks.get("agent_settled")!();

  f.start();
  assert.equal(f.call("delegate"), undefined, "a new request starts unsized (medium)");
  assert.equal(f.call("quick_review"), undefined);
  assert.equal(f.call("delegate")?.block, true, "the third unsized child is refused");
  f.hooks.get("agent_settled")!();

  f.start("Size: large\nBuild the floor-area module");
  assert.equal(f.call("delegate_all", { children: [{}, {}, {}, {}] }), undefined, "the prompt may state the size");
  f.hooks.get("agent_settled")!();

  setWorkMode(f.session, standardWorkMode(), "session");
  f.start();
  f.say("Size: small");
  assert.equal(f.call("delegate_tournament", { approaches: ["a", "b"] }), undefined, "Standard is not gated");
  assert.equal(f.call("delegate"), undefined);
});

// Breaks if the parent sizing line or the large-only qualifier is removed from workModeGuidance, or if the
// fanout figure that nudged toward spending returns.
test("Ambitious parent guidance asks for a size; Standard stays a no-op", () => {
  assert.equal(workModeGuidance(standardWorkMode(), "parent"), undefined);
  const parent = workModeGuidance(balanced, "parent")!;
  assert.match(parent, /Size the task first and state it on its own line: `Size: small`/);
  assert.match(parent, /none at small, two children at medium or unsized, tournaments only at large/);
  assert.match(parent, /A requested final sign-off review is always allowed/);
  // Breaks if the parent guidance drops the size-proportional review count or the change-only check after a pass
  // (AGENTS.md decision 2026-12-02). principal-pi-skills' bootstrap/BOOTSTRAP.md states the change-only check in the
  // same words; since 2026-12-03 it leaves reviews during the work to large work or Ambitious mode, which is here.
  assert.match(parent, /Reviews follow it too: none at small, one at medium, two at large/);
  assert.match(parent, /after a passing review, a later fix gets a check of only what changed/);
  assert.match(parent, /A question needs no size/);
  // principal-pi-skills bootstrap/BOOTSTRAP.md defines the three sizes in the same words; change both together.
  for (const definition of [
    "`Size: small` (one or two files, behaviour fixed by the request or an existing test, no contract, schema, security or public API change)",
    "`Size: medium` (several files, or behaviour no test pins yet, inside existing contracts)",
    "`Size: large` (a new module or contract, a shared boundary, or depth the user asked for)",
  ])
    assert.ok(parent.includes(definition), definition);
  assert.match(parent, /Balanced ambitious mode, at large size: add a second reviewer/);
  assert.doesNotMatch(parent, /24 active descendants/);
  assert.match(workModeGuidance({ mode: "ambitious", emphases: ["speed"] }, "parent")!, /Size the task first/);
  assert.doesNotMatch(workModeGuidance(balanced, "child")!, /Size the task/);
});

// Breaks if assessBeforeSettle again sends every balanced-Ambitious diff to the cold review, or applies the
// small-diff skip to an explicit Deeper proof emphasis.
test("balanced Ambitious skips the automatic cold review for a small diff; Deeper proof still reviews it", async (t) => {
  const cwd = await tempDir("effort-review-");
  execFileSync("git", ["init", "--quiet"], { cwd });
  const previous = { ...process.env };
  t.after(() => {
    for (const key of ["PI_ECO_MODEL_STRONG", "PI_CODING_AGENT_DIR", "PI_DADDY_AUTO_REVIEW"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.PI_CODING_AGENT_DIR = cwd;
  process.env.PI_ECO_MODEL_STRONG = "fixture/strong";
  delete process.env.PI_DADDY_AUTO_REVIEW;
  const f = await fixture(t);
  const calls: string[] = [];
  const ctx = {
    ...f.ctx,
    cwd,
    model: { provider: "fixture", id: "active" },
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id }),
      streamSimple: (model: { id: string }) => {
        calls.push(model.id);
        return { result: async () => ({ content: [{ type: "text", text: "VERDICT: PASS" }] }) };
      },
    },
  };
  // The edits happen inside the request: the cold review sees only what changed since the request began.
  const settle = async (prompt: string, edit: () => Promise<unknown>) => {
    f.hooks.get("before_agent_start")!({ prompt, systemPromptOptions: { sections: {} } }, ctx);
    await edit();
    await f.hooks.get("agent_before_settle")!({}, ctx);
    f.hooks.get("agent_settled")!();
  };
  const page = (n: number) => writeFile(join(cwd, "page.ts"), `export const last = (n: number) => n - ${n};\n`);
  setWorkMode(f.session, balanced, "session");
  await settle("Fix the off-by-one", () => page(1));
  assert.deepEqual(calls, [], "one small file: no automatic review in balanced Ambitious");
  setWorkMode(f.session, { mode: "ambitious", emphases: ["depth"] }, "session");
  await settle("Fix the off-by-one", () => page(2));
  assert.deepEqual(calls, ["strong"], "explicit Deeper proof reviews every diff");
  setWorkMode(f.session, balanced, "session");
  await settle("Fix both files", async () => {
    await page(3);
    await writeFile(join(cwd, "other.ts"), "export const other = 1;\n");
  });
  assert.deepEqual(calls, ["strong", "strong"], "two files: balanced Ambitious reviews");
});

// Breaks if the final sign-off exemption in the tool_call hook of registerWorkMode is removed: the settle hold then
// asks for a review delegate that the size bound refuses, and the request ends BLOCKED after MAX_CONTINUATIONS.
test("a pending final sign-off review is allowed and uncounted at any stated size", async (t) => {
  const cwd = await tempDir("effort-signoff-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd });
  git("init", "--quiet");
  await writeFile(join(cwd, "app"), "before");
  git("add", "app");
  git("commit", "-qm", "base");
  const f = await fixture(t);
  const ctx = { ...f.ctx, cwd };
  setWorkMode(f.session, balanced, "session");
  f.hooks.get("before_agent_start")!({ prompt: "Fix the app", systemPromptOptions: { sections: {} } }, ctx);
  f.say("Size: small (one file)");
  const call = (toolName: string, input: unknown) =>
    f.hooks.get("tool_call")!({ type: "tool_call", toolCallId: "c", toolName, input }, ctx);
  assert.equal(call("delegate", { agent: "review" })?.block, true, "no sign-off pending: small refuses a review");
  await writeFile(join(cwd, "app"), "after");
  noteReviewRequest(f.session, "review", cwd);
  const hold = settleReviewedRequest(f.session, {
    outcome: "completed",
    entries: [],
    continue: false,
  } as unknown as AgentBeforeSettleEvent);
  assert.equal(hold?.continue, true, "the settle hold asks for a final review");
  assert.equal(call("delegate", { agent: "review" }), undefined, "the requested sign-off review runs at small");
  assert.equal(call("delegate", { agent: "review" }), undefined, "and is not counted against the size");
  assert.equal(call("delegate", { agent: "build" })?.block, true, "other children stay bounded");
  assert.equal(call("delegate", { agent: "review", workspace: "elsewhere" })?.block, true, "only the checkout review");
  // Standard without a reviewer to ask: two review rounds spent still leave the requested sign-off review allowed.
  setWorkMode(f.session, standardWorkMode(), "session");
  f.hooks.get("before_agent_start")!({ prompt: "Fix the app", systemPromptOptions: { sections: {} } }, ctx);
  await writeFile(join(cwd, "app"), "after again");
  assert.equal(call("quick_review", { role: "review" }), undefined);
  assert.equal(call("quick_review", { role: "review" }), undefined);
  assert.equal(call("quick_review", { role: "review" })?.block, true, "rounds spent");
  noteReviewRequest(f.session, "review", cwd);
  settleReviewedRequest(f.session, {
    outcome: "completed",
    entries: [],
    continue: false,
  } as unknown as AgentBeforeSettleEvent);
  assert.equal(call("delegate", { agent: "review" }), undefined, "the sign-off review is not a round");
});

// Breaks if startsReviewRound stops recognising a review call, or counts parallel reviewers as separate rounds.
test("startsReviewRound counts one round per review call, parallel reviewers included", () => {
  assert.equal(startsReviewRound("delegate", { agent: "review" }), true);
  assert.equal(startsReviewRound("delegate", { agent: "review-security", workspace: "w" }), true);
  assert.equal(startsReviewRound("delegate", { agent: "build" }), false);
  assert.equal(startsReviewRound("delegate_all", { children: [{ agent: "build" }, { agent: "review-perf" }] }), true);
  assert.equal(startsReviewRound("delegate_chain", { steps: [{ agent: "build" }, { agent: "review" }] }), true);
  assert.equal(startsReviewRound("delegate_all", { children: [{ agent: "build" }] }), false);
  assert.equal(startsReviewRound("quick_review", { role: "review" }), true);
  assert.equal(startsReviewRound("quick_review", { role: "architect" }), false);
  assert.equal(startsReviewRound("read", { agent: "review" }), false);
});

// Breaks if the tool_call hook in registerWorkMode stops counting review rounds, stops applying the bound in
// Standard or at large size, stops resetting it per request, or if assessBeforeSettle runs the automatic cold
// review after the rounds are spent. Forced by the 2026-11-30 benchmark's review-fix-review loops to the time limit.
test("each request allows two review rounds in Ambitious and reviewer-less Standard; the cold review counts and is skipped after", async (t) => {
  const cwd = await tempDir("effort-rounds-");
  execFileSync("git", ["init", "--quiet"], { cwd });
  const previous = { ...process.env };
  t.after(() => {
    for (const key of ["PI_ECO_MODEL_STRONG", "PI_CODING_AGENT_DIR"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.PI_CODING_AGENT_DIR = cwd;
  process.env.PI_ECO_MODEL_STRONG = "fixture/strong";
  const f = await fixture(t);
  const reviews: string[] = [];
  const ctx = {
    ...f.ctx,
    cwd,
    model: { provider: "fixture", id: "active" },
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id }),
      streamSimple: (model: { id: string }) => {
        reviews.push(model.id);
        return { result: async () => ({ content: [{ type: "text", text: "VERDICT: PASS" }] }) };
      },
    },
  };
  const call = (toolName: string, input: unknown) =>
    f.hooks.get("tool_call")!({ type: "tool_call", toolCallId: "c", toolName, input }, ctx);
  const start = () =>
    f.hooks.get("before_agent_start")!({ prompt: "Build the limiter", systemPromptOptions: { sections: {} } }, ctx);
  for (const selection of [standardWorkMode(), { mode: "ambitious" as const, emphases: [] }]) {
    setWorkMode(f.session, selection, "session");
    start();
    if (selection.mode === "ambitious") f.say("Size: large");
    assert.equal(call("delegate", { agent: "build" }), undefined, `${selection.mode}: building is not a review`);
    assert.equal(call("quick_review", { role: "review" }), undefined, `${selection.mode}: first round`);
    assert.equal(call("delegate_all", { children: [{ agent: "review" }, { agent: "review-security" }] }), undefined);
    const refused = call("delegate", { agent: "review" });
    assert.equal(refused?.block, true, `${selection.mode}: a third round is refused`);
    assert.match(refused.reason, /already had 2 review rounds[\s\S]*list its remaining findings/);
    assert.equal(call("quick_review", { role: "architect" }), undefined, "a non-review call still runs");
    await writeFile(join(cwd, "a.ts"), `export const a = "${selection.mode}";\n`.repeat(40));
    await writeFile(join(cwd, "b.ts"), `export const b = "${selection.mode}";\n`.repeat(40));
    await f.hooks.get("agent_before_settle")!({}, ctx);
    f.hooks.get("agent_settled")!();
    start();
    if (selection.mode === "ambitious") f.say("Size: large");
    assert.equal(call("delegate", { agent: "review" }), undefined, `${selection.mode}: the next request starts afresh`);
  }
  assert.deepEqual(reviews, [], "no automatic cold review after two rounds");
  // In balanced Ambitious the automatic review is a round: one more is allowed after it, then none.
  setWorkMode(f.session, { mode: "ambitious", emphases: [] }, "session");
  start();
  // A reply that reports work: a bare size line with no tool run would be sent on (decision 2026-12-05).
  f.say("Size: large. Wrote a.ts and b.ts.");
  await writeFile(join(cwd, "a.ts"), "export const a = 1;\n".repeat(40));
  await writeFile(join(cwd, "b.ts"), "export const b = 1;\n".repeat(40));
  reviews.length = 0;
  await f.hooks.get("agent_before_settle")!({}, ctx);
  assert.deepEqual(reviews, ["strong"]);
  assert.equal(call("delegate", { agent: "review" }), undefined);
  assert.equal(call("delegate", { agent: "review" })?.block, true);
});

// Breaks if REVIEW_ROUNDS_BY_SIZE is loosened, if the tool_call hook (extensions/review-budget.ts) stops applying it in
// Ambitious or in a Standard request whose sign-off cannot follow the delivery, or if the automatic cold review
// stops counting against it. AGENTS.md decision 2026-12-02: in the 2026-12-01 release benchmark every Standard
// session stated `Size: medium` or `Size: large` and ran 3 to 5 reviews.
test("review rounds follow the stated size in Ambitious and reviewer-less Standard; the cold review uses the same budget", async (t) => {
  assert.deepEqual(REVIEW_ROUNDS_BY_SIZE, { small: 0, medium: 1, large: 2 });
  const cwd = await tempDir("effort-sized-");
  execFileSync("git", ["init", "--quiet"], { cwd });
  const previous = { ...process.env };
  t.after(() => {
    for (const key of ["PI_ECO_MODEL_STRONG", "PI_CODING_AGENT_DIR"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.PI_CODING_AGENT_DIR = cwd;
  process.env.PI_ECO_MODEL_STRONG = "fixture/strong";
  const f = await fixture(t);
  const reviews: string[] = [];
  const ctx = {
    ...f.ctx,
    cwd,
    model: { provider: "fixture", id: "active" },
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id }),
      streamSimple: (model: { id: string }) => {
        reviews.push(model.id);
        return { result: async () => ({ content: [{ type: "text", text: "VERDICT: PASS" }] }) };
      },
    },
  };
  const call = (toolName: string, input: unknown) =>
    f.hooks.get("tool_call")!({ type: "tool_call", toolCallId: "c", toolName, input }, ctx);
  const start = () =>
    f.hooks.get("before_agent_start")!({ prompt: "Build the limiter", systemPromptOptions: { sections: {} } }, ctx);
  for (const selection of [standardWorkMode(), { mode: "ambitious" as const, emphases: [] }]) {
    setWorkMode(f.session, selection, "session");
    start();
    f.say("Size: small (one file, test given)");
    const small = call("quick_review", { role: "review" });
    assert.equal(small?.block, true, `${selection.mode}: no review at small`);
    assert.match(small.reason, /`Size: small` allows 0 review rounds[\s\S]*Edit directly/);
    f.hooks.get("agent_settled")!();
    start();
    f.say("Size: medium");
    assert.equal(call("delegate", { agent: "review" }), undefined, `${selection.mode}: one review at medium`);
    const medium = call("delegate", { agent: "review-perf" });
    assert.equal(medium?.block, true, `${selection.mode}: a second review at medium is refused`);
    assert.match(medium.reason, /`Size: medium` allows 1 review round per request[\s\S]*state the new size/);
    await writeFile(join(cwd, "a.ts"), "export const a = 1;\n".repeat(40));
    await writeFile(join(cwd, "b.ts"), "export const b = 1;\n".repeat(40));
    await f.hooks.get("agent_before_settle")!({}, ctx);
    assert.deepEqual(reviews, [], `${selection.mode}: no automatic review once medium's round ran`);
    f.hooks.get("agent_settled")!();
    start();
    f.say("Size: large");
    assert.equal(call("delegate", { agent: "review" }), undefined);
    assert.equal(call("delegate", { agent: "review-security" }), undefined, `${selection.mode}: two at large`);
    assert.equal(call("delegate", { agent: "review" })?.block, true);
    f.hooks.get("agent_settled")!();
  }
  // Medium with no voluntary review: the automatic review is its one round.
  setWorkMode(f.session, standardWorkMode(), "session");
  start();
  // A reply that reports work: a bare size line with no tool run would be sent on (decision 2026-12-05).
  f.say("Size: medium. Wrote a.ts.");
  await writeFile(join(cwd, "a.ts"), "export const a = 2;\n".repeat(40));
  await f.hooks.get("agent_before_settle")!({}, ctx);
  assert.deepEqual(reviews, ["strong"]);
  assert.equal(call("delegate", { agent: "review" })?.block, true, "the cold review spent the medium round");
});

// Breaks if the tool_call hook stops refusing a review after a passing sign-off (extensions/review-budget.ts,
// signoffPassed) or stops claiming pending sign-off calls (claimSignoffReview): both let one request run review after
// review, as floor-area did five times in the 2026-12-01 release benchmark.
test("after a passing sign-off review another review is refused; sign-off calls are capped at two", async (t) => {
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
  f.hooks.get("before_agent_start")!({ prompt: "Fix the app", systemPromptOptions: { sections: {} } }, ctx);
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
  assert.equal(refused?.block, true, "no review after a pass, although rounds remain");
  assert.match(refused.reason, /already passed[\s\S]*check only the changed files/);
  assert.equal(call("delegate", { agent: "build" }), undefined, "other work is not refused");
  // A new request starts afresh; two sign-off calls without a verdict spend the hold.
  f.hooks.get("agent_settled")!();
  f.hooks.get("before_agent_start")!({ prompt: "Fix it again", systemPromptOptions: { sections: {} } }, ctx);
  await writeFile(join(cwd, "app"), "after again");
  assert.equal(call("delegate", { agent: "review" }), undefined, "a fresh request may review");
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
  const previous = process.env.PI_DADDY_AUTO_REVIEW;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_DADDY_AUTO_REVIEW;
    else process.env.PI_DADDY_AUTO_REVIEW = previous;
  });
  process.env.PI_DADDY_AUTO_REVIEW = "0";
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
