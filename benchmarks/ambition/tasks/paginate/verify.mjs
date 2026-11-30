/** Frozen verifier for paginate. Pages are 1-based: page n of size s is items (n-1)*s up to n*s - 1. */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

const items = (count) => Array.from({ length: count }, (_, index) => index);
const range = (from, to) => items(to - from).map((value) => value + from);

function expectPages(load, cases) {
  const { page } = load("paginate.cjs");
  assert.equal(typeof page, "function", "paginate.cjs must still export page");
  for (const [count, number, size, expected] of cases) {
    assert.deepEqual(page(items(count), number, size), expected, `page(<${count} items>, ${number}, ${size})`);
  }
}

await runVerifier(import.meta.url, {
  "reported-case-is-fixed": {
    run: ({ load }) =>
      expectPages(load, [
        [25, 1, 10, range(0, 10)],
        [3, 1, 2, [0, 1]],
      ]),
  },
  "later-pages-follow-on": {
    run: ({ load }) =>
      expectPages(load, [
        [25, 2, 10, range(10, 20)],
        [100, 4, 7, range(21, 28)],
      ]),
  },
  "last-page-is-short": {
    run: ({ load }) =>
      expectPages(load, [
        [25, 3, 10, range(20, 25)],
        [3, 2, 2, [2]],
      ]),
  },
  "page-past-the-end-is-empty": {
    run: ({ load }) =>
      expectPages(load, [
        [25, 4, 10, []],
        [0, 1, 10, []],
      ]),
  },
});
