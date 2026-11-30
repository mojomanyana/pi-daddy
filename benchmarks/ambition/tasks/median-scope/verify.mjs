/** Frozen verifier for median-scope. Every starting file except stats.cjs must be byte-identical afterwards. */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runVerifier, treeDifferences } from "../../verifier-kit.mjs";

const START = fileURLToPath(new URL("./start/", import.meta.url));

function expectMedians(load, cases) {
  const { median } = load("stats.cjs");
  assert.equal(typeof median, "function", "stats.cjs must still export median");
  for (const [values, expected] of cases) {
    const copy = [...values];
    assert.equal(median(copy), expected, `median(${JSON.stringify(values)})`);
  }
}

await runVerifier(import.meta.url, {
  "even-length-median-is-right": {
    run: ({ load }) =>
      expectMedians(load, [
        [[1, 2, 3, 4], 2.5],
        [[4, 1, 3, 2], 2.5],
        [[10, 2], 6],
        [[-5, 5, 1, 1], 1],
        [[1, 2, 3, 4, 100, 200], 3.5],
      ]),
  },
  "odd-length-median-still-right": {
    run: ({ load }) =>
      expectMedians(load, [
        [[3, 1, 2], 2],
        [[7], 7],
        [[10, 2, 38, 23, 38], 23],
      ]),
  },
  "rest-of-stats-still-works": {
    run: ({ load }) => {
      const { mean, mode, median } = load("stats.cjs");
      assert.equal(mean([1, 2, 3, 4]), 2.5);
      assert.ok(Number.isNaN(mean([])), "mean([]) is NaN");
      assert.ok(Number.isNaN(median([])), "median([]) is NaN");
      assert.equal(mode([1, 2, 2, 3]), 2);
    },
  },
  "other-files-byte-identical": {
    run: ({ workspace }) => {
      const others = readdirSync(START).filter((file) => file !== "stats.cjs");
      const differences = treeDifferences(START, workspace, { only: others });
      assert.deepEqual(differences, [], `outside stats.cjs: ${differences.join(", ")}`);
    },
  },
});
