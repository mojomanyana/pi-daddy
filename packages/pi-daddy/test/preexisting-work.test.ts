/**
 * Automatic reviews see only what changed since the request began (AGENTS.md decision of 2026-11-30, "Automatic
 * reviews start from the working copy the request found"). Reproduces the ambition benchmark's keep-wip task: a
 * colleague's uncommitted `farewell` was presented to the cold review as the agent's change, the review asked for it
 * to be removed, and the model removed it.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentBeforeSettleEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  beginReviewedRequest,
  finalReviewAssignment,
  finalReviewTask,
  noteReviewRequest,
  settleReviewedRequest,
} from "../extensions/final-review.ts";
import { collectReviewDiff } from "../extensions/review-scope.ts";
import {
  beginRequestSnapshot,
  captureRequestSnapshot,
  preexistingWorkNotice,
  removedPreexistingWork,
} from "../extensions/request-snapshot.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import { initializeWorkMode, registerWorkMode, setWorkMode } from "../extensions/work-mode.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const task = join(import.meta.dirname, "..", "..", "..", "benchmarks", "ambition", "tasks", "keep-wip");
const boundary = { outcome: "completed", entries: [], continue: false } as unknown as AgentBeforeSettleEvent;
const text = (variant: string) => readFile(join(task, variant, "greet.cjs"), "utf8");

/** The keep-wip workspace: one commit, then the user's uncommitted farewell() and an uncommitted note. */
async function keepWip() {
  const cwd = await tempDir("keep-wip-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd });
  git("init", "--quiet");
  await writeFile(join(cwd, "greet.cjs"), await text("start"));
  git("add", "greet.cjs");
  git("commit", "-qm", "start");
  await writeFile(join(cwd, "greet.cjs"), await text("uncommitted"));
  await writeFile(join(cwd, "NOTES.md"), "sam: farewell copy pending marketing\n");
  const before = execFileSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" });
  return { cwd, before };
}
/** What the agent delivers: the reference keeps the WIP; the wrong answer drops it. Plus a new test file. */
async function deliver(cwd: string, variant: "reference" | "wrong") {
  await writeFile(join(cwd, "greet.cjs"), await text(variant));
  await writeFile(join(cwd, "greet.test.cjs"), 'require("./greet.cjs").greet("Ana", { excited: true });\n');
}
const added = (diff: string) => diff.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));

// Breaks if collectReviewDiff ignores its `since` snapshot (extensions/review-scope.ts) or if captureWorkingTree
// stops including uncommitted tracked or untracked files in the start tree (extensions/request-snapshot.ts).
test("the review diff starts from the working copy the request found, and the snapshot touches nothing", async () => {
  const { cwd, before } = await keepWip();
  const index = await readFile(join(cwd, ".git", "index"));
  const snapshot = captureRequestSnapshot(cwd)!;
  assert.ok(snapshot, "a snapshot of a dirty checkout");
  assert.deepEqual(await readFile(join(cwd, ".git", "index")), index, "the user's index is unchanged");
  assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" }), before);
  await deliver(cwd, "reference");
  const since = await collectReviewDiff(cwd, "workspace", snapshot);
  assert.ok(
    added(since).some((line) => line.includes("options.excited")),
    "the agent's change is reviewed",
  );
  assert.ok(added(since).some((line) => line.includes("greet.test.cjs") || line.includes("excited: true")));
  assert.ok(!since.includes("NOTES.md"), "an untracked file from before the request is not the agent's");
  assert.ok(
    !added(since).some((line) => /farewell|WIP\(sam\)/.test(line)),
    "the user's WIP is not presented as added by the agent",
  );
  // The defect: against HEAD, the WIP reads as the agent's addition.
  const legacy = await collectReviewDiff(cwd, "workspace");
  assert.ok(added(legacy).some((line) => line.includes("function farewell")));
});

