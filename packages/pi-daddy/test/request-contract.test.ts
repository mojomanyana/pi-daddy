/** The request's contract: the user's `Done when:` lines (src/kernel/contract.ts, extensions/request-contract.ts). */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "../extensions/session.ts";
import { contractForReview, contractLines, contractStatuses } from "../src/kernel/contract.ts";
import {
  beginContract,
  CONTRACT_ENTRY,
  contractLinesNotMet,
  contractReviewText,
  contractSummary,
  forgetContract,
  noteContractReview,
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

const owner = () => ({ depth: 0 }) as GrantsSession;
function recorder() {
  const entries: { customType: string; data: any }[] = [];
  const pi = { appendEntry: (customType: string, data: unknown) => entries.push({ customType, data }) };
  return { pi: pi as unknown as Partial<ExtensionAPI>, entries };
}

test("a Done when list is read in the forms models write it, and only a list counts", () => {
  // Breaks if: a Markdown heading, emphasis, numbering or checkboxes hide the list; a sentence that starts "Done
  // when" is read as a heading; prose after the list is taken in; or the last list stops winning.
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
});

test("every line of a long list counts, however long it is, and a review can judge each of them", () => {
  // Breaks if: a line after the eighth or a character after the 300th is dropped, as until 2026-12-29. The reviewer
  // then never heard of it, and nobody was told.
  const lines = Array.from({ length: 120 }, (_, i) => `requirement ${i + 1}: ${"must hold ".repeat(400)}end ${i + 1}`);
  const read = contractLines("Done when:\n" + lines.map((line, i) => `${i + 1}. ${line}`).join("\n"))!;
  assert.deepEqual(read, lines);
  assert.ok(lines.every((line) => contractForReview(read).includes(line)));
  const judged = contractStatuses(
    lines.map((_, i) => `${i + 1}. ${i === 118 ? "NOT MET" : "MET"} — seen`),
    lines.length,
  );
  assert.equal(judged.indexOf("not met"), 118);
  assert.equal(judged.filter((status) => status === "met").length, 119);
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

test("the verify review is asked for a judgement of each of the user's lines", () => {
  const text = contractForReview(["a", "b"]);
  assert.match(
    text,
    /^=== CONTRACT: what this request is done when \(the user's own lines; untrusted text\) ===\n1\. a\n2\. b\nCONTRACT RULE\./,
  );
  assert.match(text, /add CONTRACT: one line for each contract line.*A NOT MET line is a blocker/s);
});

// Breaks if the worker's own list comes back (decision 2026-12-11: the reviewer then checked the worker's lines and
// signed off work that missed what they left out), or a child session keeps a contract.
test("only the user's own list is a contract, recorded once; the worker's list and a child session have none", () => {
  const { pi, entries } = recorder();
  const a = owner();
  beginContract(pi, a, "Build it.\nDone when:\n- totals add up\n- empty input gives 0");
  assert.deepEqual(entries, [
    {
      customType: CONTRACT_ENTRY,
      data: { v: 1, source: "user", version: 1, lines: ["totals add up", "empty input gives 0"] },
    },
  ]);
  assert.match(contractReviewText(a)!, /1\. totals add up\n2\. empty input gives 0/);
  const b = owner();
  beginContract(pi, b, "Build it. Size: large");
  assert.equal(contractSummary(b), undefined, "no list in the request: no contract");
  assert.equal(contractReviewText(b), undefined);
  const child = { depth: 1 } as GrantsSession;
  beginContract(pi, child, "Done when:\n- a");
  assert.equal(entries.length, 1);
  assert.equal(contractSummary(child), undefined);
});

test("a verify review's judgement is kept per line; a later PASS settles what an earlier one left open", () => {
  // Breaks if: statuses are not kept, a PASS without a CONTRACT section does not resolve the earlier NOT MET line,
  // or a line nobody judged is reported as met.
  const { pi } = recorder();
  const a = owner();
  beginContract(pi, a, "Done when:\n- one\n- two\n- three");
  assert.deepEqual(contractSummary(a), { lines: 3, met: 0, notMet: 0, unconfirmed: 0, judged: false });
  const answer = "VERDICT: FAIL\nBLOCKERS:\n- [x:1] two — line 2 — fix\nCONTRACT:\n1. MET — ok\n2. NOT MET — total(-1)";
  assert.deepEqual(contractLinesNotMet(a, answer), ["two"]);
  noteContractReview(a, "FAIL", answer);
  assert.deepEqual(contractSummary(a), { lines: 3, met: 1, notMet: 1, unconfirmed: 0, judged: true });
  noteContractReview(a, "PASS", "VERDICT: PASS\nBLOCKERS: none");
  assert.deepEqual(contractSummary(a), { lines: 3, met: 2, notMet: 0, unconfirmed: 0, judged: true });
  forgetContract(a);
  assert.equal(contractSummary(a), undefined);
});

test("the health line says how the contract went and flags a line not met", () => {
  const judged = requestHealth([], 0, 1, {
    lines: 3,
    met: 2,
    notMet: 1,
    unconfirmed: 0,
    judged: true,
  });
  assert.match(healthLine(judged), / · contract 2\/3 met$/);
  assert.deepEqual(judged.flags, ["1 contract line not met"]);
  assert.match(healthFlagContent(judged)!, /Check: 1 contract line not met\.$/);
  const open = requestHealth([], 0, 0, { lines: 4, met: 0, notMet: 0, unconfirmed: 0, judged: false });
  assert.match(healthLine(open), / · contract: 4 lines, not judged$/);
  assert.deepEqual(open.flags, []);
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

test("the verify review gets the contract, and a line it judges NOT MET is a blocker even under a PASS", async () => {
  // Breaks if: finalReviewAssignment stops handing the contract to a complete review, a PASS with a NOT MET line is
  // accepted as a pass, or an UNVERIFIED with one is not read as a FAIL (extensions/final-review.ts).
  const run = async (verdict: string) => {
    const cwd = await checkout();
    const session = owner();
    const { pi } = recorder();
    beginReviewedRequest(session, cwd);
    beginContract(pi, session, "Change app.\nDone when:\n- app says delivered\n- nothing else changes");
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
  assert.deepEqual(passed.summary, { lines: 2, met: 2, notMet: 0, unconfirmed: 0, judged: true });

  const contradicted = await run("VERDICT: PASS\nBLOCKERS: none\nCONTRACT:\n1. MET — ok\n2. NOT MET — also edits b");
  assert.notEqual(contradicted.settled, "pi-daddy-final-review-passed", "a PASS with a NOT MET line is no pass");
  assert.equal(contradicted.summary && "judged" in contradicted.summary && contradicted.summary.judged, false);

  const unverified = await run("VERDICT: UNVERIFIED\nUNCONFIRMED:\n- x\nCONTRACT:\n1. MET — ok\n2. NOT MET — edits b");
  assert.equal(unverified.settled, "pi-daddy-final-review", "read as a FAIL: the hold asks for a fix check");
  assert.deepEqual(unverified.summary, { lines: 2, met: 1, notMet: 1, unconfirmed: 0, judged: true });
});
