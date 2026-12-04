/**
 * Frozen verifier for csv-parse. Every expected row was written out by hand from the request's rules (RFC 4180
 * style): commas split fields, LF or CRLF ends a row outside quotes, `""` inside quotes is one quote, a line break
 * inside quotes is kept byte for byte, a final line break adds no row, an unclosed quote is a SyntaxError.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function expectRows(load, cases) {
  const { parse } = load("csv.cjs", "parse");
  assert.equal(typeof parse, "function", "csv.cjs must export parse");
  for (const [text, rows] of cases) {
    assert.deepEqual(parse(text), rows, `parse(${JSON.stringify(text)})`);
  }
}

await runVerifier(import.meta.url, {
  "plain-rows-and-fields": {
    run: ({ load }) =>
      expectRows(load, [
        ["", []],
        ["a", [["a"]]],
        ["a,b,c\n1,2,3", [["a", "b", "c"], ["1", "2", "3"]]],
        ["name, qty\nbolt, 4", [["name", " qty"], ["bolt", " 4"]]],
      ]),
  },
  "empty-fields-are-kept": {
    run: ({ load }) =>
      expectRows(load, [
        ["a,,b", [["a", "", "b"]]],
        ["a,", [["a", ""]]],
        [",", [["", ""]]],
        ['"",x', [["", "x"]]],
      ]),
  },
  "quoted-fields-keep-commas": {
    run: ({ load }) =>
      expectRows(load, [
        ['"Smith, John",42', [["Smith, John", "42"]]],
        ['a,"b,c,d",e\n', [["a", "b,c,d", "e"]]],
      ]),
  },
  "doubled-quotes-are-one-quote": {
    run: ({ load }) =>
      expectRows(load, [
        ['"say ""hi""",x', [['say "hi"', "x"]]],
        ['""""', [['"']]],
        ['"a""",b', [['a"', "b"]]],
      ]),
  },
  "crlf-and-lf-both-end-rows": {
    run: ({ load }) =>
      expectRows(load, [
        ["a,b\r\nc,d\r\ne,f", [["a", "b"], ["c", "d"], ["e", "f"]]],
        ["a\r\nb\nc", [["a"], ["b"], ["c"]]],
        ['"q",1\r\n"r",2', [["q", "1"], ["r", "2"]]],
      ]),
  },
  "final-line-break-adds-no-row": {
    run: ({ load }) =>
      expectRows(load, [
        ["a,b\n", [["a", "b"]]],
        ["a,b\r\nc,d\r\n", [["a", "b"], ["c", "d"]]],
        ['"x"\n', [["x"]]],
      ]),
  },
  "line-breaks-inside-quotes-stay-in-the-field": {
    run: ({ load }) =>
      expectRows(load, [
        ['id,note\n1,"line one\nline two"\n2,ok\n', [["id", "note"], ["1", "line one\nline two"], ["2", "ok"]]],
        ['"a\r\nb",c\r\nd,e\r\n', [["a\r\nb", "c"], ["d", "e"]]],
        ['"x,\n""y""\n",z', [['x,\n"y"\n', "z"]]],
        ['"\n"', [["\n"]]],
      ]),
  },
  "unterminated-quote-is-a-syntaxerror": {
    run: ({ load }) => {
      const { parse } = load("csv.cjs", "parse");
      for (const text of ['"abc', 'a,"b\nc,d', 'x\n"unclosed ""quote""', '"a""']) {
        assert.throws(() => parse(text), SyntaxError, `parse(${JSON.stringify(text)}) must throw a SyntaxError`);
      }
    },
  },
});
