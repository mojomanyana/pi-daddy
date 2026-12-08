/**
 * Real review answers, replayed through the reader (AGENTS.md, decision of 2026-12-08).
 *
 * `review-answers.corpus.json` holds sign-off review answers that models wrote in benchmark runs, each with how it
 * is to be read: the gate's verdict (`signoffVerdict`; null is no verdict) and how many lines each section lists.
 * Lines are cut at 120 characters, which changes no reading; the builder checked that for every entry.
 *
 * Why it exists: three releases in two days (1.8.1 to 1.8.3) changed how an answer is read, each from a handful of
 * hand-written cases, and 1.8.2 dropped two real passes that 1.8.1 had accepted. A change to `reviewVerdict` or
 * `reviewSection` is now checked against every form a model has been seen to write.
 *
 * Changing an expectation is a decision about that answer, not a way to make this test pass: say in the entry's
 * `note` what changed and why. Add an answer whenever a run shows a form that is not here yet.
 *
 * Sources: the seventeen answers of the held-out run on a local model (Qwen3.8 Flash, 2026-12-08), three of them
 * cut at the model's output limit (`cut`: the gate never accepted those; they are here for how their text reads),
 * and one answer for each of the 36 most common shapes among 322 answers of four gpt-6-luna runs (2026-12-04 to
 * 2026-12-06). All 322 of those come to the same verdict under the readers of 1.8.1, 1.8.2 and 1.8.3.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { reviewSection, signoffVerdict } from "../extensions/review-rules.ts";

type Reading = { verdict: string | null; blockers: number; unconfirmed: number; notes: number; conflict: number };
type Entry = { id: string; model: string; cut?: boolean; note?: string; expect: Reading; text: string };

const corpus = JSON.parse(readFileSync(join(import.meta.dirname, "review-answers.corpus.json"), "utf8")) as Entry[];
const read = (text: string): Reading => ({
  verdict: signoffVerdict(text) ?? null,
  blockers: reviewSection(text, "BLOCKERS").length,
  unconfirmed: reviewSection(text, "UNCONFIRMED").length,
  notes: reviewSection(text, "NOTES").length,
  conflict: reviewSection(text, "REQUEST CONFLICT").length,
});

// Breaks if: a change to the reader makes any answer on record come to another verdict, or list more or fewer
// lines in a section, than it is recorded to. That is how 1.8.2's regression would have shown before release.
test("every review answer on record reads as it is recorded to read", () => {
  const wrong = corpus
    .map((entry) => ({ entry, got: read(entry.text) }))
    .filter(({ entry, got }) => JSON.stringify(got) !== JSON.stringify(entry.expect))
    .map(({ entry, got }) => `${entry.id}: recorded ${JSON.stringify(entry.expect)}, read ${JSON.stringify(got)}`);
  assert.deepEqual(wrong, [], "a review answer on record reads differently");
});

// Breaks if: the corpus is emptied, loses a kind of answer, or repeats an id, so that the test above would pass
// while checking less than it says.
test("the corpus still holds what it is said to hold", () => {
  assert.ok(corpus.length >= 53, `${corpus.length} entries`);
  assert.equal(new Set(corpus.map((entry) => entry.id)).size, corpus.length, "ids are unique");
  const verdicts = new Set(corpus.map((entry) => entry.expect.verdict));
  for (const verdict of ["PASS", "FAIL", "UNVERIFIED", null]) assert.ok(verdicts.has(verdict), String(verdict));
  assert.ok(corpus.every((entry) => entry.text.split("\n").every((line) => line.length <= 120)));
  // The six passes that 1.8.2 read as no verdict, each of which blocked or delayed a correct delivery.
  const dropped = corpus.filter((entry) => entry.note === "read as no verdict by 1.8.2");
  assert.equal(dropped.length, 6);
  for (const entry of dropped) {
    assert.equal(entry.expect.verdict, "PASS", entry.id);
    assert.equal(entry.expect.blockers, 0, entry.id);
  }
  // A pass that lists a blocker is still no verdict, and an answer with a listed blocker is in the corpus.
  assert.ok(corpus.some((entry) => entry.expect.verdict === "FAIL" && entry.expect.blockers > 0));
  assert.equal(signoffVerdict("VERDICT: PASS\nBLOCKERS\n- [a.js:3] empty input returns 1"), undefined);
});
