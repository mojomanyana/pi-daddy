"use strict";

const { parseLength, SQUARE_METRES_PER_SQUARE_FOOT } = require("./units.cjs");

function readPolygon(points, name) {
  if (!Array.isArray(points)) throw new TypeError(`${name}: expected a list of [x, y] points`);
  const corners = [];
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 2) throw new TypeError(`${name}: every point must be [x, y]`);
    const xy = [parseLength(point[0]), parseLength(point[1])];
    const last = corners.at(-1);
    if (!last || last[0] !== xy[0] || last[1] !== xy[1]) corners.push(xy);
  }
  while (corners.length > 1 && same(corners[0], corners.at(-1))) corners.pop();
  if (corners.length < 3) throw new RangeError(`${name}: needs at least three distinct corners`);
  return corners;
}

function scaleOf(polygons) {
  let size = 0;
  for (const polygon of polygons) for (const [x, y] of polygon) size = Math.max(size, Math.abs(x), Math.abs(y));
  return size || 1;
}

const EPS = 1e-9;
const same = (a, b) => Math.abs(a[0] - b[0]) <= EPS && Math.abs(a[1] - b[1]) <= EPS;
const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const sign = (value, scale) => (Math.abs(value) <= EPS * scale ? 0 : Math.sign(value));

/** True when p lies on segment ab, ends included. */
function onSegment(p, a, b, scale) {
  if (sign(cross(a, b, p), scale) !== 0) return false;
  return (
    Math.min(a[0], b[0]) - EPS <= p[0] &&
    p[0] <= Math.max(a[0], b[0]) + EPS &&
    Math.min(a[1], b[1]) - EPS <= p[1] &&
    p[1] <= Math.max(a[1], b[1]) + EPS
  );
}

/** True when the closed segments ab and cd share any point. */
function touches(a, b, c, d, scale) {
  const d1 = sign(cross(a, b, c), scale);
  const d2 = sign(cross(a, b, d), scale);
  const d3 = sign(cross(c, d, a), scale);
  const d4 = sign(cross(c, d, b), scale);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return (
    onSegment(c, a, b, scale) || onSegment(d, a, b, scale) || onSegment(a, c, d, scale) || onSegment(b, c, d, scale)
  );
}

const edges = (polygon) => polygon.map((point, i) => [point, polygon[(i + 1) % polygon.length]]);

function checkSimple(polygon, name, scale) {
  const list = edges(polygon);
  const n = list.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const [a, b] = list[i];
      const [c, d] = list[j];
      if (j === i + 1 || (i === 0 && j === n - 1)) {
        // Neighbours share one corner; they may not fold back over each other.
        const [shared, x, y] = j === i + 1 ? [b, a, d] : [a, b, c];
        if (onSegment(x, shared, y, scale) || onSegment(y, shared, x, scale)) {
          throw new RangeError(`${name}: crosses or touches itself`);
        }
        continue;
      }
      if (touches(a, b, c, d, scale)) throw new RangeError(`${name}: crosses or touches itself`);
    }
  }
}

function strictlyInside(point, polygon, scale) {
  let inside = false;
  for (const [a, b] of edges(polygon)) {
    if (onSegment(point, a, b, scale)) return false;
    if (a[1] > point[1] !== b[1] > point[1]) {
      const x = a[0] + ((point[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
      if (point[0] < x) inside = !inside;
    }
  }
  return inside;
}

function shoelace(polygon) {
  let twice = 0;
  for (const [a, b] of edges(polygon)) twice += a[0] * b[1] - b[0] * a[1];
  return Math.abs(twice) / 2;
}

/** Floor area in square feet: the outline less its holes. Coordinates are length strings units.cjs reads. */
function floorArea(room) {
  if (!room || typeof room !== "object") throw new TypeError("room must be an object with an outline");
  const outline = readPolygon(room.outline, "outline");
  const holes = (room.holes ?? []).map((points, i) => readPolygon(points, `hole ${i + 1}`));
  const scale = scaleOf([outline, ...holes]) ** 2;
  checkSimple(outline, "outline", scale);
  holes.forEach((hole, i) => {
    const name = `hole ${i + 1}`;
    checkSimple(hole, name, scale);
    for (const point of hole) {
      if (!strictlyInside(point, outline, scale)) throw new RangeError(`${name}: is not completely inside the outline`);
    }
    for (const [a, b] of edges(hole)) {
      for (const [c, d] of edges(outline)) {
        if (touches(a, b, c, d, scale)) throw new RangeError(`${name}: is not completely inside the outline`);
      }
    }
  });
  const squareMetres = shoelace(outline) - holes.reduce((sum, hole) => sum + shoelace(hole), 0);
  return squareMetres / SQUARE_METRES_PER_SQUARE_FOOT;
}

module.exports = { floorArea };
