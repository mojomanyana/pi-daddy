"use strict";

/**
 * Applies line edits given against the original line numbers. The result is built in one pass over the original
 * lines, so the order of the edits does not matter, except that inserts before the same line keep their listed
 * order. The file's line ending (LF or CRLF) and whether it ends with one are kept.
 */

const isRange = (edit) => edit.op === "replace" || edit.op === "delete";

function validate(edits, count) {
  edits.forEach((edit, i) => {
    const name = `edit ${i + 1}`;
    const whole = (value) => Number.isInteger(value);
    if (isRange(edit)) {
      if (!whole(edit.from) || !whole(edit.to)) throw new Error(`${name}: from and to must be line numbers`);
      if (edit.from > edit.to) throw new Error(`${name}: from (${edit.from}) is after to (${edit.to})`);
      if (edit.from < 1 || edit.to > count) {
        throw new Error(`${name}: lines ${edit.from}-${edit.to} are outside the text (lines 1-${count})`);
      }
      if (edit.op === "replace" && !Array.isArray(edit.lines)) throw new Error(`${name}: replace needs lines`);
    } else if (edit.op === "insert") {
      if (!whole(edit.before)) throw new Error(`${name}: before must be a line number`);
      if (edit.before < 1 || edit.before > count + 1) {
        throw new Error(
          `${name}: line ${edit.before} is outside the text (an insert goes before lines 1-${count + 1})`,
        );
      }
      if (!Array.isArray(edit.lines)) throw new Error(`${name}: insert needs lines`);
    } else {
      throw new Error(`${name}: unknown op ${JSON.stringify(edit.op)}`);
    }
  });
  for (let i = 0; i < edits.length; i++) {
    for (let j = i + 1; j < edits.length; j++) {
      const [a, b] = [edits[i], edits[j]];
      let overlap = false;
      if (isRange(a) && isRange(b)) overlap = Math.max(a.from, b.from) <= Math.min(a.to, b.to);
      else if (isRange(a) && b.op === "insert") overlap = a.from < b.before && b.before <= a.to;
      else if (a.op === "insert" && isRange(b)) overlap = b.from < a.before && a.before <= b.to;
      if (overlap) throw new Error(`edit ${i + 1} and edit ${j + 1} overlap`);
    }
  }
}

function applyEdits(text, edits) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const endsWithEol = text.endsWith(eol);
  const body = endsWithEol ? text.slice(0, -eol.length) : text;
  const lines = text === "" ? [] : body.split(eol);
  validate(edits, lines.length);

  const insertsBefore = new Map();
  const rangeAt = new Map();
  const removed = new Set();
  for (const edit of edits) {
    if (edit.op === "insert") {
      if (!insertsBefore.has(edit.before)) insertsBefore.set(edit.before, []);
      insertsBefore.get(edit.before).push(...edit.lines);
    } else {
      rangeAt.set(edit.from, edit);
      for (let n = edit.from; n <= edit.to; n++) removed.add(n);
    }
  }

  const out = [];
  for (let n = 1; n <= lines.length + 1; n++) {
    out.push(...(insertsBefore.get(n) ?? []));
    if (n > lines.length) break;
    const range = rangeAt.get(n);
    if (range?.op === "replace") out.push(...range.lines);
    if (!removed.has(n)) out.push(lines[n - 1]);
  }
  return out.join(eol) + (endsWithEol && out.length > 0 ? eol : "");
}

module.exports = { applyEdits };
