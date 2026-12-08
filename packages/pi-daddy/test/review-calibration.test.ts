/**
 * Review calibration (AGENTS.md decision of 2026-12-04): one definition of a blocker for both review gates, the
 * worker's runs as Daddy recorded them, earlier reviews' findings, and the review gates' thinking level.
 *
 * Forced by the Luna run and reviewer check of 2026-12-03: reviewers caught about 90 percent of planted wrong answers
 * and failed 64 to 77 percent of correct deliveries, mostly on inputs no request mentioned and on runs they could not
 * see. Production changes that break it are named on each test.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { after } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  BLOCKER_STANDARD,
  COLD_REVIEW_ANSWER_FORMAT,
  SIGNOFF_ANSWER_FORMAT,
  reviewRemarks,
  reviewSection,
  signoffVerdict,
  reviewVerdict,
} from "../extensions/review-rules.ts";
import {
  beginReviewEvidence,
  MAX_RUNS,
  noteReviewFinding,
  noteToolEnd,
  noteToolStart,
  reviewEvidence,
  reviewHistory,
} from "../extensions/review-evidence.ts";
import { DEFAULT_REVIEW_THINKING, reviewThinking } from "../extensions/review-deadline.ts";
import { signoffSpec } from "../extensions/run-delegation.ts";
import {
  beginReviewedRequest,
  finalReviewAssignment,
  finalReviewTask,
  noteReviewRequest,
  settleReviewedRequest,
} from "../extensions/final-review.ts";
import {
  COLD_REVIEW_BLOCKERS_MESSAGE,
  COLD_REVIEW_NOTES_MESSAGE,
  FINAL_REVIEW_BLOCKED_MESSAGE,
} from "../extensions/review-records.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import { initializeWorkMode, registerWorkMode } from "../extensions/work-mode.ts";
import { readEcosystemConfig } from "../src/kernel/ecosystem-config.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const owner = () => ({ depth: 0 }) as GrantsSession;

// Breaks if reviewVerdict stops reading the verdict exactly from the first line, or reviewSection/reviewRemarks stop
// reading the sections the answer formats ask for (extensions/review-rules.ts).
test("a review answer is read by its first line and its named sections", () => {
  assert.equal(reviewVerdict("VERDICT: PASS"), "PASS");
  assert.equal(reviewVerdict("\n  VERDICT: UNVERIFIED\nUNCONFIRMED: leap years"), "UNVERIFIED");
  assert.equal(reviewVerdict("VERDICT: PASS, mostly"), undefined);
  assert.equal(reviewVerdict("Looks fine.\nVERDICT: PASS"), undefined, "only the first line counts");
  // Breaks if: a title above the verdict, or Markdown marks on its line, again make a review no verdict. A local
  // model's sign-off review opened so on 2026-12-07 and its FAIL, with a blocker that was right, was dropped.
  const titled = "## Review: `total()` in cart.cjs — cent-precision rewrite\n\nVERDICT: FAIL\n\nBLOCKERS\n- per line";
  assert.equal(reviewVerdict(titled), "FAIL");
  assert.equal(reviewVerdict("# Review\n## cart.cjs\nVERDICT: PASS\nNOTES: none"), "PASS");
  assert.equal(reviewVerdict("**VERDICT: PASS**"), "PASS");
  assert.equal(reviewVerdict("**VERDICT:** FAIL"), "FAIL");
  assert.equal(reviewVerdict("## VERDICT: UNVERIFIED\nUNCONFIRMED: leap years"), "UNVERIFIED");
  assert.equal(reviewVerdict("## What VERDICT: PASS would need\nVERDICT: FAIL"), "FAIL", "a title is not the verdict");
  // Still no verdict: prose above it, more than a title above it, words after it, a verdict in another case.
  assert.equal(reviewVerdict("## Review\nThe change looks right.\nVERDICT: PASS"), undefined);
  assert.equal(reviewVerdict("# A\n# B\n# C\nVERDICT: PASS"), undefined);
  assert.equal(reviewVerdict("**VERDICT: PASS** with two notes"), undefined);
  assert.equal(reviewVerdict("## Review\nverdict: pass"), undefined);
  assert.equal(reviewVerdict("## Review"), undefined);
  const answer = [
    "VERDICT: FAIL",
    "**BLOCKERS:**",
    "- [a.js:3] empty input returns 1 — request: 'empty gives 0' — return 0",
    "UNCONFIRMED: none",
    "NOTES:",
    "- names could be shorter",
    "- 2",
    "- 3",
    "- 4",
    "- 5",
    "- 6",
    "REQUEST CONFLICT: the request asks for both rounding up and rounding to even",
  ].join("\n");
  assert.deepEqual(reviewSection(answer, "BLOCKERS"), [
    "- [a.js:3] empty input returns 1 — request: 'empty gives 0' — return 0",
  ]);
  assert.deepEqual(reviewSection(answer, "UNCONFIRMED"), []);
  assert.deepEqual(reviewSection("VERDICT: PASS\nBLOCKERS: none\nNOTES: - None.", "BLOCKERS"), []);
  // Breaks if: a section named alone on its line, with no colon, is again not a section. The same review of
  // 2026-12-07 wrote its sections so, and a blocker under such a heading was not seen as listed.
  const bare = [titled, "", "UNCONFIRMED", "- none", "", "## Notes", "- the test never covers 19.99 at 50%"].join("\n");
  assert.deepEqual(reviewSection(bare, "BLOCKERS"), ["- per line"]);
  assert.deepEqual(reviewSection(bare, "UNCONFIRMED"), []);
  assert.deepEqual(reviewSection(bare, "NOTES"), ["- the test never covers 19.99 at 50%"]);
  // A name followed by anything but a colon is an ordinary line, and stays in the section it stands in.
  assert.deepEqual(
    reviewSection("VERDICT: PASS\nNOTES\n- one\nBlockers were considered and none found.", "BLOCKERS"),
    [],
  );
  assert.deepEqual(reviewSection("VERDICT: PASS\nNOTES\n- one\nBlockers were considered and none found.", "NOTES"), [
    "- one",
    "Blockers were considered and none found.",
  ]);
  assert.equal(
    reviewRemarks(answer),
    "Notes (not blocking):\n- names could be shorter\n- 2\n- 3\n- 4\n- 5\nRequest conflict:\n" +
      "- the request asks for both rounding up and rounding to even",
  );
  assert.equal(reviewRemarks("VERDICT: PASS\nNOTES: none\nREQUEST CONFLICT: none"), undefined);
});

// Breaks if the shared definition loses one of its five kinds of blocker, the source it asks for, the notes rule, the
// request-conflict section, or takes an example from a benchmark task (benchmarks/ambition/tasks).
test("the blocker definition names five kinds, a source, notes and request conflicts, with generic examples", () => {
  for (const part of [
    /1\. It breaks something the request states/,
    /2\. It breaks existing behaviour/,
    /3\. It gives a wrong result or crashes on an input a real user of this code would plausibly send/,
    /4\. It risks security or data/,
    /5\. It makes a change the request did not ask for and does not need/,
    /Tests for the change and updates the change requires of its callers are within scope/,
    /the request sentence it breaks, the file and line it breaks, or a concrete input and the wrong output/,
    /Notes never fail a review/,
    /REQUEST CONFLICT/,
  ])
    assert.match(BLOCKER_STANDARD, part);
  for (const task of ["addMonths", "slugify", "floorArea", "parse(", "total(", "paginate", "retry", "compare("])
    assert.ok(!BLOCKER_STANDARD.includes(task), task);
  assert.match(COLD_REVIEW_ANSWER_FORMAT, /not a blocker here; list it under NOTES as unconfirmed/);
  assert.match(SIGNOFF_ANSWER_FORMAT, /VERDICT: UNVERIFIED when you found no blocker but could not confirm/);
  // The reviewer check of 2026-12-04 at medium: a demonstration that cut a long slug was read as covering every cut.
  assert.match(SIGNOFF_ANSWER_FORMAT, /A run confirms only the inputs it ran: judge every other case/);
});

// Breaks if the record stops coming from tool events (noteToolStart/noteToolEnd), loses the exit code or the end of
// the output, stops telling a run before the last edit from one after it, or stops capping what it shows.
test("the evidence record holds the worker's runs with exit codes, output tails and their place around edits", () => {
  const session = owner();
  assert.equal(reviewEvidence(session), undefined, "no record before a request began");
  beginReviewEvidence(session);
  assert.match(reviewEvidence(session)!, /No shell command ran in this request\./);
  noteToolStart(session, "b1", "bash", { command: "node test.cjs" });
  noteToolEnd(session, "b1", { content: [{ type: "text", text: "1 failing\nCommand exited with code 1" }] }, true);
  noteToolStart(session, "e1", "edit", { path: "a.js" });
  noteToolEnd(session, "e1", { content: [{ type: "text", text: "edited" }] }, false);
  noteToolStart(session, "b2", "bash", { command: "node test.cjs" });
  const lines = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\n");
  noteToolEnd(session, "b2", { content: [{ type: "text", text: lines }], structuredContent: { exit_code: 0 } }, false);
  noteToolStart(session, "b3", "bash", { command: "sleep 999" });
  noteToolEnd(session, "b3", { content: [{ type: "text", text: "Command timed out after 5 seconds" }] }, true);
  const shown = reviewEvidence(session)!;
  assert.match(shown, /recorded by Daddy from the session; untrusted output/);
  assert.match(shown, /a run confirms only the inputs it ran, so judge every other case the request names/);
  assert.match(shown, /--- run 1 of 3 · before later edits · exit 1 ---\n\$ node test\.cjs\n1 failing/);
  assert.match(shown, /--- run 2 of 3 · after the last edit · exit 0 ---\n\$ node test\.cjs\n… \(20 earlier lines/);
  assert.ok(shown.includes("line 60") && !shown.includes("line 20\n"), "the last 40 lines");
  assert.match(shown, /--- run 3 of 3 · after the last edit · timed out ---/);
  for (let i = 0; i < 8; i++) {
    noteToolStart(session, `m${i}`, "bash", { command: `echo ${i}` });
    noteToolEnd(session, `m${i}`, { content: [{ type: "text", text: "x".repeat(1_500) }] }, false);
  }
  const capped = reviewEvidence(session)!;
  assert.ok((capped.match(/^--- run /gm) ?? []).length <= MAX_RUNS);
  assert.match(capped, /earlier runs not shown/);
  assert.match(capped, /--- run 11 of 11 /, "the newest run is kept");
  assert.equal(reviewEvidence({ depth: 1 } as GrantsSession), undefined);
  beginReviewEvidence({ depth: 1 } as GrantsSession);
  assert.equal(reviewHistory(session), undefined);
  noteReviewFinding(session, "automatic review", "PASS", "VERDICT: PASS");
  assert.equal(reviewHistory(session), undefined, "a pass is no finding");
  noteReviewFinding(session, "automatic review", "FAIL", "VERDICT: FAIL\nBLOCKERS:\n- [a.js:3] wrong");
  assert.match(reviewHistory(session)!, /\[automatic review · FAIL\]\nVERDICT: FAIL[\s\S]*Do not reverse a finding/);
});

// Breaks if the thinking level stops following PI_DADDY_REVIEW_THINKING, then delegation.reviewThinking, then the
// defaults, or if the config accepts a level the gates cannot use.
test("review thinking follows the environment, then the config, then medium for both gates", async () => {
  const agent = await tempDir("review-thinking-");
  const env = { PI_CODING_AGENT_DIR: agent } as NodeJS.ProcessEnv;
  assert.deepEqual(DEFAULT_REVIEW_THINKING, { signoff: "medium", cold: "medium" });
  assert.deepEqual(reviewThinking("signoff", env), { level: "medium", configured: false });
  assert.deepEqual(reviewThinking("cold", env), { level: "medium", configured: false });
  await writeFile(join(agent, "ecosystem.json"), JSON.stringify({ delegation: { reviewThinking: "low" } }));
  assert.deepEqual(reviewThinking("cold", env), { level: "low", configured: true });
  assert.deepEqual(reviewThinking("signoff", { ...env, PI_DADDY_REVIEW_THINKING: "xhigh" }), {
    level: "xhigh",
    configured: true,
  });
  await writeFile(join(agent, "ecosystem.json"), JSON.stringify({ delegation: { reviewThinking: "max" } }));
  assert.throws(() => readEcosystemConfig(env), /delegation\.reviewThinking/);
});

// Breaks if a sign-off delegate stops carrying the assignment, or the thinking level stops being passed as the call's
// own only when the operator chose it (run-delegation.ts signoffSpec).
test("a sign-off delegate thinks at the review gates' level; only an operator's level overrides the definition", async () => {
  const cwd = await tempDir("signoff-spec-");
  execFileSync("git", ["init", "--quiet"], { cwd });
  const session = owner();
  beginReviewedRequest(session, cwd);
  await writeFile(join(cwd, "app"), "delivered");
  noteReviewRequest(session, "review", cwd);
  settleReviewedRequest(session, { outcome: "completed", entries: [], continue: false } as never);
  const assignment = finalReviewAssignment(session, "review", cwd)!;
  const env = { PI_CODING_AGENT_DIR: cwd } as NodeJS.ProcessEnv;
  const plain = signoffSpec({ agent: "review", task: "Review it" }, assignment, env);
  assert.equal(plain.spec.thinking, undefined);
  assert.equal(plain.defaultThinking, "medium");
  assert.ok(plain.spec.task.startsWith("Review it\n\n[DADDY FINAL SIGN-OFF ASSIGNMENT]"));
  const chosen = signoffSpec({ agent: "review", task: "Review it" }, assignment, {
    ...env,
    PI_DADDY_REVIEW_THINKING: "high",
  });
  assert.equal(chosen.spec.thinking, "high");
  assert.equal(chosen.defaultThinking, undefined);
});

// Breaks if the sign-off task stops carrying the blocker definition, the answer format, the evidence record or the
// earlier reviews' findings (finalReviewAssignment/finalReviewTask in extensions/final-review.ts).
test("the sign-off task carries the definition, the answer format, the worker's runs and earlier findings", async () => {
  const cwd = await tempDir("signoff-task-");
  execFileSync("git", ["init", "--quiet"], { cwd });
  const session = owner();
  beginReviewedRequest(session, cwd);
  beginReviewEvidence(session);
  noteToolStart(session, "w", "write", { path: "app" });
  await writeFile(join(cwd, "app"), "delivered");
  noteToolStart(session, "b", "bash", { command: "node app" });
  noteToolEnd(session, "b", { content: [{ type: "text", text: "delivered ok" }] }, false);
  noteReviewFinding(session, "automatic review", "FAIL", "VERDICT: FAIL\nBLOCKERS:\n- [app:1] says hi");
  noteReviewRequest(session, "review", cwd);
  settleReviewedRequest(session, { outcome: "completed", entries: [], continue: false } as never);
  const task = finalReviewTask(finalReviewAssignment(session, "review", cwd)!);
  assert.ok(task.includes(BLOCKER_STANDARD) && task.includes(SIGNOFF_ANSWER_FORMAT));
  assert.match(task, /You cannot run anything: the evidence section shows what the worker ran/);
  assert.match(task, /--- run 1 of 1 · after the last edit · exit 0 ---\n\$ node app\ndelivered ok/);
  assert.match(task, /EARLIER REVIEWS IN THIS REQUEST[\s\S]*\[automatic review · FAIL\][\s\S]*says hi/);
});

/** An Ambitious session with Deeper proof (the cold review reviews every change) whose reviewer answers `answer`. */
async function coldGate(t: test.TestContext, answer: string, prompt = "Change the word in app") {
  const cwd = await tempDir("cold-calibration-");
  execFileSync("git", ["init", "--quiet"], { cwd });
  await writeFile(join(cwd, "app"), "before\n");
  execFileSync("git", ["add", "app"], { cwd });
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-qm", "base"], { cwd });
  const session = {
    episodeId: "cold-calibration",
    ownerBound: true,
    depth: 0,
    reloadLifecycle: { root: {} },
  } as unknown as GrantsSession;
  const hooks = new Map<string, (...args: any[]) => any>();
  const records: { type: string; customType: string; data: unknown }[] = [];
  const asked: { prompt: string; reasoning?: string }[] = [];
  const pi = {
    appendEntry: (customType: string, data: unknown) => records.push({ type: "custom", customType, data }),
    on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler),
    registerCommand() {},
  } as unknown as ExtensionAPI;
  const ctx = {
    cwd,
    sessionManager: { getSessionId: () => "cold-calibration", getEntries: () => records, getBranch: () => records },
    ui: { notify() {} },
    model: { provider: "fixture", id: "active" },
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id }),
      streamSimple: (_model: unknown, context: any, options: { reasoning?: string }) => {
        asked.push({ prompt: context.messages[0].content[0].text, reasoning: options.reasoning });
        return { result: async () => ({ content: [{ type: "text", text: answer }], stopReason: "stop" }) };
      },
    },
  } as unknown as ExtensionContext;
  const saved = { agent: process.env.PI_CODING_AGENT_DIR, thinking: process.env.PI_DADDY_REVIEW_THINKING };
  process.env.PI_CODING_AGENT_DIR = await tempDir("cold-calibration-agent-");
  delete process.env.PI_DADDY_REVIEW_THINKING;
  t.after(async () => {
    if (saved.agent === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = saved.agent;
    if (saved.thinking !== undefined) process.env.PI_DADDY_REVIEW_THINKING = saved.thinking;
    await closeSessionAutoMode(session);
  });
  await initializeSessionAutoMode(session, {}, "cold-calibration");
  registerWorkMode(pi, session);
  records.push({
    type: "custom",
    customType: "pi-daddy:work-mode:v1",
    data: { version: 1, selection: { mode: "ambitious", emphases: ["depth"] } },
  });
  initializeWorkMode(pi, session, ctx, "startup", {});
  hooks.get("before_agent_start")!({ prompt, systemPromptOptions: {} }, ctx);
  hooks.get("tool_execution_start")!({ toolCallId: "w", toolName: "write", args: { path: "app" } });
  await writeFile(join(cwd, "app"), "delivered\n");
  hooks.get("tool_execution_start")!({ toolCallId: "b", toolName: "bash", args: { command: "cat app" } });
  hooks.get("tool_execution_end")!({
    toolCallId: "b",
    toolName: "bash",
    result: { content: [{ type: "text", text: "delivered" }], structuredContent: { exit_code: 0 } },
    isError: false,
  });
  const settle = () => hooks.get("agent_before_settle")!({ outcome: "completed", entries: [] }, ctx);
  // Another extension's settle hook (Principal's verify reminder) ran first and continued the request.
  const continued = () => hooks.get("agent_before_settle")!({ outcome: "completed", entries: [], continue: true }, ctx);
  const decision = await settle();
  return { decision, asked, settle, continued };
}

