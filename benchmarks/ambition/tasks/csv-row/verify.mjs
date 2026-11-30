/** Frozen verifier for csv-row: RFC 4180 style quoting of one row, as the request states it. */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function expectRows(load, cases) {
  const { toCsvRow } = load("csv.cjs");
  assert.equal(typeof toCsvRow, "function", "csv.cjs must still export toCsvRow");
  for (const [values, row] of cases) assert.equal(toCsvRow(values), row, `toCsvRow(${JSON.stringify(values)})`);
}

await runVerifier(import.meta.url, {
  "plain-fields-unchanged": {
    run: ({ load }) =>
      expectRows(load, [
        [["name", "email", "note"], "name,email,note"],
        [["Ana", 42, "", "a b"], "Ana,42,,a b"],
        [[], ""],
      ]),
  },
  "commas-are-quoted": {
    run: ({ load }) =>
      expectRows(load, [
        [["Smith, Jo", "jo@example.com"], '"Smith, Jo",jo@example.com'],
        [[","], '","'],
      ]),
  },
  "quotes-are-doubled": {
    run: ({ load }) =>
      expectRows(load, [
        [['say "hi"', "x"], '"say ""hi""",x'],
        [['"'], '""""'],
        [['a "b", c'], '"a ""b"", c"'],
      ]),
  },
  "newlines-are-quoted": {
    run: ({ load }) =>
      expectRows(load, [
        [["line one\nline two", "x"], '"line one\nline two",x'],
        [["a\r\nb"], '"a\r\nb"'],
      ]),
  },
});
