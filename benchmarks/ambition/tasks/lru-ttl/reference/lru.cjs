"use strict";

/** LRU cache with a fixed time-to-live per entry. A Map keeps insertion order, oldest use first. */
function createCache({ max, ttlMs, now = Date.now } = {}) {
  if (!Number.isInteger(max) || max < 1) throw new TypeError("max must be a whole number of at least 1");
  if (typeof ttlMs !== "number" || !(ttlMs > 0)) throw new TypeError("ttlMs must be a positive number");
  const entries = new Map(); // key -> { value, expiresAt }

  const live = (entry, time) => entry !== undefined && time < entry.expiresAt;

  function purge(time) {
    for (const [key, entry] of entries) if (!live(entry, time)) entries.delete(key);
  }

  return {
    get(key) {
      const time = now();
      const entry = entries.get(key);
      if (!live(entry, time)) {
        entries.delete(key);
        return undefined;
      }
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    has(key) {
      return live(entries.get(key), now());
    },
    set(key, value) {
      const time = now();
      entries.delete(key);
      if (entries.size >= max) purge(time);
      while (entries.size >= max) entries.delete(entries.keys().next().value);
      entries.set(key, { value, expiresAt: time + ttlMs });
      return this;
    },
    delete(key) {
      const existed = live(entries.get(key), now());
      entries.delete(key);
      return existed;
    },
    size() {
      purge(now());
      return entries.size;
    },
  };
}

module.exports = { createCache };
