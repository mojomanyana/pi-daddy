/**
 * Frozen verifier for floor-area. Expected areas were worked out by hand in feet: every shape is a rectangle,
 * an L or a right triangle whose sides are whole or simple fractional feet once its lengths are converted
 * (1 in = 25.4 mm exactly, so 3.048m is 10' and 2.4384m is 8'). The two metric-only figures are square metres
 * divided by 0.3048², written out as that expression. The rejected shapes were drawn on squared paper; each is
 * named below by what is wrong with it. An error must name the problem shape as the request says.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

const SQFT_PER_SQM = 1 / 0.3048 ** 2;
const ft = (value) => `${value}'`;
const pts = (...pairs) => pairs.map(([x, y]) => [ft(x), ft(y)]);

function floorAreaOf(load) {
  const { floorArea } = load("area.cjs", "floorArea");
  assert.equal(typeof floorArea, "function", "area.cjs must export floorArea");
  return floorArea;
}

function expectArea(floorArea, room, expected, label) {
  let actual;
  try {
    actual = floorArea(room);
  } catch (error) {
    assert.fail(`${label}: threw ${error?.message}`);
  }
  assert.equal(typeof actual, "number", `${label}: must return a number`);
  assert.ok(Math.abs(actual - expected) <= 1e-6 * Math.max(1, expected), `${label}: expected ${expected} sq ft, got ${actual}`);
}

/** `shape` is "outline" or "hole N"; the message must name that shape and, for the outline, no hole. */
function expectRejected(floorArea, room, shape, label) {
  let error;
  try {
    const result = floorArea(room);
    assert.fail(`${label}: must throw, returned ${result}`);
  } catch (caught) {
    if (caught?.code === "ERR_ASSERTION") throw caught;
    error = caught;
  }
  const message = String(error?.message ?? error);
  const named = shape === "outline" ? /\boutline\b/i.test(message) && !/\bhole \d/i.test(message) : new RegExp(`\\b${shape}\\b`, "i").test(message);
  assert.ok(named, `${label}: the error must name ${shape}; it said ${JSON.stringify(message)}`);
}

const TEN_SQUARE = pts([0, 0], [10, 0], [10, 10], [0, 10]);
/** The great room from plans/lot-14-ground.json: 24.5 x 18 plus 12 x 8.25 = 540 sq ft. */
const L_SHAPE = [["0'", "0'"], [`24' 6"`, "0'"], [`24' 6"`, "18'"], ["12'", "18'"], ["12'", `26' 3"`], ["0'", `26' 3"`]];

