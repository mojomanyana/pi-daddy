"use strict";

/** A cache in front of an async lookup. A value is kept once found; a failure is not kept. */
function createCache(lookup) {
  const values = new Map();

  async function get(key) {
    if (values.has(key)) return values.get(key);
    const value = await lookup(key);
    values.set(key, value);
    return value;
  }

  function clear() {
    values.clear();
  }

  return { get, clear };
}

module.exports = { createCache };