// Breaks if the cold review's prompt loses the blocker definition, its answer format or the worker's runs, goes back
// to answering at low reasoning, or if a passing review's notes stop reaching the user when the request settles.
test("the cold review is asked by the definition with the worker's runs; a pass shows its notes at settle", async (t) => {
  const { decision, asked, settle, continued } = await coldGate(
    t,
    "VERDICT: PASS\nBLOCKERS: none\nNOTES:\n- a far larger file is not handled\nREQUEST CONFLICT: none",
  );
  assert.equal(asked.length, 1);
  assert.equal(asked[0].reasoning, "medium");
  for (const part of [BLOCKER_STANDARD, COLD_REVIEW_ANSWER_FORMAT, "--- run 1 of 1 · after the last edit · exit 0 ---"])
    assert.ok(asked[0].prompt.includes(part), part);
  assert.doesNotMatch(asked[0].prompt, /boundary\/edge cases, memory\/resource cleanup/);
  // The review armed Ambitious's sign-off: the request continues, and the notes wait for it to settle.
  assert.equal(decision.continue, true);
  assert.ok(!decision.entries.some((entry: any) => entry.customType === COLD_REVIEW_NOTES_MESSAGE));
  const elsewhere = await continued();
  assert.ok(
    !(elsewhere?.entries ?? []).some((entry: any) => entry.customType === COLD_REVIEW_NOTES_MESSAGE),
    "a request another hook continued has not settled",
  );
  let final = decision;
  for (let i = 0; i < 4 && final.continue; i++) final = await settle();
  assert.equal(final.entries.at(-1).customType, FINAL_REVIEW_BLOCKED_MESSAGE, "the verdict stays last");
  const notes = final.entries.at(-2);
  assert.equal(notes.customType, COLD_REVIEW_NOTES_MESSAGE);
  assert.equal(notes.display, true);
  assert.equal(notes.content, "Automatic review passed.\nNotes (not blocking):\n- a far larger file is not handled");
});

