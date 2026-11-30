"use strict";

const PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function parse(version) {
  const match = typeof version === "string" ? PATTERN.exec(version) : null;
  if (!match) throw new TypeError(`Not a valid SemVer 2.0.0 version: ${String(version)}`);
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), pre: match[4] ?? "" };
}

const sign = (x, y) => (x < y ? -1 : x > y ? 1 : 0);

function compare(a, b) {
  const left = parse(a);
  const right = parse(b);
  for (const key of ["major", "minor", "patch"]) {
    const result = sign(left[key], right[key]);
    if (result) return result;
  }
  // A version without a pre-release outranks one with it.
  if (!left.pre && right.pre) return 1;
  if (left.pre && !right.pre) return -1;
  return sign(left.pre, right.pre);
}

module.exports = { compare };
