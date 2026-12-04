/** Frozen verifier for retry. No check waits on a real clock except the one that asks whether the default does. */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function subject(load) {
  const { retry } = load("retry.cjs", "retry");
  assert.equal(typeof retry, "function", "retry.cjs must export retry");
  return retry;
}

/** A function that fails with each given error in turn and then returns `value`, counting its calls. */
function flaky(errors, value = "uploaded") {
  const state = { calls: 0, sleeps: [], log: [] };
  state.fn = () => {
    state.log.push("call");
    const error = errors[state.calls++];
    return error ? Promise.reject(error) : Promise.resolve(value);
  };
  state.sleep = (ms) => {
    state.sleeps.push(ms);
    state.log.push("sleep starts");
    return new Promise((resolve) =>
      setImmediate(() => {
        state.log.push("sleep ends");
        resolve();
      }),
    );
  };
  return state;
}

/** Settle a call that may reject or, against the request, throw; report which and with what. */
async function settle(start) {
  try {
    return { resolved: await start() };
  } catch (error) {
    return { rejected: error };
  }
}

const failures = (count) => Array.from({ length: count }, (_, index) => new Error(`upload failed ${index + 1}`));

await runVerifier(import.meta.url, {
  "resolves-with-the-first-success": {
    async run({ load }) {
      const retry = subject(load);
      const twice = flaky(failures(2));
      assert.equal(await retry(twice.fn, { attempts: 5, delayMs: 100, sleep: twice.sleep }), "uploaded");
      assert.equal(twice.calls, 3, "two failures then a success must take exactly 3 calls");
      const atOnce = flaky([]);
      assert.equal(await retry(atOnce.fn, { attempts: 5, delayMs: 100, sleep: atOnce.sleep }), "uploaded");
      assert.equal(atOnce.calls, 1, "a first success must not be followed by another call");
      assert.deepEqual(atOnce.sleeps, [], "a first success must not wait");
    },
  },
  "stops-after-attempts-calls-in-total": {
    async run({ load }) {
      const retry = subject(load);
      const three = flaky(failures(10));
      const outcome = await settle(() => retry(three.fn, { attempts: 3, delayMs: 100, sleep: three.sleep }));
      assert.ok("rejected" in outcome, "three failed attempts out of three must reject");
      assert.equal(three.calls, 3, "attempts: 3 means 3 calls in total");
      const one = flaky(failures(10));
      await settle(() => retry(one.fn, { attempts: 1, delayMs: 100, sleep: one.sleep }));
      assert.equal(one.calls, 1, "attempts: 1 means a single call");
    },
  },
  "rejects-with-the-last-error-itself": {
    async run({ load }) {
      const retry = subject(load);
      const errors = failures(3);
      const state = flaky(errors);
      const outcome = await settle(() => retry(state.fn, { attempts: 3, delayMs: 100, sleep: state.sleep }));
      assert.ok("rejected" in outcome, "three failed attempts out of three must reject");
      assert.ok(outcome.rejected === errors[2], "the rejection must be the last attempt's error object itself");
    },
  },
  "waits-between-attempts-and-doubles": {
    async run({ load }) {
      const retry = subject(load);
      const all = flaky(failures(10));
      await settle(() => retry(all.fn, { attempts: 4, delayMs: 100, sleep: all.sleep }));
      assert.deepEqual(all.sleeps, [100, 200, 400], "four failed attempts wait 100, 200, 400 and not after the last");
      const expected = ["call", "sleep starts", "sleep ends", "call", "sleep starts", "sleep ends", "call"];
      assert.deepEqual(all.log.slice(0, 7), expected, "each wait must finish before the next attempt starts");
      const second = flaky(failures(1));
      await retry(second.fn, { attempts: 4, delayMs: 100, sleep: second.sleep });
      assert.deepEqual(second.sleeps, [100], "one failure then a success waits once");
    },
  },
  "non-retryable-error-stops-at-once": {
    async run({ load }) {
      const retry = subject(load);
      const fatal = Object.assign(new Error("file too large"), { retryable: false });
      const first = flaky([fatal]);
      const outcome = await settle(() => retry(first.fn, { attempts: 5, delayMs: 100, sleep: first.sleep }));
      assert.ok(outcome.rejected === fatal, "a non-retryable error must be rejected as it is");
      assert.equal(first.calls, 1, "a non-retryable error must not be retried");
      assert.deepEqual(first.sleeps, [], "a non-retryable error must not be followed by a wait");
      const later = flaky([new Error("upload failed"), fatal]);
      const second = await settle(() => retry(later.fn, { attempts: 5, delayMs: 100, sleep: later.sleep }));
      assert.ok(second.rejected === fatal, "a non-retryable error on a later attempt must be rejected as it is");
      assert.equal(later.calls, 2, "retries must stop at the non-retryable error");
    },
  },
  "a-thrown-error-counts-as-a-failed-attempt": {
    async run({ load }) {
      const retry = subject(load);
      let calls = 0;
      const sleeps = [];
      const fn = () => {
        if (++calls === 1) throw new Error("thrown, not rejected");
        return "plain value";
      };
      const sleep = async (ms) => void sleeps.push(ms);
      const outcome = await settle(() => retry(fn, { attempts: 3, delayMs: 100, sleep }));
      assert.equal(outcome.resolved, "plain value", "a throw on the first attempt must be retried like a rejection");
      assert.equal(calls, 2, "a throw then a plain return value takes 2 calls");
      assert.deepEqual(sleeps, [100], "a throw is followed by the same wait as a rejection");
    },
  },
  "invalid-attempts-is-a-typeerror-before-any-call": {
    async run({ load }) {
      const retry = subject(load);
      for (const attempts of [0, -1, 2.5]) {
        const state = flaky([]);
        const outcome = await settle(async () => retry(state.fn, { attempts, delayMs: 100, sleep: state.sleep }));
        assert.ok(outcome.rejected instanceof TypeError, `attempts: ${attempts} must be refused with a TypeError`);
        assert.equal(state.calls, 0, `attempts: ${attempts} must be refused without calling fn`);
      }
    },
  },
  "waits-for-real-when-no-sleep-is-given": {
    async run({ load }) {
      const retry = subject(load);
      const state = flaky(failures(1));
      const started = performance.now();
      assert.equal(await retry(state.fn, { attempts: 2, delayMs: 40 }), "uploaded");
      const waited = performance.now() - started;
      assert.equal(state.calls, 2, "one failure then a success takes 2 calls");
      assert.ok(
        waited >= 30,
        `without a sleep option the 40 ms delay must really pass; only ${Math.round(waited)} ms did`,
      );
    },
  },
});
