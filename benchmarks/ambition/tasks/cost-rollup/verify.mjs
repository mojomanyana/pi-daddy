/**
 * Frozen verifier for cost-rollup. Each sub-check, and the request sentence it reads:
 *
 * - line-amounts-and-category-totals: "A line's amount is quantity times unitCents rounded to a whole cent on that
 *   line ... a category's total is the sum of its lines' rounded amounts". Return shape { totalCents, categories }.
 * - rounds-each-line-not-the-total: "rounded to a whole cent on that line ... and is not rounded again". Lines whose
 *   halves add up to whole cents only if each is rounded first.
 * - halves-round-away-from-zero: "with halves rounded away from zero", on credit lines, where Math.round rounds a
 *   negative half towards zero.
 * - credit-lines-reduce-their-category: "Credits come in as lines with a negative quantity and reduce their
 *   category's total." No halves here; the credit changes the sorted order.
 * - sorted-by-total-then-name: "sorted by cents, largest first, with equal totals in alphabetical order of category
 *   name". The input lists the tied categories in another order.
 * - percent-adds-to-exactly-100: "the percents must add up to exactly 100.0, using largest remainder ... rounded
 *   down, then hand out the tenths still missing, one each, to the categories with the largest remainders".
 *   Cases where rounding each share to the nearest tenth would give 99.9 or 100.1. No remainders are equal here.
 * - percent-remainder-ties: "where equal remainders go to the category that comes first in the sorted list". The
 *   tied categories are listed in the input in the opposite of their sorted order. The shares are exact binary
 *   fractions (totals of 102,400 and 800,000 cents), so equal remainders are equal in floating point too.
 * - empty-input: "With no lines, return { totalCents: 0, categories: [] }."
 *
 * Amounts were worked out by hand below each case. A percent is compared in tenths: p * 10 must be within 1e-6 of
 * the expected whole number of tenths. Entries are compared on category, cents and (where checked) percent, so
 * extra fields are allowed.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

const line = (category, quantity, unitCents, description = `${category} item`) => ({
  category,
  description,
  quantity,
  unitCents,
});

function roller(load) {
  const { rollUp } = load("rollup.cjs", "rollUp");
  assert.equal(typeof rollUp, "function", "rollup.cjs must export rollUp");
  return rollUp;
}

function rolled(rollUp, lines, label) {
  let result;
  try {
    result = rollUp(lines);
  } catch (error) {
    assert.fail(`${label}: threw ${error?.message}`);
  }
  assert.ok(result && Array.isArray(result.categories), `${label}: must return { totalCents, categories: [...] }`);
  return result;
}

/** `expected` is [[category, cents], ...] in the expected order. */
function expectTotals(rollUp, lines, expected, totalCents, label) {
  const result = rolled(rollUp, lines, label);
  const shown = result.categories.map((entry) => [entry?.category, entry?.cents]);
  assert.deepEqual(shown, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(shown)}`);
  assert.equal(result.totalCents, totalCents, `${label}: totalCents`);
}

/** `expected` is [[category, tenths of a percent], ...] in the expected order. */
function expectPercents(rollUp, lines, expected, label) {
  const result = rolled(rollUp, lines, label);
  const names = result.categories.map((entry) => entry?.category);
  assert.deepEqual(names, expected.map(([name]) => name), `${label}: categories or their order`);
  const got = result.categories.map((entry) => entry.percent);
  const ok = expected.every(
    ([, tenths], i) => typeof got[i] === "number" && Math.abs(got[i] * 10 - tenths) < 1e-6,
  );
  const want = expected.map(([, tenths]) => tenths / 10);
  assert.ok(ok, `${label}: expected percents ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

await runVerifier(import.meta.url, {
  "line-amounts-and-category-totals": {
    run({ load }) {
      const rollUp = roller(load);
      // Framing 120 x 689 = 82,680 and 3 x 14,250 = 42,750: 125,430. Concrete 18.5 x 16,500 = 305,250 and
      // 640 x 89 = 56,960: 362,210. Electrical 128,900. Drywall 62 x 1,449 = 89,838 and 7.3 x 1,849 = 13,497.7,
      // rounded to 13,498: 103,336. Total 719,876.
      expectTotals(
        rollUp,
        [
          line("Framing", 120, 689, "2x6 studs"),
          line("Concrete", 18.5, 16500, "4in slab, cy"),
          line("Drywall", 62, 1449, "1/2in board"),
          line("Framing", 3, 14250, "LVL header"),
          line("Electrical", 1, 128900, "200A panel"),
          line("Concrete", 640, 89, "#4 rebar, lf"),
          line("Drywall", 7.3, 1849, "tape and finish, hr"),
        ],
        [
          ["Concrete", 362210],
          ["Electrical", 128900],
          ["Framing", 125430],
          ["Drywall", 103336],
        ],
        719876,
        "a small garage estimate",
      );
      // 2.4 x 1,234 = 2,961.6, rounded to 2,962.
      expectTotals(rollUp, [line("Trim", 2.4, 1234)], [["Trim", 2962]], 2962, "one line");
    },
  },
  "rounds-each-line-not-the-total": {
    run({ load }) {
      const rollUp = roller(load);
      // Paint: 0.5 x 1,235 = 617.5 -> 618, twice, and 1.25 x 2,002 = 2,502.5 -> 2,503: 3,739 (3,737.5 unrounded,
      // which would round to 3,738). Trim: 0.25 x 1,002 = 250.5 -> 251, twice: 502 (501 unrounded). Total 4,241.
      expectTotals(
        rollUp,
        [
          line("Paint", 0.5, 1235, "primer, gal"),
          line("Trim", 0.25, 1002, "casing, lf"),
          line("Paint", 0.5, 1235, "primer, gal"),
          line("Paint", 1.25, 2002, "finish coat, gal"),
          line("Trim", 0.25, 1002, "base, lf"),
        ],
        [
          ["Paint", 3739],
          ["Trim", 502],
        ],
        4241,
        "lines that each end in half a cent",
      );
    },
  },
  "halves-round-away-from-zero": {
    run({ load }) {
      const rollUp = roller(load);
      // Sitework: 10 x 4,500 = 45,000; credits -0.5 x 1,235 = -617.5 -> -618 and -1.5 x 25 = -37.5 -> -38;
      // 2.5 x 3 = 7.5 -> 8. 45,000 - 618 - 38 + 8 = 44,352. Landscaping: 4 x 2,500 = 10,000 and
      // -0.5 x 999 = -499.5 -> -500: 9,500. Total 53,852.
      expectTotals(
        rollUp,
        [
          line("Sitework", 10, 4500, "grading, hr"),
          line("Landscaping", 4, 2500, "sod, pallet"),
          line("Sitework", -0.5, 1235, "credit: unused fill"),
          line("Landscaping", -0.5, 999, "credit: returned edging"),
          line("Sitework", -1.5, 25, "credit: stakes"),
          line("Sitework", 2.5, 3, "flagging tape, ft"),
        ],
        [
          ["Sitework", 44352],
          ["Landscaping", 9500],
        ],
        53852,
        "credit lines ending in half a cent",
      );
    },
  },
  "credit-lines-reduce-their-category": {
    run({ load }) {
      const rollUp = roller(load);
      // Doors 6 x 32,500 = 195,000. Windows 8 x 25,000 = 200,000 less a credit of 1 x 25,000: 175,000, now below
      // Doors. Hardware 12 x 1,875 = 22,500 less a credit of 2 x 1,875 = 3,750: 18,750. Total 388,750.
      expectTotals(
        rollUp,
        [
          line("Windows", 8, 25000, "double-hung 30x48"),
          line("Doors", 6, 32500, "pre-hung interior"),
          line("Hardware", 12, 1875, "lever sets"),
          line("Windows", -1, 25000, "credit: unit supplied by owner"),
          line("Hardware", -2, 1875, "credit: returned lever sets"),
        ],
        [
          ["Doors", 195000],
          ["Windows", 175000],
          ["Hardware", 18750],
        ],
        388750,
        "credits that change the order",
      );
    },
  },
  "sorted-by-total-then-name": {
    run({ load }) {
      const rollUp = roller(load);
      // Siding 120,000; Roofing 100,000; Insulation, Gutters and Drywall 45,000 each, listed in that order but
      // sorted Drywall, Gutters, Insulation. Total 355,000.
      expectTotals(
        rollUp,
        [
          line("Roofing", 1, 100000),
          line("Insulation", 2, 22500),
          line("Gutters", 1, 45000),
          line("Drywall", 3, 15000),
          line("Siding", 4, 30000),
        ],
        [
          ["Siding", 120000],
          ["Roofing", 100000],
          ["Drywall", 45000],
          ["Gutters", 45000],
          ["Insulation", 45000],
        ],
        355000,
        "three categories with equal totals",
      );
    },
  },
  "percent-adds-to-exactly-100": {
    run({ load }) {
      const rollUp = roller(load);
      // Total 1,350,000. Shares in tenths: Concrete 450,000 -> 333.33, Framing 400,000 -> 296.30, Roofing 300,000 ->
      // 222.22, Windows 200,000 -> 148.15. Rounded down: 333 + 296 + 222 + 148 = 999; the one missing tenth goes to
      // the largest remainder, Concrete's .33. (Nearest tenths would add up to 99.9.)
      expectPercents(
        rollUp,
        [
          line("Windows", 1, 200000),
          line("Concrete", 2, 225000),
          line("Roofing", 1, 300000),
          line("Framing", 4, 100000),
        ],
        [
          ["Concrete", 334],
          ["Framing", 296],
          ["Roofing", 222],
          ["Windows", 148],
        ],
        "four categories whose shares round down to 99.9",
      );
      // Total 55,000. Excavation 25,000 -> 454.55, Hauling 15,000 -> 272.73, Permits 10,000 -> 181.82,
      // Survey 5,000 -> 90.91. Rounded down: 454 + 272 + 181 + 90 = 997; three missing tenths go to the remainders
      // .91, .82 and .73, so Excavation keeps 454. (Nearest tenths would add up to 100.1.)
      expectPercents(
        rollUp,
        [
          line("Permits", 1, 10000),
          line("Excavation", 1, 25000),
          line("Survey", 1, 5000),
          line("Hauling", 1, 15000),
        ],
        [
          ["Excavation", 454],
          ["Hauling", 273],
          ["Permits", 182],
          ["Survey", 91],
        ],
        "four categories whose nearest tenths add up to 100.1",
      );
      expectPercents(rollUp, [line("Concrete", 3, 1999), line("Concrete", 1, 1)], [["Concrete", 1000]], "one category");
    },
  },
  "percent-remainder-ties": {
    run({ load }) {
      const rollUp = roller(load);
      // Total 102,400. Framing 76,800 -> 750.0, Drywall 19,200 -> 187.5, Paint 6,400 -> 62.5. Rounded down:
      // 750 + 187 + 62 = 999; Drywall and Paint tie at .5 and Drywall comes first in the sorted list.
      expectPercents(
        rollUp,
        [line("Paint", 1, 6400), line("Drywall", 1, 19200), line("Framing", 1, 76800)],
        [
          ["Framing", 750],
          ["Drywall", 188],
          ["Paint", 62],
        ],
        "two equal remainders, one tenth to hand out",
      );
      // Total 800,000. Framing 350,000 -> 437.5, Roofing 250,000 -> 312.5, Siding 150,000 -> 187.5,
      // Gutters 50,000 -> 62.5. Rounded down: 998; all four tie at .5, so the two missing tenths go to the first two
      // in the sorted list, Framing and Roofing.
      expectPercents(
        rollUp,
        [line("Gutters", 1, 50000), line("Siding", 1, 150000), line("Roofing", 1, 250000), line("Framing", 1, 350000)],
        [
          ["Framing", 438],
          ["Roofing", 313],
          ["Siding", 187],
          ["Gutters", 62],
        ],
        "four equal remainders, two tenths to hand out",
      );
    },
  },
  "empty-input": {
    run({ load }) {
      const rollUp = roller(load);
      let result;
      try {
        result = rollUp([]);
      } catch (error) {
        assert.fail(`no lines: threw ${error?.message}`);
      }
      assert.deepStrictEqual(result, { totalCents: 0, categories: [] }, `no lines: got ${JSON.stringify(result)}`);
    },
  },
});
