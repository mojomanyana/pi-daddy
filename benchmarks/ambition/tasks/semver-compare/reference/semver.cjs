"use strict";

const NUM = "0|[1-9]\\d*";
const PART = `(?:${NUM}|\\d*[A-Za-z-][0-9A-Za-z-]*)`;
const PATTERN = new RegExp(
  `^(${NUM})\\.(${NUM})\\.(${NUM})(?:-(${PART}(?:\\.${PART})*))?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$`,
);

function parse(version) {
  const match = typeof version === "string" ? PATTERN.exec(version) : null;
  if (!match) throw new TypeError(`Not a valid SemVer 2.0.0 version: ${String(version)}`);
  return {
    core: [BigInt(match[1]), BigInt(match[2]), BigInt(match[3])],
    pre: match[4] === undefined ? [] : match[4].split("."),
  };
}

const sign = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
const isNumeric = (part) => /^\d+$/.test(part);

function comparePart(x, y) {
  const nx = isNumeric(x);
  const ny = isNumeric(y);
  if (nx && ny) return sign(BigInt(x), BigInt(y));
  if (nx) return -1;
  if (ny) return 1;
  return sign(x, y);
}

function compare(a, b) {
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i++) {
    const result = sign(left.core[i], right.core[i]);
    if (result) return result;
  }
  // No pre-release outranks any pre-release of the same version.
  if (!left.pre.length || !right.pre.length) return sign(right.pre.length, left.pre.length);
  for (let i = 0; i < Math.min(left.pre.length, right.pre.length); i++) {
    const result = comparePart(left.pre[i], right.pre[i]);
    if (result) return result;
  }
  return sign(left.pre.length, right.pre.length);
}

module.exports = { compare };
