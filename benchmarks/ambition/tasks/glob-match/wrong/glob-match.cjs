"use strict";

// Translate the pattern into an anchored regular expression: escape everything, then switch * and ? back on.
function match(pattern, name) {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const source = escaped.replace(/\\\*/g, ".*").replace(/\\\?/g, ".");
  return new RegExp(`^${source}$`, "u").test(name);
}

module.exports = { match };
