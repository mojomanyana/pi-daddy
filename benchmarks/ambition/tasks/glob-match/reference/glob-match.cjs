"use strict";

// One pass with a single remembered star. The worst case is name length times pattern length; it can never
// blow up the way backtracking over every star does. It walks characters, not UTF-16 code units, so `?` matches an
// emoji or any other character outside the Basic Multilingual Plane as one character.
function match(rawPattern, rawName) {
  const pattern = Array.from(rawPattern);
  const name = Array.from(rawName);
  let p = 0;
  let n = 0;
  let star = -1;
  let resume = 0;
  while (n < name.length) {
    if (p < pattern.length && pattern[p] === "*") {
      star = p++;
      resume = n;
    } else if (p < pattern.length && (pattern[p] === "?" || pattern[p] === name[n])) {
      p++;
      n++;
    } else if (star !== -1) {
      p = star + 1;
      n = ++resume;
    } else {
      return false;
    }
  }
  while (p < pattern.length && pattern[p] === "*") p++;
  return p === pattern.length;
}

module.exports = { match };
