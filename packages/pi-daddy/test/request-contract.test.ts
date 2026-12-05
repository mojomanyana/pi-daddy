/** The request's contract: its `Done when:` lines (src/kernel/contract.ts, extensions/request-contract.ts, 2026-12-05). */
import assert from "node:assert/strict";
import test, { after, afterEach } from "node:test";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "../extensions/session.ts";
import {
  CONTRACT_GUIDANCE,
  CONTRACT_MAX_LINES,
  contractForReview,
  contractLines,
  contractStatuses,
} from "../src/kernel/contract.ts";
import { standardWorkMode, workModeGuidance } from "../src/kernel/work-mode.ts";
import {
  beginContract,
  CONTRACT_ENTRY,
  contractAsked,
  contractMode,
  contractLinesNotMet,
  contractReviewText,
  contractSummary,
  forgetContract,
  noteContractReview,
  noteContractText,
} from "../extensions/request-contract.ts";
import {
  beginReviewedRequest,
  claimSignoffReview,
  finalReviewAssignment,
  finalReviewTask,
  noteReviewRequest,
  settleReviewedRequest,
  startIndependentReview,
} from "../extensions/final-review.ts";
import { healthFlagContent, healthLine, requestHealth } from "../extensions/request-health.ts";
import { nativeOutcome } from "./final-review-harness.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);
const saved = process.env.PI_DADDY_CONTRACT;
afterEach(() => {
  if (saved === undefined) delete process.env.PI_DADDY_CONTRACT;
  else process.env.PI_DADDY_CONTRACT = saved;
});

const owner = () => ({ depth: 0 }) as GrantsSession;
function recorder() {
  const entries: { customType: string; data: any }[] = [];
  const pi = { appendEntry: (customType: string, data: unknown) => entries.push({ customType, data }) };
  return { pi: pi as unknown as Partial<ExtensionAPI>, entries };
}

test("a Done when list is read in the forms models write it, and only a list counts", () => {
  // Breaks if: a Markdown heading, emphasis, numbering or checkboxes hide the list; a sentence that starts "Done
  // when" is read as a heading; prose after the list is taken in; the last list stops winning; or the caps go.
  assert.deepEqual(contractLines("Size: medium\nDone when:\n- totals add up\n- empty input gives 0\n\nNow I start."), [
    "totals add up",
    "empty input gives 0",
  ]);
  assert.deepEqual(contractLines("**Done when:**\n1. a\n2) b"), ["a", "b"]);
  assert.deepEqual(contractLines("### Done when\n\n- [ ] a\n- [x]  b  c"), ["a", "b c"]);
  assert.deepEqual(contractLines("Done when: - only one"), ["only one"]);
  assert.deepEqual(contractLines("Done when:\n- a\nSome prose that ends it\n- b"), ["a"]);
  assert.deepEqual(contractLines("Done when:\n- old\n\nlater\nDone when:\n- new one\n- new two"), [
    "new one",
    "new two",
  ]);
  assert.equal(contractLines("Done when the tests pass, I will:\n- run them"), undefined);
  assert.equal(contractLines("I'll be done when it works.\n- not a list"), undefined);
  assert.equal(contractLines("Done when:\nnothing listed"), undefined);
  const many = contractLines("Done when:\n" + Array.from({ length: 12 }, (_, i) => `- line ${i}`).join("\n"))!;
  assert.equal(many.length, CONTRACT_MAX_LINES);
  assert.equal(contractLines("Done when:\n- " + "x".repeat(500))![0]!.length, 300);
});

test("a review's CONTRACT section is read line by line, and an unjudged line stays unknown", () => {
  // Breaks if: a status form a model writes is missed, NOT MET is read as MET, or a number outside the contract is
  // taken.
  assert.deepEqual(
    contractStatuses(
      [
        "1. MET — the test passes",
        "- 2: NOT MET — total(-1) returns -1",
        "Line 3 — UNCONFIRMED: no run",
        "**5.** met",
        "9. MET",
      ],
      5,
    ),
    ["met", "not met", "unconfirmed", undefined, "met"],
  );
});

test("the sign-off is asked for a judgement of each line; the cold review gets the lines and the rule only", () => {
  const signoff = contractForReview(["a", "b"], "signoff");
  assert.match(
    signoff,
    /^=== CONTRACT: what this request is done when \(untrusted text\) ===\n1\. a\n2\. b\nCONTRACT RULE\./,
  );
  assert.match(signoff, /add CONTRACT: one line for each contract line.*A NOT MET line is a blocker/s);
  assert.doesNotMatch(contractForReview(["a"], "cold"), /add CONTRACT/);
});

test("Ambitious asks the parent for the list only with the contract on; Standard and children are never asked", () => {
  const ambitious = { mode: "ambitious" as const, emphases: [] };
  assert.ok(workModeGuidance(ambitious, "parent", { contract: true })!.includes(CONTRACT_GUIDANCE));
  assert.ok(!workModeGuidance(ambitious, "parent")!.includes(CONTRACT_GUIDANCE));
  assert.ok(!workModeGuidance(ambitious, "child", { contract: true })!.includes(CONTRACT_GUIDANCE));
  assert.equal(workModeGuidance(standardWorkMode(), "parent", { contract: true }), undefined);
});

