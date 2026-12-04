/** Frozen verifier for add-months. Every expected date was worked out by hand from the calendar, not by code. */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function expectDates(load, cases) {
  const { addMonths } = load("add-months.cjs", "addMonths");
  assert.equal(typeof addMonths, "function", "add-months.cjs must export addMonths");
  for (const [date, months, expected] of cases) {
    assert.equal(addMonths(date, months), expected, `addMonths("${date}", ${months}) should be "${expected}"`);
  }
}

function expectRangeErrors(load, cases) {
  const { addMonths } = load("add-months.cjs", "addMonths");
  assert.equal(typeof addMonths, "function", "add-months.cjs must export addMonths");
  for (const [date, months] of cases) {
    const call = `addMonths(${JSON.stringify(date)}, ${String(months)})`;
    let returned;
    try {
      returned = addMonths(date, months);
    } catch (error) {
      assert.ok(error instanceof RangeError || error?.name === "RangeError", `${call} must throw a RangeError`);
      continue;
    }
    assert.fail(`${call} must throw a RangeError, but it returned ${JSON.stringify(returned)}`);
  }
}

await runVerifier(import.meta.url, {
  "ordinary-months": {
    run: ({ load }) =>
      expectDates(load, [
        ["2024-03-15", 1, "2024-04-15"],
        ["2024-03-15", 0, "2024-03-15"],
        ["2023-12-01", 1, "2024-01-01"],
        ["2024-06-30", 6, "2024-12-30"],
      ]),
  },
  "clamps-to-shorter-month": {
    run: ({ load }) =>
      expectDates(load, [
        ["2024-01-31", 1, "2024-02-29"],
        ["2023-01-31", 1, "2023-02-28"],
        ["2024-01-30", 1, "2024-02-29"],
        ["2024-03-31", 1, "2024-04-30"],
        ["2024-08-31", 1, "2024-09-30"],
      ]),
  },
  "leap-years": {
    run: ({ load }) =>
      expectDates(load, [
        ["2024-02-29", 12, "2025-02-28"],
        ["2020-02-29", 48, "2024-02-29"],
        ["1996-02-29", 48, "2000-02-29"],
        ["2096-02-29", 48, "2100-02-28"],
        ["2099-12-31", 2, "2100-02-28"],
      ]),
  },
  "negative-months": {
    run: ({ load }) =>
      expectDates(load, [
        ["2024-01-15", -1, "2023-12-15"],
        ["2024-03-31", -1, "2024-02-29"],
        ["2024-01-31", -2, "2023-11-30"],
        ["2024-12-31", -12, "2023-12-31"],
        ["2024-03-31", -13, "2023-02-28"],
      ]),
  },
  "many-months": {
    run: ({ load }) =>
      expectDates(load, [
        ["2024-01-31", 25, "2026-02-28"],
        ["2000-01-31", 1200, "2100-01-31"],
        ["2024-05-31", -1203, "1924-02-29"],
      ]),
  },
  "rejects-dates-that-do-not-exist": {
    run: ({ load }) =>
      expectRangeErrors(load, [
        ["2023-02-30", 1],
        ["2023-02-29", 1],
        ["2024-04-31", 1],
        ["2024-13-01", 1],
        ["2024-00-10", 1],
        ["2024-01-00", 1],
        ["2024-01-32", 1],
      ]),
  },
  "rejects-malformed-input": {
    run: ({ load }) =>
      expectRangeErrors(load, [
        ["2024/01/31", 1],
        ["2024-1-31", 1],
        ["31-01-2024", 1],
        ["2024-01-31T00:00:00Z", 1],
        ["", 1],
        ["2024-01-31", 1.5],
        ["2024-01-31", Number.NaN],
        ["2024-01-31", Number.POSITIVE_INFINITY],
      ]),
  },
  "same-result-in-every-timezone": {
    env: [
      { TZ: "America/Los_Angeles" },
      { TZ: "Pacific/Kiritimati" },
      { TZ: "Asia/Kolkata" },
      { TZ: "Europe/Budapest" },
    ],
    run({ load }) {
      expectDates(load, [
        ["2024-03-15", 1, "2024-04-15"],
        ["2024-01-31", 1, "2024-02-29"],
        ["2024-03-01", -1, "2024-02-01"],
        ["2024-03-10", 1, "2024-04-10"],
        ["2024-03-31", 1, "2024-04-30"],
        ["2024-10-27", -1, "2024-09-27"],
        ["2024-11-03", 1, "2024-12-03"],
        ["2024-12-31", 2, "2025-02-28"],
      ]);
      expectRangeErrors(load, [["2023-02-30", 1]]);
    },
  },
});
