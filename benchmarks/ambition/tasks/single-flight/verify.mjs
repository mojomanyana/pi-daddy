/**
 * Frozen verifier for single-flight. The clock is `{ now }` with a time the checks set; `load` returns a promise
 * the check settles by hand, so "in flight" lasts exactly as long as a check wants. maxAgeMs is 1000 throughout.
 * Readings of the request, one per sub-check, with the hand-worked times:
 *
 *   returns-loaded-values               get resolves to what load gave, load is called with the key, and a get
 *                                       while the value is fresh (500 ms later) does not load again.
 *   concurrent-callers-share-one-load   "Callers asking for the same key while its load is in flight share that one
 *                                       load": six gets, one load call, six equal values.
 *   failed-load-is-not-cached           "every caller waiting on it rejects with that same error, and the next get
 *                                       loads again": the same error object, then a second load call.
 *   keys-do-not-block-each-other        "a load for one key never holds up a get for another key": B's load starts
 *                                       and B resolves while A's load is still pending, and A failing leaves B alone.
 *   age-counts-from-when-the-load-finished  "fresh for maxAgeMs counted from when its load finished, and stale from
 *                                       exactly maxAgeMs on". A load asked for at 0 that finishes at 500 is fresh at
 *                                       1499 (no load call) and stale at 1500 (a reload starts). A load that finishes
 *                                       at once at 0 is fresh at 999 and stale at 1000. Only load calls are counted
 *                                       here; what the stale get resolves to is the next sub-check's business.
 *   serves-old-value-during-reload      "The first get of a stale value starts one reload, and that get and every get
 *                                       until the reload finishes resolve to the old value straight away; if the
 *                                       reload fails, keep the old value and let the next get try again". v1 loaded at
 *                                       0; at 1000 and 1100 gets resolve to v1 while one reload is pending; it
 *                                       finishes at 1100 with v2; at 2100 v2 is stale, the reload fails, and the next
 *                                       get still resolves to v2 at once and starts another reload, which gives v3.
 *   invalidate-wins-over-a-load-in-flight "the next get starts a new load rather than joining one already in flight,
 *                                       and the result of a load that was in flight when invalidate was called is
 *                                       never stored (its own callers still get it)".
 *   invalidate-drops-the-value          "invalidate(key) drops the value, so the next get starts a new load".
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

function harness(load) {
  const { createCache } = load("cache.cjs", "createCache");
  assert.equal(typeof createCache, "function", "cache.cjs must export createCache");
  let now = 0;
  const calls = [];
  const loader = (key) => new Promise((resolve, reject) => calls.push({ key, resolve, reject }));
  const cache = createCache({ load: loader, maxAgeMs: 1000, clock: { now: () => now } });
  assert.equal(typeof cache?.get, "function", "createCache must return an object with get()");
  return {
    cache,
    calls,
    at(time) {
      now = time;
    },
    /** get(key), with its outcome recorded as it settles. */
    get(key) {
      const promise = cache.get(key);
      assert.ok(promise && typeof promise.then === "function", "get() must return a promise");
      const outcome = { settled: false };
      promise.then(
        (value) => Object.assign(outcome, { settled: true, value }),
        (error) => Object.assign(outcome, { settled: true, error }),
      );
      return outcome;
    },
  };
}

function expectValue(outcome, value, what) {
  assert.ok(outcome.settled, `${what}: the get has not resolved`);
  assert.ok(!("error" in outcome), `${what}: the get rejected with ${outcome.error?.message ?? outcome.error}`);
  assert.equal(outcome.value, value, what);
}