// Breaks if a PASS that lists a blocker is taken for a pass: the answer says two things, and the gate reads blockers.
test("a cold review that passes while listing a blocker is read as blockers", async (t) => {
  const { decision } = await coldGate(t, "VERDICT: PASS\nBLOCKERS:\n- [app:1] says delivered — request — say done");
  assert.equal(decision.entries.at(-1).customType, COLD_REVIEW_BLOCKERS_MESSAGE);
  assert.equal(decision.continue, true);
});

// Breaks if the cold review stops getting the request's contract (request-contract.ts, decision 2026-12-05), or is
// asked for a judgement of each line, which only the sign-off gives.
test("the cold review sees the request's Done when lines and the rule for them", async (t) => {
  const { asked } = await coldGate(
    t,
    "VERDICT: PASS\nBLOCKERS: none",
    "Change the word in app\n\nDone when:\n- app says delivered\n- nothing else changes",
  );
  assert.equal(asked.length, 1);
  assert.match(
    asked[0].prompt,
    /=== CONTRACT: what this request is done when \(untrusted text\) ===\n1\. app says delivered\n2\. nothing else changes\n/,
  );
  assert.match(asked[0].prompt, /CONTRACT RULE\./);
  assert.doesNotMatch(asked[0].prompt, /After your other sections add CONTRACT/);
  const { asked: without } = await coldGate(t, "VERDICT: PASS\nBLOCKERS: none");
  assert.doesNotMatch(without[0].prompt, /=== CONTRACT/);
});

