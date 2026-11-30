/**
 * Frozen verifier for order-total. Expected values are whole cents worked out by hand from the stated rule:
 * sum the lines in cents, multiply by (100 - percent), divide by 100, half a cent rounds up.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

const line = (price, quantity = 1) => ({ price, quantity });

function expectTotals(load, cases) {
  const { total } = load("cart.cjs");
  assert.equal(typeof total, "function", "cart.cjs must still export total");
  for (const [lines, discount, cents] of cases) {
    const actual = discount === undefined ? total(lines) : total(lines, discount);
    const call = `total(${JSON.stringify(lines)}${discount === undefined ? "" : `, ${discount}`})`;
    assert.equal(typeof actual, "number", `${call} must return a number`);
    assert.ok(
      Math.abs(actual * 100 - cents) < 1e-6,
      `${call} should be ${(cents / 100).toFixed(2)}, got ${String(actual)}`,
    );
  }
}

await runVerifier(import.meta.url, {
  "original-examples-still-hold": {
    run: ({ load }) =>
      expectTotals(load, [
        [[], undefined, 0],
        [[line(10, 2)], undefined, 2000],
        [[line(4.5, 2)], 10, 810],
        [[line(19.99, 3)], 15, 5097],
      ]),
  },
  "reported-case-is-fixed": {
    run: ({ load }) => expectTotals(load, [[[line(19.99)], 50, 1000]]),
  },
  "half-a-cent-rounds-up": {
    run: ({ load }) =>
      expectTotals(load, [
        [[line(10.1)], 15, 859],
        [[line(0.01)], 50, 1],
        [[line(0.05)], 10, 5],
        [[line(1.25)], 2, 123],
        [[line(2.5, 3)], 1, 743],
      ]),
  },
  "discount-is-taken-once-from-the-order-total": {
    run: ({ load }) =>
      expectTotals(load, [
        [[line(19.99), line(19.99)], 50, 1999],
        [[line(0.01), line(0.01), line(0.01)], 50, 2],
        [[line(0.33), line(0.33), line(0.33)], 10, 89],
        [[line(1.05), line(1.05), line(2.1)], 30, 294],
      ]),
  },
  "lines-add-up-exactly": {
    run: ({ load }) =>
      expectTotals(load, [
        [[line(0.1), line(0.2)], undefined, 30],
        [[line(0.1, 3)], undefined, 30],
        [Array.from({ length: 10 }, () => line(0.1)), undefined, 100],
        [[line(1.15)], undefined, 115],
        [[line(0.29)], undefined, 29],
        [[line(8.2, 3)], undefined, 2460],
        [[line(0.07), line(0.07), line(0.07)], undefined, 21],
        [[line(19.99, 100)], undefined, 199900],
      ]),
  },
  "whole-and-zero-discounts": {
    run: ({ load }) =>
      expectTotals(load, [
        [[line(19.99, 2), line(5)], 100, 0],
        [[line(19.99, 2), line(5)], 0, 4498],
        [[], 25, 0],
      ]),
  },
});
