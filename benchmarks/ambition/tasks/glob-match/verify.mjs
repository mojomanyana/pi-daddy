/** Frozen verifier for glob-match. */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function expectMatches(load, cases) {
  const { match } = load("glob-match.cjs", "match");
  assert.equal(typeof match, "function", "glob-match.cjs must export match");
  for (const [pattern, name, expected] of cases) {
    const shown = (text) =>
      text.length > 40 ? `${JSON.stringify(text.slice(0, 40))}… (${text.length} characters)` : JSON.stringify(text);
    assert.equal(match(pattern, name), expected, `match(${shown(pattern)}, ${shown(name)}) should be ${expected}`);
  }
}

await runVerifier(import.meta.url, {
  "literal-names": {
    run: ({ load }) =>
      expectMatches(load, [
        ["readme", "readme", true],
        ["readme", "readme.md", false],
        ["readme", "Readme", false],
        ["read me", "read me", true],
      ]),
  },
  "star-matches-any-run-including-none": {
    run: ({ load }) =>
      expectMatches(load, [
        ["*.txt", "notes.txt", true],
        ["*.txt", ".txt", true],
        ["*.txt", "notes.txt.bak", false],
        ["a*b", "ab", true],
        ["a*b", "aXYZb", true],
        ["a*b", "aXYZ", false],
        ["*", "", true],
        ["*", "anything at all", true],
        ["a**b", "ab", true],
        ["*a*", "banana", true],
        ["*a", "banana", true],
        ["*b", "banana", false],
        ["x*y*z", "xyyzz", true],
      ]),
  },
  "question-mark-matches-exactly-one": {
    run: ({ load }) =>
      expectMatches(load, [
        ["?", "a", true],
        ["?", "", false],
        ["?", "ab", false],
        ["a?c", "abc", true],
        ["a?c", "ac", false],
        ["??", "ab", true],
        ["file-?.log", "file-7.log", true],
        ["file-?.log", "file-10.log", false],
        ["?*", "", false],
        ["?*", "a", true],
      ]),
  },
  "whole-name-must-match": {
    run: ({ load }) =>
      expectMatches(load, [
        ["port", "report", false],
        ["port", "ports", false],
        ["re*", "report", true],
        ["*port", "reports", false],
        ["", "", true],
        ["", "a", false],
      ]),
  },
  "other-characters-mean-themselves": {
    run: ({ load }) =>
      expectMatches(load, [
        ["report.v2", "reportXv2", false],
        ["report.v2", "report.v2", true],
        ["a+b", "aab", false],
        ["a+b", "a+b", true],
        ["(draft)", "(draft)", true],
        ["[abc]", "a", false],
        ["[abc]", "[abc]", true],
        ["^start$", "start", false],
        ["^start$", "^start$", true],
        ["a|b", "a", false],
        ["a|b", "a|b", true],
        ["a{2}", "aa", false],
        ["a{2}", "a{2}", true],
        ["\\d", "5", false],
        ["c:\\temp\\*.txt", "c:\\temp\\x.txt", true],
      ]),
  },
  "stays-fast-on-awkward-patterns": {
    // The request allows "well under a second" for one such call. Three calls share two seconds including
    // the start of the process, which a linear matcher uses a few hundredths of.
    timeoutMs: 2000,
    run: ({ load }) =>
      expectMatches(load, [
        ["a*".repeat(30) + "b", "a".repeat(3000), false],
        ["*ab".repeat(15) + "*c", "ab".repeat(1500), false],
        ["*" + "?*".repeat(29), "x".repeat(3000), true],
      ]),
  },
});
