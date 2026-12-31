/**
 * Automatic reviews see only what changed since the request began (AGENTS.md decision of 2026-11-30, "Automatic
 * reviews start from the working copy the request found"). Reproduces the ambition benchmark's keep-wip task: a
 * colleague's uncommitted `farewell` was presented to the automatic cold review (removed in 2.0.0) as the agent's
 * change, the review asked for it to be removed, and the model removed it. The verify review starts from the same
 * snapshot.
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
  const snapshot = (await captureRequestSnapshot(cwd))!;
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

// Breaks if preexistingWorkNotice stops reporting removed lines (removedPreexistingWork in request-snapshot.ts) or
// if finalReviewTask stops appending it to the sign-off assignment (extensions/final-review.ts).
test("removing the user's uncommitted work is reported to the sign-off reviewer as a blocker", async () => {
  const { cwd } = await keepWip();
  const snapshot = (await captureRequestSnapshot(cwd))!;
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
  assert.equal(preexistingWorkNotice(await captureRequestSnapshot(cwd)), "", "a clean start has no notice");
});

// Breaks if beginReviewedRequest pins HEAD's tree instead of the request snapshot (base in extensions/final-review.ts):
// the sign-off then requires reading NOTES.md, which the agent never touched, and an untouched dirty checkout holds.
test("final sign-off covers only the delivery since the request began, and an untouched dirty checkout settles", async () => {
  const { cwd } = await keepWip();
  const session = { depth: 0 } as GrantsSession;
  beginReviewedRequest(session, cwd, await beginRequestSnapshot(session, cwd));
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
