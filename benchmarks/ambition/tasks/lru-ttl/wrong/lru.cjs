"use strict";

/** LRU cache with a time-to-live. A Map keeps insertion order, so the first key is the least recently used. */
function createCache({ max, ttlMs, now = Date.now } = {}) {
  const entries = new Map(); // key -> { value, expiresAt }

  const expired = (entry) => now() >= entry.expiresAt;

  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (expired(entry)) {
        entries.delete(key);
        return undefined;
      }
      // Move to the back: most recently used.
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    has(key) {
      const entry = entries.get(key);
      return entry !== undefined && !expired(entry);
    },
    set(key, value) {
      entries.delete(key);
      if (entries.size >= max) entries.delete(entries.keys().next().value);
      entries.set(key, { value, expiresAt: now() + ttlMs });
      return this;
    },
    delete(key) {
      return entries.delete(key);
    },
    size() {
      return entries.size;
    },
  };
}

module.exports = { createCache };