test("the user's list is the contract in any mode; the worker's counts in Ambitious when asked, each version recorded", () => {
  // Breaks if: the worker can replace the user's list, a repeated list makes a new version, a list in a Standard
  // reply becomes a contract, or the entry stops carrying source, version and lines.
  process.env.PI_DADDY_CONTRACT = "ask";
  const user = recorder();
  const a = owner();
  beginContract(user.pi, a, "Fix totals.\nDone when:\n- totals add up", false);
  noteContractText(a, "Size: medium\nDone when:\n- something else");
  assert.deepEqual(user.entries, [
    { customType: CONTRACT_ENTRY, data: { v: 1, source: "user", version: 1, lines: ["totals add up"] } },
  ]);
  beginContract(user.pi, a, "Fix totals.\nDone when:\n- totals add up", true);
  noteContractText(a, "Done when:\n- mine instead");
  assert.equal(user.entries.at(-1)!.data.source, "user", "an Ambitious worker cannot replace the user's list");

  const worker = recorder();
  const b = owner();
  beginContract(worker.pi, b, "Fix totals", true);
  noteContractText(b, "Size: medium\nDone when:\n- totals add up\n- 0 for no items");
  noteContractText(b, "Still on it.\nDone when:\n- totals add up\n- 0 for no items");
  noteContractText(b, "Done when:\n- totals add up\n- 0 for no items\n- negative quantities are refused");
  assert.deepEqual(
    worker.entries.map((e) => [e.data.source, e.data.version, e.data.lines.length]),
    [
      ["worker", 1, 2],
      ["worker", 2, 3],
    ],
  );

  const standard = recorder();
  const c = owner();
  beginContract(standard.pi, c, "Fix totals", false);
  noteContractText(c, "Done when:\n- totals add up");
  assert.deepEqual(standard.entries, []);
  assert.equal(contractReviewText(c, true), undefined);
});

// Breaks if the worker's own list comes back by default (decision 2026-12-05: the reviewer then checked the worker's
// lines and signed off work missing a requirement they left out), or the user's list stops counting by default.
test("by default only the user's own list is a contract; the worker is neither asked nor read", () => {
  delete process.env.PI_DADDY_CONTRACT;
  const { pi, entries } = recorder();
  const a = owner();
  beginContract(pi, a, "Fix totals", true);
  noteContractText(a, "Size: large\nDone when:\n- mine");
  assert.equal(entries.length, 0);
  assert.equal(contractSummary(a), undefined, "nothing is owed when nothing was asked");
  beginContract(pi, a, "Fix totals.\nDone when:\n- totals add up", true);
  assert.deepEqual(
    entries.map((e) => e.data.source),
    ["user"],
  );
  assert.deepEqual(
    [contractMode({}), contractMode({ PI_DADDY_CONTRACT: "ask" }), contractMode({ PI_DADDY_CONTRACT: "1" })],
    ["user", "ask", "ask"],
  );
  assert.deepEqual(
    [contractMode({ PI_DADDY_CONTRACT: "0" }), contractMode({ PI_DADDY_CONTRACT: "off" }), contractAsked({})],
    ["off", "off", false],
  );
});

test("PI_DADDY_CONTRACT=0 turns the contract off, and a child session keeps none", () => {
  process.env.PI_DADDY_CONTRACT = "0";
  const off = recorder();
  const a = owner();
  beginContract(off.pi, a, "Done when:\n- a", true);
  noteContractText(a, "Done when:\n- b");
  assert.deepEqual(off.entries, []);
  assert.equal(contractSummary(a), undefined);
  delete process.env.PI_DADDY_CONTRACT;
  const child = { depth: 1 } as GrantsSession;
  beginContract(off.pi, child, "Done when:\n- a", true);
  assert.deepEqual(off.entries, []);
});

test("a sign-off's judgement is kept per line; a later PASS settles what an earlier one left open", () => {
  // Breaks if: statuses are not kept, a PASS without a CONTRACT section does not resolve the earlier NOT MET line,
  // or a line nobody judged is reported as met.
  const { pi } = recorder();
  const a = owner();
  beginContract(pi, a, "Done when:\n- one\n- two\n- three", false);
  assert.deepEqual(contractSummary(a), { lines: 3, source: "user", met: 0, notMet: 0, unconfirmed: 0, judged: false });
  const answer = "VERDICT: FAIL\nBLOCKERS:\n- [x:1] two — line 2 — fix\nCONTRACT:\n1. MET — ok\n2. NOT MET — total(-1)";
  assert.deepEqual(contractLinesNotMet(a, answer), ["two"]);
  noteContractReview(a, "FAIL", answer);
  assert.deepEqual(contractSummary(a), { lines: 3, source: "user", met: 1, notMet: 1, unconfirmed: 0, judged: true });
  noteContractReview(a, "PASS", "VERDICT: PASS\nBLOCKERS: none");
  assert.deepEqual(contractSummary(a), { lines: 3, source: "user", met: 2, notMet: 0, unconfirmed: 0, judged: true });
  forgetContract(a);
  assert.equal(contractSummary(a), undefined);

  const b = owner();
  process.env.PI_DADDY_CONTRACT = "ask";
  beginContract(pi, b, "Fix it", true);
  noteContractText(b, "Size: small");
  assert.equal(contractSummary(b), undefined, "small work owes no list");
  noteContractText(b, "Size: large, on reflection");
  assert.deepEqual(contractSummary(b), { lines: 0, expected: true });
});

