/**
 * Frozen verifier for wall-area. Expected areas were worked out by hand in feet, then squared:
 *   10' x 8' = 80; 12'6" x 8' = 12.5 x 8 = 100; 12' 6" x 8'1.5" = 12.5 x 8.125 = 101.5625 -> 101.56;
 *   3.6m x 2.4m = 8.64 m2 / 0.09290304 = 93.0002 -> 93.00; 10m x 3m = 30 / 0.09290304 = 322.917 -> 322.92
 *   (a 3.28 or 3.2808 shortcut gives 322.75 or 322.90); 4m x 8' = (4 / 0.3048) x 8 = 104.987 -> 104.99;
 *   2m x 8' less a 1m x 4' window = 6.5617 x 8 - 3.2808 x 4 = 52.4934 - 13.1234 = 39.3701 -> 39.37;
 *   12' x 8' less a 36" x 80" door = 96 - 3 x 6.6667 = 76; three 1'1" x 1'1" walls = 3 x 1.17361 = 3.5208 -> 3.52
 *   (rounding each wall first gives 3.51); 14' x 9' less two 3' x 4' windows and a 36" x 80" door = 126 - 24 - 20
 *   = 82. No expected value lies within 0.001 of a rounding boundary.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function subject(load) {
  const { netWallArea } = load("walls.cjs", "netWallArea");
  assert.equal(typeof netWallArea, "function", "walls.cjs must export netWallArea");
  return netWallArea;
}

const wall = (length, height, ...openings) => ({ length, height, openings });
const opening = (width, height) => ({ width, height });

function expectAreas(load, cases) {
  const netWallArea = subject(load);
  for (const [walls, expected] of cases) {
    const actual = netWallArea(walls);
    assert.equal(actual, expected, `netWallArea(${JSON.stringify(walls)}) should be ${expected}, got ${actual}`);
  }
}

function expectRangeErrors(load, cases) {
  const netWallArea = subject(load);
  for (const walls of cases) {
    assert.throws(() => netWallArea(walls), RangeError, `netWallArea(${JSON.stringify(walls)}) must throw a RangeError`);
  }
}

await runVerifier(import.meta.url, {
  "feet-and-inches-are-read": {
    run: ({ load }) =>
      expectAreas(load, [
        [[wall("10'", "8'")], 80],
        [[wall("12'6\"", "8'")], 100],
        [[wall("12' 6\"", "8'1.5\"")], 101.56],
        [[{ length: "10'", height: "8'" }], 80],
        [[], 0],
      ]),
  },
  "metres-are-read-exactly": {
    run: ({ load }) =>
      expectAreas(load, [
        [[wall("3.6m", "2.4m")], 93],
        [[wall("10m", "3m")], 322.92],
        [[wall("4m", "8'")], 104.99],
      ]),
  },
  "openings-are-subtracted": {
    run: ({ load }) =>
      expectAreas(load, [
        [[wall("10'", "8'", opening("3'", "4'"))], 68],
        [[wall("14'", "9'", opening("3'", "4'"), opening("3'", "4'")), wall("10'", "8'")], 182],
        [[wall("2m", "8'", opening("1m", "4'"))], 39.37],
      ]),
  },
  "inches-alone-are-read": {
    run: ({ load }) =>
      expectAreas(load, [
        [[wall("12'", "8'", opening("36\"", "80\""))], 76],
        [[wall("14'", "9'", opening("3'", "4'"), opening("3'", "4'"), opening("36\"", "80\""))], 82],
        [[wall("120\"", "96\"")], 80],
      ]),
  },
  "rounds-once-at-the-end": {
    run: ({ load }) => expectAreas(load, [[[wall("1'1\"", "1'1\""), wall("1'1\"", "1'1\""), wall("1' 1\"", "1' 1\"")], 3.52]]),
  },
  "unreadable-or-non-positive-is-a-rangeerror": {
    run: ({ load }) =>
      expectRangeErrors(load, [
        [wall("0'", "8'")],
        [wall("10'", "0m")],
        [wall("-3'", "8'")],
        [wall("10", "8'")],
        [wall("ten feet", "8'")],
        [wall("", "8'")],
        [wall("5'13\"", "8'")],
        [wall("10'", "8'", opening("0'", "4'"))],
        [wall(10, "8'")],
      ]),
  },
  "opening-larger-than-its-wall-is-a-rangeerror": {
    run: ({ load }) =>
      expectRangeErrors(load, [
        [wall("10'", "8'", opening("11'", "4'"))],
        [wall("10'", "8'", opening("3'", "8'6\""))],
        [wall("2m", "8'", opening("7'", "3'"))],
      ]),
  },
  "openings-wider-together-than-the-wall-is-a-rangeerror": {
    run: ({ load }) =>
      expectRangeErrors(load, [
        [wall("10'", "8'", opening("6'", "4'"), opening("6'", "4'"))],
        [wall("10'", "8'", opening("4'", "3'"), opening("4'", "3'"), opening("3'", "6'8\""))],
        [wall("3m", "8'", opening("5'", "4'"), opening("5'", "4'"))],
      ]),
  },
});
