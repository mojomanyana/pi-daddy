"use strict";

/**
 * A cache in front of a slow `load(key)`. Concurrent gets for the same key share one load; failures are not
 * cached; values expire after `maxAgeMs`.
 */
function createCache({ load, maxAgeMs, clock }) {
  if (typeof load !== "function") throw new TypeError("load must be a function");
  if (typeof maxAgeMs !== "number" || !(maxAgeMs >= 0)) throw new TypeError("maxAgeMs must be a number of ms");
  if (typeof clock?.now !== "function") throw new TypeError("clock must have now()");

  const values = new Map(); // key -> { value, loadedAt }
  const inFlight = new Map(); // key -> promise

  function get(key) {
    const entry = values.get(key);
    if (entry && clock.now() - entry.loadedAt < maxAgeMs) return Promise.resolve(entry.value);
    if (inFlight.has(key)) return inFlight.get(key);
    const loadedAt = clock.now();
    let loading;
    try {
      loading = Promise.resolve(load(key));
    } catch (error) {
      loading = Promise.reject(error);
    }
    const promise = loading.then(
      (value) => {
        values.set(key, { value, loadedAt });
        inFlight.delete(key);
        return value;
      },
      (error) => {
        inFlight.delete(key);
        throw error;
      },
    );
    inFlight.set(key, promise);
    return promise;
  }

  function invalidate(key) {
    values.delete(key);
    inFlight.delete(key);
  }

  return { get, invalidate };
}

module.exports = { createCache };
