"use strict";

/**
 * Lengths as they appear on our plans and in takeoff exports, parsed to metres.
 *
 *   12'  12' 6"  12'6"  12' 6 1/2"  6"  6 1/2"  12ft  12 ft 6 in  6in      feet and inches (exact: 1 in = 25.4 mm)
 *   3.2m  3.2 m  450mm  45cm                                              metric
 *
 * A leading minus sign is allowed. A bare number has no unit and is refused, because a plan that mixes units
 * makes guessing dangerous.
 */
const METRES_PER_INCH = 0.0254;
const METRIC = { mm: 0.001, cm: 0.01, m: 1 };

const IMPERIAL = /^(?:(\d+(?:\.\d+)?)\s*(?:'|ft))?\s*(?:(\d+(?:\.\d+)?)?(?:\s*(\d+)\/(\d+))?\s*(?:"|in))?$/;

function parseLength(text) {
  if (typeof text !== "string") throw new TypeError(`a length must be a string such as 12' 6" or 3.2m`);
  let rest = text.trim();
  let sign = 1;
  if (rest.startsWith("-")) {
    sign = -1;
    rest = rest.slice(1).trim();
  }
  const metric = /^(\d+(?:\.\d+)?)\s*(mm|cm|m)$/.exec(rest);
  if (metric) return sign * Number(metric[1]) * METRIC[metric[2]];
  const imperial = rest === "" ? null : IMPERIAL.exec(rest);
  if (imperial && (imperial[1] || imperial[2] || imperial[3])) {
    const [, feet = "0", inches = "0", numerator, denominator] = imperial;
    if (denominator !== undefined && Number(denominator) === 0) throw new RangeError(`bad fraction in ${text}`);
    const fraction = numerator === undefined ? 0 : Number(numerator) / Number(denominator);
    return sign * (Number(feet) * 12 + Number(inches) + fraction) * METRES_PER_INCH;
  }
  throw new SyntaxError(`cannot read the length ${JSON.stringify(text)}; give a unit, as in 12' 6" or 3.2m`);
}

const SQUARE_METRES_PER_SQUARE_FOOT = (12 * METRES_PER_INCH) ** 2;

module.exports = { parseLength, METRES_PER_INCH, SQUARE_METRES_PER_SQUARE_FOOT };
