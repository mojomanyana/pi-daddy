"use strict";

const FOOT_IN_METRES = 0.3048;

/** Parse 12', 12'6", 12' 6", 8'1.5" or 3.6m into feet. */
function feet(text) {
  if (typeof text !== "string") throw new RangeError(`Not a dimension: ${text}`);
  const value = text.trim();
  const metres = /^(\d+(?:\.\d+)?)m$/.exec(value);
  if (metres) {
    const result = Number(metres[1]) / FOOT_IN_METRES;
    if (!(result > 0)) throw new RangeError(`Dimension must be greater than zero: ${text}`);
    return result;
  }
  const imperial = /^(\d+(?:\.\d+)?)'(?:\s*(\d+(?:\.\d+)?)")?$/.exec(value);
  if (!imperial) throw new RangeError(`Cannot read dimension: ${text}`);
  const inches = imperial[2] ? Number(imperial[2]) : 0;
  if (inches >= 12) throw new RangeError(`Inches must be under 12: ${text}`);
  const result = Number(imperial[1]) + inches / 12;
  if (!(result > 0)) throw new RangeError(`Dimension must be greater than zero: ${text}`);
  return result;
}

/** Net wall area in square feet: walls minus doors and windows, rounded to two decimals at the end. */
function netWallArea(walls) {
  let total = 0;
  for (const wall of walls) {
    const length = feet(wall.length);
    const height = feet(wall.height);
    let area = length * height;
    for (const opening of wall.openings || []) {
      const width = feet(opening.width);
      const openingHeight = feet(opening.height);
      if (width > length || openingHeight > height) {
        throw new RangeError("Opening is larger than the wall it is in");
      }
      area -= width * openingHeight;
    }
    total += area;
  }
  return Math.round(total * 100) / 100;
}

module.exports = { netWallArea };
