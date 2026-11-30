"use strict";

const FOOT_IN_METRES = 0.3048;
const NUMBER = "(\\d+(?:\\.\\d+)?)";
const FEET_INCHES = new RegExp(`^${NUMBER}'(?:\\s*${NUMBER}")?$`);
const INCHES = new RegExp(`^${NUMBER}"$`);
const METRES = new RegExp(`^${NUMBER}m$`);

/** A dimension string in feet, or a RangeError naming what could not be read. */
function feet(text, what) {
  if (typeof text !== "string") throw new RangeError(`${what} must be a string such as 12'6" or 3.6m`);
  const value = text.trim();
  let result;
  let match;
  if ((match = FEET_INCHES.exec(value))) {
    const inches = match[2] === undefined ? 0 : Number(match[2]);
    if (inches >= 12) throw new RangeError(`${what} ${text}: inches must be under 12 when feet are given`);
    result = Number(match[1]) + inches / 12;
  } else if ((match = INCHES.exec(value))) {
    result = Number(match[1]) / 12;
  } else if ((match = METRES.exec(value))) {
    result = Number(match[1]) / FOOT_IN_METRES;
  } else {
    throw new RangeError(`${what} ${JSON.stringify(text)} is not a dimension such as 12'6", 36" or 3.6m`);
  }
  if (!(result > 0)) throw new RangeError(`${what} ${text} must be greater than zero`);
  return result;
}

/** Total wall area minus openings, in square feet, rounded once to two decimals. */
function netWallArea(walls) {
  if (!Array.isArray(walls)) throw new RangeError("walls must be an array");
  let total = 0;
  walls.forEach((wall, index) => {
    const label = `wall ${index + 1}`;
    const length = feet(wall.length, `${label} length`);
    const height = feet(wall.height, `${label} height`);
    let area = length * height;
    let widths = 0;
    (wall.openings ?? []).forEach((opening, n) => {
      const name = `${label} opening ${n + 1}`;
      const width = feet(opening.width, `${name} width`);
      const tall = feet(opening.height, `${name} height`);
      if (width > length) throw new RangeError(`${name} is wider than its wall`);
      if (tall > height) throw new RangeError(`${name} is taller than its wall`);
      widths += width;
      area -= width * tall;
    });
    if (widths > length + 1e-9) throw new RangeError(`${label}: its openings are wider together than the wall`);
    total += area;
  });
  return Math.round(total * 100) / 100;
}

module.exports = { netWallArea };
