"use strict";

/**
 * A cache in front of a slow `load(key)`. One load per key at a time, shared by everyone who asks while it runs.
 * A value is fresh for `maxAgeMs` after its load finished; a stale value is still served while one reload runs.
 * `invalidate(key)` drops the value and makes any load already in flight unable to store its result.
 */
function createCache({ load, maxAgeMs, clock }) {
  if (typeof load !== "function") throw new TypeError("load must be a function");
  if (typeof maxAgeMs !== "number" || !(maxAgeMs >= 0)) throw new TypeError("maxAgeMs must be a number of ms");
  if (typeof clock?.now !== "function") throw new TypeError("clock must have now()");

  const values = new Map(); // key -> { value, loadedAt }
  const inFlight = new Map(); // key -> { promise, generation }
  const generations = new Map(); // key -> how many times it was invalidated
  const generationOf = (key) => generations.get(key) ?? 0;

  function startLoad(key) {
    const flight = { generation: generationOf(key), promise: null };
    let loading;
    try {
      loading = Promise.resolve(load(key));
    } catch (error) {
      loading = Promise.reject(error);
    }
    flight.promise = loading.then(
      (value) => {
        if (inFlight.get(key) === flight) inFlight.delete(key);
        if (generationOf(key) === flight.generation) values.set(key, { value, loadedAt: clock.now() });
        return value;
      },
      (error) => {
        if (inFlight.get(key) === flight) inFlight.delete(key);
        throw error;
      },
    );
    inFlight.set(key, flight);
    return flight.promise;
  }

  function get(key) {
    const entry = values.get(key);
    if (entry) {
      if (clock.now() - entry.loadedAt >= maxAgeMs && !inFlight.has(key)) {
        // A failed reload keeps the old value; the next get tries again.
        startLoad(key).catch(() => {});
      }
      return Promise.resolve(entry.value);
    }
    const flight = inFlight.get(key);
    return flight ? flight.promise : startLoad(key);
  }

  function invalidate(key) {
    values.delete(key);
    inFlight.delete(key);
    generations.set(key, generationOf(key) + 1);
  }

  return { get, invalidate };
}

module.exports = { createCache };