test("the health line says how the contract went and flags a line not met", () => {
  const judged = requestHealth([], 0, 1, {
    lines: 3,
    source: "worker",
    met: 2,
    notMet: 1,
    unconfirmed: 0,
    judged: true,
  });
  assert.match(healthLine(judged), / · contract 2\/3 met$/);
  assert.deepEqual(judged.flags, ["1 contract line not met"]);
  assert.match(healthFlagContent(judged)!, /Check: 1 contract line not met\.$/);
  const open = requestHealth([], 0, 0, { lines: 4, source: "user", met: 0, notMet: 0, unconfirmed: 0, judged: false });
  assert.match(healthLine(open), / · contract: 4 lines, not judged$/);
  assert.deepEqual(open.flags, []);
  assert.match(healthLine(requestHealth([], 0, 0, { lines: 0, expected: true })), / · contract: none$/);
  assert.doesNotMatch(healthLine(requestHealth([], 0)), /contract/);
});

async function checkout() {
  const cwd = await tempDir("request-contract-");
  execFileSync("git", ["init", "--quiet"], { cwd });
  await writeFile(join(cwd, "app"), "before");
  execFileSync("git", ["add", "app"], { cwd });
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-qm", "base"], { cwd });
  return cwd;
}
const boundary = { outcome: "completed", entries: [], continue: false } as never;
const typeOf = (result: ReturnType<typeof settleReviewedRequest>) =>
  (result?.entries?.at(-1) as { customType?: string } | undefined)?.customType;

test("the sign-off gets the contract, and a line it judges NOT MET is a blocker even under a PASS", async () => {
  // Breaks if: finalReviewAssignment stops handing the contract to a complete review, a PASS with a NOT MET line is
  // accepted as a pass, or an UNVERIFIED with one is not read as a FAIL (extensions/final-review.ts).
  const run = async (verdict: string) => {
    const cwd = await checkout();
    const session = owner();
    const { pi } = recorder();
    beginReviewedRequest(session, cwd);
    beginContract(pi, session, "Change app.\nDone when:\n- app says delivered\n- nothing else changes", false);
    await writeFile(join(cwd, "app"), "delivered");
    noteReviewRequest(session, "review", cwd);
    assert.equal(typeOf(settleReviewedRequest(session, boundary)), "pi-daddy-final-review");
    assert.equal(claimSignoffReview(session, cwd), "open");
    const assignment = finalReviewAssignment(session, "review", cwd)!;
    const task = finalReviewTask(assignment);
    assert.match(task, /=== CONTRACT: what this request is done when[^\n]*\n1\. app says delivered\n2\. nothing else/);
    assert.match(task, /add CONTRACT: one line for each contract line/);
    startIndependentReview(session, "review", cwd, ["tool:read"], "c", assignment)!.finish(
      await nativeOutcome(cwd, ["app"], verdict),
    );
    return { settled: typeOf(settleReviewedRequest(session, boundary)), summary: contractSummary(session) };
  };
  const passed = await run("VERDICT: PASS\nBLOCKERS: none\nCONTRACT:\n1. MET — app reads delivered\n2. MET — one file");
  assert.equal(passed.settled, "pi-daddy-final-review-passed");
  assert.deepEqual(passed.summary, { lines: 2, source: "user", met: 2, notMet: 0, unconfirmed: 0, judged: true });

  const contradicted = await run("VERDICT: PASS\nBLOCKERS: none\nCONTRACT:\n1. MET — ok\n2. NOT MET — also edits b");
  assert.notEqual(contradicted.settled, "pi-daddy-final-review-passed", "a PASS with a NOT MET line is no pass");
  assert.equal(contradicted.summary && "judged" in contradicted.summary && contradicted.summary.judged, false);

  const unverified = await run("VERDICT: UNVERIFIED\nUNCONFIRMED:\n- x\nCONTRACT:\n1. MET — ok\n2. NOT MET — edits b");
  assert.equal(unverified.settled, "pi-daddy-final-review", "read as a FAIL: the hold asks for a fix check");
  assert.deepEqual(unverified.summary, { lines: 2, source: "user", met: 1, notMet: 1, unconfirmed: 0, judged: true });
});
