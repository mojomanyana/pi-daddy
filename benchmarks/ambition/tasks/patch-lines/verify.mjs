/**
 * Frozen verifier for patch-lines. Each sub-check, and the request sentence it reads:
 *
 * - replace-insert-delete: the three kinds of edit, "lines from to to inclusive, counting from 1", "before may be
 *   one past the last line, to add at the end", and no edits at all leaving the text as it was.
 * - original-line-numbers-any-order: "Every line number refers to the original text, and the result must not depend
 *   on the order the edits are listed in". Five edits at five different places, in all 120 orders.
 * - insert-beside-a-replaced-range: "An insert before line n goes in before whatever replaces line n." An insert
 *   before the first line of a replaced or deleted range is not an overlap (it is not between two of its lines),
 *   and it must land in the same place whichever of the two edits is listed first.
 * - inserts-at-one-place-keep-their-order: "except that inserts before the same line go in in the order listed".
 * - keeps-crlf: "in a CRLF file the new lines get CRLF too".
 * - keeps-final-newline-or-its-absence: "the result ends with a line ending exactly when the original did", for
 *   files that end without one (LF and CRLF), including an edit to the last line and an insert at the end.
 * - rejects-overlaps-naming-both: "Two edits overlap if they replace or delete a line in common, or if an insert
 *   lands inside a replaced or deleted range, between two of its lines; throw an error naming both, as edit 2 and
 *   edit 5". Ranges that only touch do not overlap.
 * - rejects-out-of-range-lines: "throw, naming the edit, when a line number is outside the text or from is after
 *   to." An insert may go before one past the last line, not two.
 *
 * Expected texts were written out by hand, line by line, from the original. A text that ends with a line ending
 * has as many lines as line endings: "a\nb\n" is two lines, as is "a\nb".
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

const NOTES = ["FOOTING NOTES", "1. Concrete 3000 psi", "2. Rebar #4 at 12in", "3. Cover 3in", "4. Cure 7 days", "END"];
const lf = (lines) => lines.map((line) => `${line}\n`).join("");
const L = (n) => NOTES[n - 1];

const replace = (from, to, lines) => ({ op: "replace", from, to, lines });
const del = (from, to) => ({ op: "delete", from, to });
const insert = (before, lines) => ({ op: "insert", before, lines });

function patcher(load) {
  const { applyEdits } = load("patch.cjs", "applyEdits");
  assert.equal(typeof applyEdits, "function", "patch.cjs must export applyEdits");
  return applyEdits;
}

function expectText(applyEdits, text, edits, expected, label) {
  let actual;
  try {
    actual = applyEdits(text, structuredClone(edits));
  } catch (error) {
    assert.fail(`${label}: threw ${error?.message}`);
  }
  assert.equal(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function expectRejected(applyEdits, text, edits, names, label) {
  let error;
  try {
    const result = applyEdits(text, structuredClone(edits));
    assert.fail(`${label}: must throw, returned ${JSON.stringify(result)}`);
  } catch (caught) {
    if (caught?.code === "ERR_ASSERTION") throw caught;
    error = caught;
  }
  const message = String(error?.message ?? error);
  for (const name of names) {
    assert.ok(new RegExp(`\\b${name}\\b`, "i").test(message), `${label}: the error must name ${name}; it said ${JSON.stringify(message)}`);
  }
}

function permutations(items) {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

await runVerifier(import.meta.url, {
  "replace-insert-delete": {
    run({ load }) {
      const applyEdits = patcher(load);
      expectText(
        applyEdits,
        lf(NOTES),
        [
          replace(2, 2, ["1. Concrete 4000 psi"]),
          del(4, 4),
          insert(6, ["5. Inspect before pour"]),
          replace(3, 3, ["2. Rebar #5 at 12in", "   both ways"]),
        ],
        lf([L(1), "1. Concrete 4000 psi", "2. Rebar #5 at 12in", "   both ways", L(5), "5. Inspect before pour", L(6)]),
        "one of each, a replace growing by a line",
      );
      expectText(applyEdits, lf(NOTES), [insert(7, ["Rev B"])], lf([...NOTES, "Rev B"]), "insert one past the last line");
      expectText(applyEdits, lf(NOTES), [insert(1, ["DRAFT"])], lf(["DRAFT", ...NOTES]), "insert before line 1");
      expectText(applyEdits, lf(NOTES), [del(2, 5)], lf([L(1), L(6)]), "delete lines 2 to 5");
      expectText(applyEdits, lf(NOTES), [replace(2, 5, ["See S-101."])], lf([L(1), "See S-101.", L(6)]), "replace four lines with one");
      expectText(applyEdits, lf(NOTES), [], lf(NOTES), "no edits");
    },
  },
  "original-line-numbers-any-order": {
    run({ load }) {
      const applyEdits = patcher(load);
      const original = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"];
      // Before 1: Rev B. 2-3 become X. 5-6 go. 8 becomes Y1, Y2. Before 9 (the end): Signed.
      const edits = [insert(1, ["Rev B"]), replace(2, 3, ["X"]), del(5, 6), insert(9, ["Signed"]), replace(8, 8, ["Y1", "Y2"])];
      const expected = lf(["Rev B", "s1", "X", "s4", "s7", "Y1", "Y2", "Signed"]);
      for (const order of permutations(edits)) {
        const shown = order.map((edit) => `${edit.op} ${edit.from ?? edit.before}`).join(", ");
        expectText(applyEdits, lf(original), order, expected, `edits listed as ${shown}`);
      }
    },
  },
  "insert-beside-a-replaced-range": {
    run({ load }) {
      const applyEdits = patcher(load);
      const replaced = lf([L(1), L(2), "NEW", "R", L(5), L(6)]);
      expectText(applyEdits, lf(NOTES), [insert(3, ["NEW"]), replace(3, 4, ["R"])], replaced, "insert before 3 listed before replace 3-4");
      expectText(applyEdits, lf(NOTES), [replace(3, 4, ["R"]), insert(3, ["NEW"])], replaced, "replace 3-4 listed before insert before 3");
      const deleted = lf([L(1), "N", L(4), L(5), L(6)]);
      expectText(applyEdits, lf(NOTES), [insert(2, ["N"]), del(2, 3)], deleted, "insert before 2 listed before delete 2-3");
      expectText(applyEdits, lf(NOTES), [del(2, 3), insert(2, ["N"])], deleted, "delete 2-3 listed before insert before 2");
      const after = lf([L(1), L(2), "R", "after", L(5), L(6)]);
      expectText(applyEdits, lf(NOTES), [insert(5, ["after"]), replace(3, 4, ["R"])], after, "insert just after a replaced range");
    },
  },
  "inserts-at-one-place-keep-their-order": {
    run({ load }) {
      const applyEdits = patcher(load);
      expectText(
        applyEdits,
        lf(NOTES),
        [insert(2, ["first"]), insert(2, ["second", "third"])],
        lf([L(1), "first", "second", "third", ...NOTES.slice(1)]),
        "two inserts before line 2",
      );
      expectText(
        applyEdits,
        lf(NOTES),
        [insert(1, ["x"]), insert(1, ["y"]), insert(1, ["z"])],
        lf(["x", "y", "z", ...NOTES]),
        "three inserts before line 1",
      );
      const atEnd = lf([L(1), L(2), L(4), L(5), L(6), "a", "b"]);
      expectText(applyEdits, lf(NOTES), [insert(7, ["a"]), del(3, 3), insert(7, ["b"])], atEnd, "two inserts at the end, a delete between them in the list");
      expectText(applyEdits, lf(NOTES), [del(3, 3), insert(7, ["a"]), insert(7, ["b"])], atEnd, "the same with the delete listed first");
    },
  },
  "keeps-crlf": {
    run({ load }) {
      const applyEdits = patcher(load);
      const doors = "DOOR SCHEDULE\r\nD1 36x80\r\nD2 32x80\r\nD3 30x80\r\n";
      expectText(
        applyEdits,
        doors,
        [replace(3, 3, ["D2 30x80"]), insert(5, ["D4 72x80", "D5 32x80"])],
        "DOOR SCHEDULE\r\nD1 36x80\r\nD2 30x80\r\nD3 30x80\r\nD4 72x80\r\nD5 32x80\r\n",
        "a CRLF schedule: a replace and two lines added at the end",
      );
      expectText(applyEdits, doors, [del(2, 2), insert(1, ["REV 2"])], "REV 2\r\nDOOR SCHEDULE\r\nD2 32x80\r\nD3 30x80\r\n", "a CRLF schedule: a delete and an insert at the top");
    },
  },
  "keeps-final-newline-or-its-absence": {
    run({ load }) {
      const applyEdits = patcher(load);
      const ramp = "Grade: 2%\nSlope: 1:12\nRise: 30in";
      expectText(applyEdits, ramp, [replace(3, 3, ["Rise: 28in"])], "Grade: 2%\nSlope: 1:12\nRise: 28in", "no final line ending, last line replaced");
      expectText(applyEdits, ramp, [replace(1, 1, ["Grade: 1%"])], "Grade: 1%\nSlope: 1:12\nRise: 30in", "no final line ending, first line replaced");
      expectText(applyEdits, ramp, [insert(4, ["Run: 28ft"])], "Grade: 2%\nSlope: 1:12\nRise: 30in\nRun: 28ft", "no final line ending, a line added at the end");
      expectText(applyEdits, ramp, [del(3, 3)], "Grade: 2%\nSlope: 1:12", "no final line ending, last line deleted");
      expectText(applyEdits, "DOOR SCHEDULE\r\nD1 36x80", [replace(2, 2, ["D1 36x84"])], "DOOR SCHEDULE\r\nD1 36x84", "CRLF, no final line ending");
      expectText(applyEdits, "TBD", [replace(1, 1, ["36in"])], "36in", "one line, no line ending");
      expectText(applyEdits, `${ramp}\n`, [del(3, 3)], "Grade: 2%\nSlope: 1:12\n", "with a final line ending, last line deleted");
    },
  },
  "rejects-overlaps-naming-both": {
    run({ load }) {
      const applyEdits = patcher(load);
      expectRejected(applyEdits, lf(NOTES), [replace(2, 4, ["x"]), insert(1, ["y"]), del(4, 5)], ["edit 1", "edit 3"], "replace 2-4 and delete 4-5 share line 4");
      expectRejected(applyEdits, lf(NOTES), [del(6, 6), replace(2, 3, ["x"]), insert(3, ["y"])], ["edit 2", "edit 3"], "insert before 3 lands between lines 2 and 3 of replace 2-3");
      expectRejected(applyEdits, lf(NOTES), [insert(4, ["y"]), del(2, 5)], ["edit 1", "edit 2"], "insert before 4 inside delete 2-5");
      expectRejected(applyEdits, lf(NOTES), [replace(5, 5, ["a"]), replace(5, 5, ["b"])], ["edit 1", "edit 2"], "two replaces of line 5");
      expectText(applyEdits, lf(NOTES), [replace(2, 3, ["x"]), del(4, 5)], lf([L(1), "x", L(6)]), "ranges 2-3 and 4-5 only touch");
      expectText(applyEdits, lf(NOTES), [del(2, 3), insert(4, ["y"])], lf([L(1), "y", L(4), L(5), L(6)]), "insert before 4 just after delete 2-3");
    },
  },
  "rejects-out-of-range-lines": {
    run({ load }) {
      const applyEdits = patcher(load);
      expectRejected(applyEdits, lf(NOTES), [replace(2, 2, ["ok"]), del(6, 7)], ["edit 2"], "delete 6-7 of six lines");
      expectRejected(applyEdits, lf(NOTES), [insert(8, ["x"])], ["edit 1"], "insert before 8 of six lines");
      expectRejected(applyEdits, lf(NOTES), [del(2, 2), replace(0, 1, ["x"])], ["edit 2"], "replace from line 0");
      expectRejected(applyEdits, lf(NOTES), [insert(0, ["x"])], ["edit 1"], "insert before line 0");
      expectRejected(applyEdits, lf(NOTES), [insert(1, ["x"]), del(4, 3)], ["edit 2"], "delete 4-3, from after to");
      expectRejected(applyEdits, "a\nb\nc", [replace(4, 4, ["x"])], ["edit 1"], "replace line 4 of three, no final line ending");
    },
  },
});
