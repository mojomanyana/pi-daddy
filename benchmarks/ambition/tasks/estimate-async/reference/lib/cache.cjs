"use strict";

/**
 * A cache in front of an async lookup. Requests for a key that is already being looked up share that lookup.
 * A value is kept once found; a failure reaches everyone waiting and is then forgotten.
 */
function createCache(lookup) {
  const values = new Map();
  const waiting = new Map();

  async function get(key) {
    if (values.has(key)) return values.get(key);
    if (!waiting.has(key)) {
      const pending = (async () => {
        try {
          const value = await lookup(key);
          values.set(key, value);
          return value;
        } finally {
          waiting.delete(key);
        }
      })();
      waiting.set(key, pending);
    }
    return waiting.get(key);
  }

  function clear() {
    values.clear();
  }

  return { get, clear };
}

module.exports = { createCache };