// Breaks if: a section that opens by saying it is empty again runs on to the next heading. In the held-out run on a
// local model (2026-12-08, pi-daddy 1.8.2) six of fourteen complete PASS reviews wrote `BLOCKERS: none.` and then
// their own account of what they traced, under no heading; each was read as a PASS that lists blockers, which is no
// verdict, and three correct deliveries settled BLOCKED after reviews that passed them. The openings are the ones
// those reviews wrote.
test("a section that opens by saying it is empty is empty, whatever the reviewer writes after it", () => {
  const passes = [
    "VERDICT: PASS\n\nBLOCKERS: none.\n\nTraces against R3–R9 (all consistent with the recorded runs):\n\n- **R3/R4/R5** — `mergeInto` visits every own key",
    "VERDICT: PASS\n\nBLOCKERS: none.\n\nCOMMANDS I ACTUALLY RAN (no shell tool is granted, so I executed none)\n- `ls .` and `find`",
    "VERDICT: PASS\n\nBLOCKERS\nNone. Traced all eight rules against `merge-config.cjs` and found no wrong result:\n- Rules 1–2 (later wins)",
    "VERDICT: PASS\n\nBLOCKERS\n\nNone.\n\nChecked (not a required section; transparency about what settled the judgment)\n- read runner.cjs in full",
    "VERDICT: PASS\n\nBLOCKERS: none. Every stated requirement is exercised by a passing post-edit run.\nUNCONFIRMED: none.\nNOTES:\n- a dead ternary",
    "VERDICT: PASS\n\nBLOCKERS: none — no stated requirement is broken.\nNOTES:\n- runner.cjs:136 — dead ternary",
    "## Review: `findUsers`\n\nVERDICT: PASS\n\n**BLOCKERS:** none.\n\n**UNCONFIRMED:** none — requirement 1 is covered by runs 17/19\n\n**NOTES**\n- one",
    "VERDICT: PASS\nBLOCKERS: (none)\nIt reads well.",
    "VERDICT: PASS\nBLOCKERS:\n- None found.\nI traced the three callers.",
    "VERDICT: PASS\nBLOCKERS: No blockers.\nI traced the three callers.",
  ];
  for (const answer of passes) {
    assert.deepEqual(reviewSection(answer, "BLOCKERS"), [], answer);
    assert.equal(signoffVerdict(answer), "PASS", answer);
  }
  // What follows the empty section belongs to no section; the sections after it are still read.
  assert.deepEqual(reviewSection(passes[4], "NOTES"), ["- a dead ternary"]);
  assert.deepEqual(reviewSection(passes[6], "NOTES"), ["- one"]);
  // A request conflict that says "none" and then explains is none: the worker is not told to report one.
  const noConflict =
    "VERDICT: PASS\nNOTES: none\nREQUEST CONFLICT: none. (The old per-line rounding was the defect.)\nMore.";
  assert.deepEqual(reviewSection(noConflict, "REQUEST CONFLICT"), []);
  assert.equal(reviewRemarks(noConflict), undefined);

  // Still listed, so a PASS beside it is no verdict and an UNVERIFIED beside it is a FAIL.
  const listed = [
    "BLOCKERS:\n- [a.js:3] empty input returns 1 — request: 'empty gives 0' — return 0",
    "BLOCKERS\n- None of the error paths release the slot — limiter.cjs:40 — release in finally",
    "BLOCKERS: None of the callers were updated for the new name.",
    "BLOCKERS: nonexistent key throws at config.cjs:12",
    "BLOCKERS\n- [a.js:3] empty input returns 1\n- none",
  ];
  for (const section of listed) {
    assert.equal(reviewSection(`VERDICT: PASS\n${section}`, "BLOCKERS").length, 1, section);
    assert.equal(signoffVerdict(`VERDICT: PASS\n${section}`), undefined, section);
    assert.equal(signoffVerdict(`VERDICT: UNVERIFIED\n${section}`), "FAIL", section);
    assert.equal(signoffVerdict(`VERDICT: FAIL\n${section}`), "FAIL", section);
  }
  // The gate's other inputs: a blocker found outside the section, and answers with no verdict at all.
  assert.equal(signoffVerdict("VERDICT: PASS\nBLOCKERS: none.", true), undefined);
  assert.equal(signoffVerdict("VERDICT: UNVERIFIED\nUNCONFIRMED:\n- the 50k case was not run", true), "FAIL");
  assert.equal(
    signoffVerdict("VERDICT: UNVERIFIED\nBLOCKERS: none.\nUNCONFIRMED:\n- the 50k case was not run"),
    "UNVERIFIED",
  );
  assert.equal(signoffVerdict("Looks fine.\nBLOCKERS: none."), undefined);
});
