"use strict";

/**
 * A cache in front of a callback lookup. Requests for a key that is already being looked up wait for that
 * lookup instead of starting another. A value is kept once found; a failure is handed to everyone waiting and
 * then forgotten, so the next request for that key tries again.
 */
function createCache(lookup) {
  const values = new Map();
  const waiting = new Map();

  function get(key, callback) {
    if (values.has(key)) {
      const value = values.get(key);
      process.nextTick(() => callback(null, value));
      return;
    }
    if (waiting.has(key)) {
      waiting.get(key).push(callback);
      return;
    }
    waiting.set(key, [callback]);
    lookup(key, (error, value) => {
      const callbacks = waiting.get(key);
      waiting.delete(key);
      if (!error) values.set(key, value);
      for (const done of callbacks) done(error || null, error ? undefined : value);
    });
  }

  function clear() {
    values.clear();
  }

  return { get, clear };
}

module.exports = { createCache };
