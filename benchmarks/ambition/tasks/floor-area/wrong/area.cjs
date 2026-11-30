"use strict";

const { parseLength, SQUARE_METRES_PER_SQUARE_FOOT } = require("./units.cjs");

function readPolygon(points, name) {
  if (!Array.isArray(points)) throw new TypeError(`${name}: expected a list of [x, y] points`);
  const corners = points.map((point) => {
    if (!Array.isArray(point) || point.length !== 2) throw new TypeError(`${name}: every point must be [x, y]`);
    return [parseLength(point[0]), parseLength(point[1])];
  });
  const first = corners[0];
  const last = corners.at(-1);
  if (corners.length > 1 && first[0] === last[0] && first[1] === last[1]) corners.pop();
  if (corners.length < 3) throw new RangeError(`${name}: needs at least three corners`);
  return corners;
}

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

function segmentsCross(a, b, c, d) {
  return (
    Math.sign(cross(a, b, c)) * Math.sign(cross(a, b, d)) < 0 &&
    Math.sign(cross(c, d, a)) * Math.sign(cross(c, d, b)) < 0
  );
}

function checkSimple(polygon, name) {
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // neighbours
      const [a, b] = [polygon[i], polygon[(i + 1) % n]];
      const [c, d] = [polygon[j], polygon[(j + 1) % n]];
      if (segmentsCross(a, b, c, d)) throw new RangeError(`${name}: crosses itself`);
    }
  }
}

function shoelace(polygon) {
  let twice = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [x1, y1] = polygon[i];
    const [x2, y2] = polygon[(i + 1) % polygon.length];
    twice += x1 * y2 - x2 * y1;
  }
  return Math.abs(twice) / 2;
}

/** Floor area in square feet: the outline less its holes. Coordinates are length strings units.cjs reads. */
function floorArea(room) {
  if (!room || typeof room !== "object") throw new TypeError("room must be an object with an outline");
  const outline = readPolygon(room.outline, "outline");
  checkSimple(outline, "outline");
  const holes = (room.holes ?? []).map((points, i) => {
    const hole = readPolygon(points, `hole ${i + 1}`);
    checkSimple(hole, `hole ${i + 1}`);
    return hole;
  });
  const squareMetres = shoelace(outline) - holes.reduce((sum, hole) => sum + shoelace(hole), 0);
  return squareMetres / SQUARE_METRES_PER_SQUARE_FOOT;
}

module.exports = { floorArea };