await runVerifier(import.meta.url, {
  "rectangles-in-each-unit": {
    run({ load }) {
      const floorArea = floorAreaOf(load);
      expectArea(floorArea, { outline: [["0'", "0'"], [`12' 6"`, "0'"], [`12' 6"`, "10'"], ["0'", "10'"]] }, 125, "12' 6\" x 10'");
      expectArea(floorArea, { outline: [["0in", "0in"], [`30"`, "0in"], [`30"`, `48"`], ["0in", `48"`]] }, 10, "30\" x 48\"");
      expectArea(floorArea, { outline: [["0m", "0m"], ["4m", "0m"], ["4m", "3m"], ["0m", "3m"]] }, 12 * SQFT_PER_SQM, "4m x 3m");
      expectArea(floorArea, { outline: [["0mm", "0mm"], ["2500mm", "0mm"], ["2500mm", "400cm"], ["0mm", "400cm"]], holes: [] }, 10 * SQFT_PER_SQM, "2500mm x 400cm");
    },
  },
  "mixed-units-in-one-room": {
    run({ load }) {
      const floorArea = floorAreaOf(load);
      expectArea(floorArea, { outline: [["0m", "0'"], ["3.048m", "0'"], [`120"`, "2.4384m"], ["0mm", "96in"]] }, 80, "10' x 8' given in four units");
      expectArea(floorArea, { outline: [["0'", "0'"], [`6' 6 1/2"`, "0mm"], ["0cm", "4ft"]] }, (0.5 * 4 * 78.5) / 12, "right triangle 6' 6 1/2\" by 4'");
      expectArea(floorArea, { outline: [["-5'", "-1.524m"], ["5'", "-60in"], ["5'", "5'"], ["-5'", `5' 0"`]] }, 100, "10' square around the origin");
    },
  },
  "either-direction-and-closing-point": {
    run({ load }) {
      const floorArea = floorAreaOf(load);
      expectArea(floorArea, { outline: L_SHAPE }, 540, "L-shaped great room");
      expectArea(floorArea, { outline: L_SHAPE.slice().reverse() }, 540, "the same room listed clockwise");
      expectArea(floorArea, { outline: [...L_SHAPE, L_SHAPE[0]] }, 540, "the same room with the first point repeated at the end");
      const midWall = [L_SHAPE[0], ["10'", "0'"], ...L_SHAPE.slice(1)];
      expectArea(floorArea, { outline: midWall }, 540, "the same room with an extra point part way along a straight wall");
    },
  },
  "holes-are-subtracted": {
    run({ load }) {
      const floorArea = floorAreaOf(load);
      const stair = pts([2, 20], [6, 20], [6, 24], [2, 24]);
      expectArea(floorArea, { outline: L_SHAPE, holes: [stair] }, 524, "great room less a 4' x 4' stair opening");
      const chase = [["16'", "4'"], ["16'", "2.2192m"], ["5.8768m", "2.2192m"], ["5.8768m", "4'"]];
      expectArea(floorArea, { outline: L_SHAPE, holes: [stair, chase] }, 524 - SQFT_PER_SQM, "and less a 1m x 1m chase listed clockwise");
      expectArea(floorArea, { outline: TEN_SQUARE, holes: [[...pts([1, 1], [3, 1], [3, 2]), ["1'", "1'"]]] }, 99, "a triangular hole with its first point repeated");
    },
  },
  "rejects-too-few-corners": {
    run({ load }) {
      const floorArea = floorAreaOf(load);
      expectRejected(floorArea, { outline: pts([0, 0], [10, 0]) }, "outline", "an outline of two points");
      expectRejected(floorArea, { outline: pts([0, 0], [10, 0], [0, 0]) }, "outline", "two corners, the first repeated at the end");
      expectRejected(floorArea, { outline: TEN_SQUARE, holes: [pts([2, 2], [4, 2], [4, 4], [2, 4]), pts([5, 5], [5, 5], [6, 6], [5, 5])] }, "hole 2", "a hole of two distinct corners, one listed three times");
    },
  },
  "rejects-crossing-shapes": {
    run({ load }) {
      const floorArea = floorAreaOf(load);
      expectRejected(floorArea, { outline: pts([0, 0], [10, 10], [10, 0], [0, 10]) }, "outline", "a bow-tie outline");
      expectRejected(floorArea, { outline: TEN_SQUARE, holes: [pts([2, 2], [4, 4], [4, 2], [2, 4])] }, "hole 1", "a bow-tie hole");
      expectRejected(floorArea, { outline: TEN_SQUARE, holes: [pts([1, 1], [2, 1], [2, 2], [1, 2]), pts([4, 4], [8, 4], [5, 8], [5, 3])] }, "hole 2", "a second hole whose third edge crosses its first");
    },
  },
  "rejects-shapes-that-touch-themselves": {
    run({ load }) {
      const floorArea = floorAreaOf(load);
      expectRejected(floorArea, { outline: pts([0, 0], [20, 0], [20, 10], [10, 0], [0, 10]) }, "outline", "an outline with a corner resting on its own bottom wall");
      expectRejected(floorArea, { outline: pts([0, 0], [10, 0], [5, 5], [10, 10], [0, 10], [5, 5]) }, "outline", "a figure of eight pinched at one corner it visits twice");
      expectRejected(floorArea, { outline: pts([0, 0], [10, 0], [5, 0]) }, "outline", "three corners in a straight line");
      expectRejected(floorArea, { outline: TEN_SQUARE, holes: [pts([2, 2], [6, 2], [4, 2], [4, 5])] }, "hole 1", "a hole whose edge doubles back along the one before it");
    },
  },
  "rejects-holes-not-inside-the-outline": {
    run({ load }) {
      const floorArea = floorAreaOf(load);
      expectRejected(floorArea, { outline: TEN_SQUARE, holes: [pts([12, 2], [14, 2], [14, 4], [12, 4])] }, "hole 1", "a hole beside the room");
      expectRejected(floorArea, { outline: TEN_SQUARE, holes: [pts([8, 2], [12, 2], [12, 4], [8, 4])] }, "hole 1", "a hole across the right-hand wall");
      expectRejected(floorArea, { outline: TEN_SQUARE, holes: [pts([-1, -1], [11, -1], [11, 11], [-1, 11])] }, "hole 1", "a hole larger than the room");
      const stair = pts([2, 20], [6, 20], [6, 24], [2, 24]);
      expectRejected(floorArea, { outline: L_SHAPE, holes: [stair, pts([14, 20], [16, 20], [16, 22], [14, 22])] }, "hole 2", "a hole in the notch of the L, inside its bounding box");
      expectRejected(floorArea, { outline: L_SHAPE, holes: [pts([11, 25], [11, 17], [23, 17])] }, "hole 1", "a hole whose corners are all in the room but whose long edge cuts across the notch");
    },
  },
});