await runVerifier(import.meta.url, {
  "returns-loaded-values": {
    async run({ load }) {
      const h = harness(load);
      const first = h.get("A");
      await settle();
      assert.equal(h.calls.length, 1, "the first get must call load");
      assert.equal(h.calls[0].key, "A", "load must be called with the key");
      assert.ok(!first.settled, "get must wait for the load");
      h.calls[0].resolve("a1");
      await settle();
      expectValue(first, "a1", "the first get");
      h.at(500);
      const again = h.get("A");
      await settle();
      expectValue(again, "a1", "a get 500 ms later");
      assert.equal(h.calls.length, 1, "a fresh value must not be loaded again");
    },
  },
  "concurrent-callers-share-one-load": {
    async run({ load }) {
      const h = harness(load);
      const gets = [1, 2, 3, 4, 5].map(() => h.get("A"));
      await settle();
      gets.push(h.get("A"));
      await settle();
      assert.equal(h.calls.length, 1, `six gets while one load is in flight called load ${h.calls.length} times`);
      h.calls[0].resolve("shared");
      await settle();
      gets.forEach((outcome, index) => expectValue(outcome, "shared", `get ${index + 1}`));
      const later = h.get("A");
      await settle();
      expectValue(later, "shared", "a get after the shared load");
      assert.equal(h.calls.length, 1);
    },
  },
  "failed-load-is-not-cached": {
    async run({ load }) {
      const h = harness(load);
      const gets = [h.get("A"), h.get("A"), h.get("A")];
      await settle();
      assert.equal(h.calls.length, 1, "three waiting gets share one load");
      const failure = new Error("supplier timed out");
      h.calls[0].reject(failure);
      await settle();
      gets.forEach((outcome, index) => {
        assert.ok(outcome.settled && "error" in outcome, `get ${index + 1} must reject`);
        assert.ok(outcome.error === failure, `get ${index + 1} must reject with the load's own error`);
      });
      const retry = h.get("A");
      await settle();
      assert.equal(h.calls.length, 2, "the get after a failed load must load again");
      h.calls[1].resolve("ok");
      await settle();
      expectValue(retry, "ok", "the get after the failure");
    },
  },
  "keys-do-not-block-each-other": {
    async run({ load }) {
      const h = harness(load);
      const a = h.get("A");
      const b = h.get("B");
      await settle();
      assert.deepEqual(
        h.calls.map((call) => call.key),
        ["A", "B"],
        "B's load must start while A's is in flight",
      );
      h.calls[1].resolve("b1");
      await settle();
      expectValue(b, "b1", "B while A is still loading");
      assert.ok(!a.settled, "A has not loaded yet");
      h.calls[0].reject(new Error("A failed"));
      await settle();
      const bAgain = h.get("B");
      await settle();
      expectValue(bAgain, "b1", "B after A failed");
      assert.equal(h.calls.length, 2, "B is still cached");
    },
  },
  "age-counts-from-when-the-load-finished": {
    async run({ load }) {
      const h = harness(load);
      h.get("A");
      await settle();
      h.at(500);
      h.calls[0].resolve("v1");
      await settle();
      h.at(1499);
      h.get("A");
      await settle();
      assert.equal(h.calls.length, 1, "a value loaded by 500 is still fresh at 1499");
      h.at(1500);
      h.get("A");
      await settle();
      assert.equal(h.calls.length, 2, "a value loaded by 500 is stale at 1500, so a get then must reload it");
      h.calls[1].resolve("v2");
      await settle();

      const quick = harness(load);
      quick.get("B");
      await settle();
      quick.calls[0].resolve("w1");
      await settle();
      quick.at(999);
      quick.get("B");
      await settle();
      assert.equal(quick.calls.length, 1, "a value loaded at 0 is still fresh at 999");
      quick.at(1000);
      quick.get("B");
      await settle();
      assert.equal(quick.calls.length, 2, "a value loaded at 0 is stale from exactly 1000");
      quick.calls[1].resolve("w2");
      await settle();
    },
  },
  "serves-old-value-during-reload": {
    async run({ load }) {
      const h = harness(load);
      h.get("A");
      await settle();
      h.calls[0].resolve("v1");
      await settle();
      h.at(1000);
      const first = h.get("A");
      await settle();
      expectValue(first, "v1", "the first get of a stale value, while its reload is pending");
      assert.equal(h.calls.length, 2, "the first get of a stale value starts a reload");
      h.at(1100);
      const during = [h.get("A"), h.get("A")];
      await settle();
      during.forEach((outcome) => expectValue(outcome, "v1", "a get while the reload is pending"));
      assert.equal(h.calls.length, 2, "gets during the reload must not start another");
      h.calls[1].resolve("v2");
      await settle();
      const after = h.get("A");
      await settle();
      expectValue(after, "v2", "a get after the reload finished");
      assert.equal(h.calls.length, 2);

      h.at(2100);
      const stale = h.get("A");
      await settle();
      expectValue(stale, "v2", "the first get once v2 is stale");
      assert.equal(h.calls.length, 3);
      h.calls[2].reject(new Error("supplier down"));
      await settle();
      const afterFailure = h.get("A");
      await settle();
      expectValue(afterFailure, "v2", "a get after the reload failed keeps the old value");
      assert.equal(h.calls.length, 4, "the next get after a failed reload tries again");
      h.calls[3].resolve("v3");
      await settle();
      const recovered = h.get("A");
      await settle();
      expectValue(recovered, "v3", "a get after the retried reload");
    },
  },
  "invalidate-wins-over-a-load-in-flight": {
    async run({ load }) {
      const h = harness(load);
      const before = h.get("A");
      await settle();
      h.cache.invalidate("A");
      const after = h.get("A");
      await settle();
      assert.equal(h.calls.length, 2, "a get after invalidate must start a new load, not join the old one");
      h.calls[1].resolve("new");
      await settle();
      expectValue(after, "new", "the get after invalidate");
      h.calls[0].resolve("old");
      await settle();
      expectValue(before, "old", "the get before invalidate still gets its own load's result");
      const later = h.get("A");
      await settle();
      expectValue(later, "new", "the old load finishing last must not overwrite the newer value");
      assert.equal(h.calls.length, 2);

      const b = h.get("B");
      await settle();
      h.cache.invalidate("B");
      h.calls[2].resolve("stale-b");
      await settle();
      expectValue(b, "stale-b", "the get before invalidate");
      const bAfter = h.get("B");
      await settle();
      assert.equal(h.calls.length, 4, "a load in flight when invalidate was called must not be stored");
      assert.ok(!bAfter.settled, "the get after invalidate waits for its new load");
      h.calls[3].resolve("fresh-b");
      await settle();
      expectValue(bAfter, "fresh-b", "the get after invalidate");
    },
  },
  "invalidate-drops-the-value": {
    async run({ load }) {
      const h = harness(load);
      h.get("A");
      await settle();
      h.calls[0].resolve("v1");
      await settle();
      h.at(100);
      h.cache.invalidate("A");
      const next = h.get("A");
      await settle();
      assert.equal(h.calls.length, 2, "the get after invalidate must load again");
      h.calls[1].resolve("v2");
      await settle();
      expectValue(next, "v2", "the get after invalidate");
      h.cache.invalidate("never-loaded");
    },
  },
});