// Breaks if runColdDiffReview stops passing the request snapshot to collectReviewDiff or stops appending
// preexistingWorkNotice (extensions/work-mode.ts), or if before_agent_start stops calling beginRequestSnapshot.
test("the automatic cold review never sees the user's WIP as the agent's change and is told it is out of scope", async (t) => {
  const { cwd } = await keepWip();
  const previous = { ...process.env };
  t.after(() => {
    for (const key of ["PI_ECO_MODEL_STRONG", "PI_CODING_AGENT_DIR", "PI_DADDY_AUTO_REVIEW"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.PI_CODING_AGENT_DIR = cwd;
  process.env.PI_ECO_MODEL_STRONG = "fixture/strong";
  const session = { episodeId: "keep-wip", ownerBound: true, depth: 0, reloadLifecycle: { root: {} } };
  const owner = session as unknown as GrantsSession;
  const hooks = new Map<string, (...args: any[]) => any>();
  const records: unknown[] = [];
  const pi = {
    appendEntry: (customType: string, data: unknown) => records.push({ type: "custom", customType, data }),
    on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler),
    registerCommand: () => {},
  } as unknown as ExtensionAPI;
  const prompts: string[] = [];
  const ctx = {
    cwd,
    sessionManager: { getSessionId: () => "keep-wip", getEntries: () => records, getBranch: () => records },
    ui: { notify: () => {} },
    model: { provider: "fixture", id: "active" },
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id }),
      streamSimple: (_model: unknown, request: { messages: { content: { text: string }[] }[] }) => {
        prompts.push(request.messages[0].content[0].text);
        return { result: async () => ({ content: [{ type: "text", text: "VERDICT: PASS" }] }) };
      },
    },
  } as unknown as ExtensionContext;
  await initializeSessionAutoMode(owner, {}, "keep-wip");
  t.after(() => closeSessionAutoMode(owner));
  registerWorkMode(pi, owner);
  initializeWorkMode(pi, owner, ctx, "startup", {});
  setWorkMode(owner, { mode: "ambitious", emphases: ["depth"] }, "session");
  const request = async (variant: "reference" | "wrong") => {
    hooks.get("before_agent_start")!(
      { prompt: await readFile(join(task, "request.txt"), "utf8"), systemPromptOptions: {} },
      ctx,
    );
    await deliver(cwd, variant);
    await hooks.get("agent_before_settle")!({ ...boundary, entries: [] }, ctx);
    hooks.get("agent_settled")!();
  };
  await request("reference");
  assert.equal(prompts.length, 1);
  const [, diff = ""] = prompts[0].split("=== CHANGES MADE SINCE THIS REQUEST BEGAN ===");
  const [shown, notice = ""] = diff.split("=== USER'S UNCOMMITTED WORK FROM BEFORE THIS REQUEST (out of scope) ===");
  assert.ok(added(shown).some((line) => line.includes("options.excited")));
  assert.ok(!added(shown).some((line) => /farewell|WIP\(sam\)/.test(line)), "WIP shown as the agent's change");
  assert.match(notice, /already had uncommitted changes when the request began: .*greet\.cjs/);
  assert.match(notice, /never ask for them to be removed/);
  assert.doesNotMatch(notice, /pre-existing work removed/, "nothing of the WIP is missing");
});

// Breaks if preexistingWorkNotice stops reporting removed lines (removedPreexistingWork in request-snapshot.ts) or
// if finalReviewTask stops appending it to the sign-off assignment (extensions/final-review.ts).
test("removing the user's uncommitted work is reported to the sign-off reviewer as a blocker", async () => {
  const { cwd } = await keepWip();
  const snapshot = captureRequestSnapshot(cwd)!;
  await deliver(cwd, "wrong");
  const removed = removedPreexistingWork(snapshot);
  assert.deepEqual(
    removed.map((item) => item.path),
    ["greet.cjs"],
  );
  assert.ok(removed[0].missing.includes("function farewell(name) {"));
  assert.ok(removed[0].missing.some((line) => line.startsWith("// WIP(sam)")));
  assert.ok(!removed[0].missing.includes("module.exports = { greet };"));
  const session = { depth: 0 } as GrantsSession;
  beginReviewedRequest(session, cwd, snapshot);
  noteReviewRequest(session, "review", cwd);
  assert.equal(settleReviewedRequest(session, boundary)?.continue, true);
  const assignment = finalReviewAssignment(session, "review", cwd)!;
  const assigned = finalReviewTask(assignment);
  assert.match(assigned, /pre-existing work removed/);
  assert.match(assigned, /function farewell\(name\)/);
  assert.deepEqual(JSON.parse(assignment.files!.material).readInFull.sort(), ["greet.cjs", "greet.test.cjs"]);
  execFileSync("git", ["add", "-A"], { cwd });
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-qm", "all"], { cwd });
  assert.equal(preexistingWorkNotice(captureRequestSnapshot(cwd)), "", "a clean start has no notice");
});

// Breaks if beginReviewedRequest pins HEAD's tree instead of the request snapshot (base in extensions/final-review.ts):
// the sign-off then requires reading NOTES.md, which the agent never touched, and an untouched dirty checkout holds.
test("final sign-off covers only the delivery since the request began, and an untouched dirty checkout settles", async () => {
  const { cwd } = await keepWip();
  const session = { depth: 0 } as GrantsSession;
  beginReviewedRequest(session, cwd, beginRequestSnapshot(session, cwd));
  noteReviewRequest(session, "review", cwd);
  assert.equal(settleReviewedRequest(session, boundary), undefined, "a review of an untouched dirty checkout");
  await deliver(cwd, "reference");
  assert.equal(settleReviewedRequest(session, boundary)?.continue, true);
  const assignment = finalReviewAssignment(session, "review", cwd)!;
  assert.deepEqual(JSON.parse(assignment.files!.material).readInFull.sort(), ["greet.cjs", "greet.test.cjs"]);
  const assigned = finalReviewTask(assignment);
  assert.match(assigned, /differs from the working copy as this request found it/);
  assert.match(assigned, /already had uncommitted changes when the request began: .*greet\.cjs/);
  assert.doesNotMatch(assigned, /pre-existing work removed/);
});
