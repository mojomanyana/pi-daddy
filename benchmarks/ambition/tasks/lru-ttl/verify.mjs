/**
 * Frozen verifier for lru-ttl. Every scenario runs on a fake clock the check advances by hand, so nothing waits.
 * The expected contents after each step were traced by hand from the request: recency order changes on set and
 * get only; an entry set at t lives while now < t + ttlMs; on a full set, expired entries go before the least
 * recently used live one.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function cacheWith(load, max, ttlMs) {
  const { createCache } = load("lru.cjs", "createCache");
  assert.equal(typeof createCache, "function", "lru.cjs must export createCache");
  const clock = { time: 1000 };
  const cache = createCache({ max, ttlMs, now: () => clock.time });
  return { cache, clock };
}

/** Which of `keys` the cache still holds, read with has() so the reading itself changes nothing. */
const held = (cache, keys) => keys.filter((key) => cache.has(key));

await runVerifier(import.meta.url, {
  "stores-and-returns-values": {
    run: ({ load }) => {
      const { cache } = cacheWith(load, 3, 10_000);
      assert.equal(cache.get("missing"), undefined, "a missing key gives undefined");
      assert.equal(cache.has("missing"), false, "has() of a missing key is false");
      cache.set("a", 1);
      cache.set("b", { body: "two" });
      assert.equal(cache.get("a"), 1);
      assert.deepEqual(cache.get("b"), { body: "two" });
      assert.equal(cache.size(), 2, "two entries were set");
      cache.delete("a");
      assert.equal(cache.get("a"), undefined, "a deleted key gives undefined");
      assert.equal(cache.size(), 1, "delete removes the entry");
    },
  },
  "evicts-the-least-recently-used": {
    run: ({ load }) => {
      const { cache, clock } = cacheWith(load, 2, 10_000);
      cache.set("a", 1);
      clock.time += 1;
      cache.set("b", 2);
      clock.time += 1;
      cache.set("c", 3);
      assert.deepEqual(held(cache, ["a", "b", "c"]), ["b", "c"], "a third key into a cache of 2 evicts the oldest");
      assert.equal(cache.size(), 2, "the cache never holds more than max");
    },
  },
  "get-is-a-use-and-has-is-not": {
    run: ({ load }) => {
      const first = cacheWith(load, 2, 10_000);
      first.cache.set("a", 1);
      first.cache.set("b", 2);
      assert.equal(first.cache.get("a"), 1);
      first.cache.set("c", 3);
      assert.deepEqual(held(first.cache, ["a", "b", "c"]), ["a", "c"], "after get(a), b is the least recently used");
      const second = cacheWith(load, 2, 10_000);
      second.cache.set("a", 1);
      second.cache.set("b", 2);
      assert.equal(second.cache.has("a"), true);
      second.cache.set("c", 3);
      assert.deepEqual(held(second.cache, ["a", "b", "c"]), ["b", "c"], "has(a) must not count as a use");
    },
  },
  "entries-expire-after-ttl": {
    run: ({ load }) => {
      const { cache, clock } = cacheWith(load, 5, 100);
      cache.set("a", 1);
      clock.time += 99;
      assert.equal(cache.has("a"), true, "at t + ttlMs - 1 the entry is still there");
      assert.equal(cache.get("a"), 1, "at t + ttlMs - 1 get still returns the value");
      clock.time += 1;
      assert.equal(cache.has("a"), false, "at t + ttlMs the entry is gone");
      assert.equal(cache.get("a"), undefined, "at t + ttlMs get gives undefined");
    },
  },
  "reading-does-not-extend-expiry": {
    run: ({ load }) => {
      const { cache, clock } = cacheWith(load, 5, 100);
      cache.set("a", 1);
      for (let step = 0; step < 4; step++) {
        clock.time += 20;
        assert.equal(cache.get("a"), 1);
      }
      clock.time += 20;
      assert.equal(cache.get("a"), undefined, "an entry read every 20 ms still expires 100 ms after it was set");
    },
  },
  "setting-again-replaces-and-restarts-expiry": {
    run: ({ load }) => {
      const { cache, clock } = cacheWith(load, 2, 100);
      cache.set("a", 1);
      cache.set("b", 2);
      clock.time += 60;
      cache.set("a", "one");
      assert.equal(cache.size(), 2, "setting an existing key does not add an entry");
      cache.set("c", 3);
      assert.deepEqual(held(cache, ["a", "b", "c"]), ["a", "c"], "setting a again made it the most recent");
      clock.time += 60;
      assert.equal(cache.get("a"), "one", "setting a again restarted its expiry and replaced its value");
      clock.time += 40;
      assert.equal(cache.get("a"), undefined, "a expires ttlMs after its last set");
    },
  },
  "expired-entries-give-up-their-slot-first": {
    run: ({ load }) => {
      const { cache, clock } = cacheWith(load, 2, 100);
      cache.set("a", 1); // t = 1000, expires 1100
      clock.time = 1010;
      cache.set("b", 2); // expires 1110
      clock.time = 1020;
      assert.equal(cache.get("a"), 1); // a is now the most recently used; b is the least
      clock.time = 1105; // a has expired, b is live
      cache.set("c", 3);
      assert.equal(cache.get("b"), 2, "the expired entry a must make room, not the live entry b");
      assert.equal(cache.get("c"), 3);
      const full = cacheWith(load, 3, 100);
      full.cache.set("x", 1);
      full.clock.time += 50;
      full.cache.set("y", 2);
      full.cache.set("z", 3);
      full.cache.get("x");
      full.clock.time += 60; // x expired, y and z live
      full.cache.set("w", 4);
      assert.deepEqual(held(full.cache, ["x", "y", "z", "w"]), ["y", "z", "w"], "only the expired x makes room");
    },
  },
  "size-counts-live-entries-only": {
    run: ({ load }) => {
      const { cache, clock } = cacheWith(load, 5, 100);
      cache.set("a", 1);
      clock.time += 50;
      cache.set("b", 2);
      cache.set("c", 3);
      assert.equal(cache.size(), 3);
      clock.time += 50; // a expired without anyone reading it
      assert.equal(cache.size(), 2, "an expired entry nobody read is not counted");
      clock.time += 50;
      assert.equal(cache.size(), 0, "every entry has expired");
    },
  },
});
