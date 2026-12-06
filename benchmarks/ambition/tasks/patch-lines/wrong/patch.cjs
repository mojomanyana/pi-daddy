"use strict";

/**
 * Applies line edits given against the original line numbers. Edits are applied from the bottom of the file up,
 * so an edit never shifts the lines a later one refers to. The file's line ending (LF or CRLF) is kept.
 */

const isRange = (edit) => edit.op === "replace" || edit.op === "delete";
const startOf = (edit) => (edit.op === "insert" ? edit.before : edit.from);

function validate(edits, count) {
  edits.forEach((edit, i) => {
    const name = `edit ${i + 1}`;
    if (isRange(edit)) {
      if (edit.from > edit.to) throw new Error(`${name}: from is after to`);
      if (edit.from < 1 || edit.to > count) throw new Error(`${name}: lines ${edit.from}-${edit.to} out of range`);
    } else if (edit.op === "insert") {
      if (edit.before < 1 || edit.before > count + 1) throw new Error(`${name}: line ${edit.before} out of range`);
    } else {
      throw new Error(`${name}: unknown op ${edit.op}`);
    }
  });
  edits.forEach((a, i) =>
    edits.forEach((b, j) => {
      if (j <= i) return;
      const clash =
        (isRange(a) && isRange(b) && a.from <= b.to && b.from <= a.to) ||
        (isRange(a) && b.op === "insert" && a.from < b.before && b.before <= a.to) ||
        (a.op === "insert" && isRange(b) && b.from < a.before && a.before <= b.to);
      if (clash) throw new Error(`edit ${i + 1} overlaps edit ${j + 1}`);
    }),
  );
}

function applyEdits(text, edits) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  validate(edits, lines.length);

  const bottomUp = [...edits].sort((a, b) => startOf(b) - startOf(a));
  for (const edit of bottomUp) {
    if (edit.op === "insert") lines.splice(edit.before - 1, 0, ...edit.lines);
    else if (edit.op === "delete") lines.splice(edit.from - 1, edit.to - edit.from + 1);
    else lines.splice(edit.from - 1, edit.to - edit.from + 1, ...edit.lines);
  }
  return lines.join(eol) + eol;
}

module.exports = { applyEdits };
