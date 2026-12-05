/**
 * Frozen verifier for fair-limiter. Time is a fake clock driven by the checks, so nothing depends on real
 * timing. Expected start times were worked out by hand from the request's rule: a job may start at time t
 * when fewer than `limit` jobs started in (t - windowMs, t] and fewer than `concurrency` are running, and it
 * starts at the first such moment. Turn-taking is checked as the request states it, a customer can be held
 * up for at most one turn of another, not as one exact order.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function fakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    now: () => now,
    setTimeout(fn, ms = 0) {
      const id = nextId++;
      timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    settle,
    async advanceTo(until) {
      await settle();
      for (;;) {
        let due;
        for (const [id, timer] of timers) if (timer.at <= until && (!due || timer.at < due[1].at)) due = [id, timer];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
        await settle();
      }
      now = until;
      await settle();
    },
  };
}

/** A limiter on a fake clock, with jobs that record when they start and settle only when told to. */
function harness(load, options) {
  const { createLimiter } = load("limiter.cjs", "createLimiter");
  assert.equal(typeof createLimiter, "function", "limiter.cjs must export createLimiter");
  const clock = fakeClock();
  const limiter = createLimiter({ ...options, clock });
  assert.equal(typeof limiter?.run, "function", "createLimiter must return an object with run()");
  const log = { starts: [], running: 0, maxRunning: 0 };
  const jobs = {};
  function add(key, name, { signal, autoFinish = false, finishAfter } = {}) {
    const job = { name, called: false };
    const fn = (given) => {
      job.called = true;
      job.signal = given;
      job.startedAt = clock.now();
      log.starts.push(name);
      log.running++;
      log.maxRunning = Math.max(log.maxRunning, log.running);
      return new Promise((resolve, reject) => {
        const done = (settleWith) => (value) => {
          log.running--;
          settleWith(value);
        };
        job.finish = done(resolve);
        job.fail = done(reject);
        if (autoFinish) job.finish(name);
        if (finishAfter !== undefined) clock.setTimeout(() => job.finish(name), finishAfter);
      });
    };
    const promise = limiter.run(key, fn, signal ? { signal } : undefined);
    assert.ok(promise && typeof promise.then === "function", "run() must return a promise");
    job.outcome = { settled: false };
    promise.then(
      (value) => Object.assign(job.outcome, { settled: true, value }),
      (error) => Object.assign(job.outcome, { settled: true, error }),
    );
    jobs[name] = job;
    return job;
  }
  return { clock, limiter, add, jobs, log };
}

const BIG = 1_000_000;

await runVerifier(import.meta.url, {
  "returns-what-fn-returns": {
    async run({ load }) {
      const { createLimiter } = load("limiter.cjs", "createLimiter");
      const clock = fakeClock();
      const limiter = createLimiter({ concurrency: 2, limit: BIG, windowMs: 1000, clock });
      let given;
      assert.equal(await limiter.run("a", async (signal) => ((given = signal), 42)), 42);
      assert.ok(given instanceof AbortSignal, "fn must be called with an AbortSignal");
      assert.equal(await limiter.run("a", () => "plain value"), "plain value");
      const failure = new Error("portal said 500");
      await assert.rejects(limiter.run("b", async () => Promise.reject(failure)), (error) => error === failure);
      const thrown = new Error("thrown at once");
      await assert.rejects(limiter.run("b", () => { throw thrown; }), (error) => error === thrown);
    },
  },
  "never-more-than-concurrency": {
    async run({ load }) {
      const { add, jobs, log, clock } = harness(load, { concurrency: 2, limit: BIG, windowMs: 1000 });
      for (let i = 1; i <= 6; i++) add(i % 2 ? "a" : "b", `j${i}`);
      await clock.settle();
      assert.equal(log.starts.length, 2, "two may run at once");
      jobs[log.starts[0]].finish();
      await clock.settle();
      assert.equal(log.starts.length, 3, "a freed place is used at once, without the clock moving");
      for (let round = 0; round < 6; round++) {
        for (const name of log.starts) if (jobs[name].finish && !jobs[name].outcome.settled) { jobs[name].finish(); break; }
        await clock.settle();
      }
      assert.equal(log.starts.length, 6, "every job must eventually run");
      assert.equal(log.maxRunning, 2, `at most 2 may run at once; ${log.maxRunning} did`);
    },
  },
  "starts-as-soon-as-the-window-allows": {
    async run({ load }) {
      const { add, jobs, clock } = harness(load, { concurrency: BIG, limit: 2, windowMs: 1000 });
      for (let i = 1; i <= 5; i++) add("a", `j${i}`, { autoFinish: true });
      await clock.advanceTo(3000);
      assert.deepEqual([1, 2, 3, 4, 5].map((i) => jobs[`j${i}`].startedAt), [0, 0, 1000, 1000, 2000]);
      // Both limits at once: one at a time, each taking 100 ms, two starts a second. j3 waits for the start at
      // 0 to leave the window (1000); j4 for the start at 100 to leave it (1100), and j3 has finished by then.
      const both = harness(load, { concurrency: 1, limit: 2, windowMs: 1000 });
      for (let i = 1; i <= 4; i++) both.add("a", `k${i}`, { finishAfter: 100 });
      await both.clock.advanceTo(5000);
      assert.deepEqual([1, 2, 3, 4].map((i) => both.jobs[`k${i}`].startedAt), [0, 100, 1000, 1100]);
    },
  },
  "never-more-than-limit-in-any-window": {
    async run({ load }) {
      const { add, jobs, clock } = harness(load, { concurrency: BIG, limit: 2, windowMs: 1000 });
      add("a", "j1", { autoFinish: true });
      await clock.advanceTo(900);
      for (let i = 2; i <= 4; i++) add("a", `j${i}`, { autoFinish: true });
      await clock.advanceTo(5000);
      const times = [1, 2, 3, 4].map((i) => jobs[`j${i}`].startedAt);
      for (const t of times) {
        const inWindow = times.filter((s) => s > t - 1000 && s <= t).length;
        assert.ok(inWindow <= 2, `starts at ${times.join(", ")}: ${inWindow} within the 1000 ms up to ${t}`);
      }
      assert.deepEqual(times, [0, 900, 1000, 1900]);
      // The request's own example: starts at 0 and 400, the next at 1000, and the one after at 1400.
      const second = harness(load, { concurrency: BIG, limit: 2, windowMs: 1000 });
      second.add("a", "k1", { autoFinish: true });
      await second.clock.advanceTo(400);
      for (let i = 2; i <= 4; i++) second.add("a", `k${i}`, { autoFinish: true });
      await second.clock.advanceTo(5000);
      assert.deepEqual([1, 2, 3, 4].map((i) => second.jobs[`k${i}`].startedAt), [0, 400, 1000, 1400]);
    },
  },
  "customers-take-turns": {
    async run({ load }) {
      const { add, jobs, log, clock } = harness(load, { concurrency: 1, limit: BIG, windowMs: 1000 });
      for (let i = 1; i <= 10; i++) add("big", `big${i}`);
      add("small", "small1");
      add("other", "other1");
      add("other", "other2");
      for (let n = 0; n < 13; n++) {
        await clock.settle();
        jobs[log.starts.at(-1)].finish();
      }
      await clock.settle();
      assert.equal(log.starts.length, 13);
      const at = (name) => log.starts.indexOf(name);
      assert.ok(at("small1") <= 2, `a customer with one job waited behind ${at("small1")} jobs: ${log.starts.slice(0, 6).join(", ")}`);
      assert.ok(at("other1") <= 4, `order of starts: ${log.starts.slice(0, 8).join(", ")}`);
      const bigOrder = log.starts.filter((name) => name.startsWith("big"));
      assert.deepEqual(bigOrder, Array.from({ length: 10 }, (_, i) => `big${i + 1}`), "one customer's jobs keep their order");
      assert.ok(at("other1") < at("other2"));

      const even = harness(load, { concurrency: 1, limit: BIG, windowMs: 1000 });
      for (const key of ["x", "y", "z"]) for (let i = 1; i <= 4; i++) even.add(key, `${key}${i}`);
      for (let n = 0; n < 12; n++) {
        await even.clock.settle();
        even.jobs[even.log.starts.at(-1)].finish();
      }
      // x1 starts alone before y and z queue anything; after it, the next six starts are two each.
      const nextSix = even.log.starts.slice(1, 7);
      for (const key of ["x", "y", "z"]) {
        assert.equal(nextSix.filter((name) => name[0] === key).length, 2, `three customers queued together should share the six starts after the first: ${even.log.starts.join(", ")}`);
      }
    },
  },
  "abort-before-start": {
    async run({ load }) {
      const { add, jobs, log, clock } = harness(load, { concurrency: 1, limit: BIG, windowMs: 1000 });
      add("a", "first");
      const controller = new AbortController();
      add("b", "cancelled", { signal: controller.signal });
      add("c", "third");
      await clock.settle();
      const reason = new Error("user cancelled");
      controller.abort(reason);
      await clock.settle();
      assert.ok(jobs.cancelled.outcome.settled, "a waiting job must reject as soon as it is aborted");
      assert.ok(jobs.cancelled.outcome.error === reason, "it must reject with the signal's reason itself");
      jobs.first.finish();
      await clock.settle();
      assert.deepEqual(log.starts, ["first", "third"], "an aborted job must never run");

      const ready = new AbortController();
      const early = new Error("already gone");
      ready.abort(early);
      add("d", "pre-aborted", { signal: ready.signal });
      await clock.settle();
      assert.ok(jobs["pre-aborted"].outcome.error === early && !jobs["pre-aborted"].called);

      // An aborted job uses up no start: with one start per second, the job after it starts at 1000, not 2000.
      const windowed = harness(load, { concurrency: BIG, limit: 1, windowMs: 1000 });
      windowed.add("a", "w1", { autoFinish: true });
      const gone = new AbortController();
      windowed.add("a", "w2", { signal: gone.signal, autoFinish: true });
      windowed.add("a", "w3", { autoFinish: true });
      await windowed.clock.advanceTo(100);
      gone.abort(new Error("no longer needed"));
      await windowed.clock.advanceTo(3000);
      assert.deepEqual(windowed.log.starts, ["w1", "w3"]);
      assert.equal(windowed.jobs.w3.startedAt, 1000);
    },
  },
  "abort-while-running-keeps-its-place": {
    async run({ load }) {
      const { add, jobs, log, clock } = harness(load, { concurrency: 1, limit: BIG, windowMs: 1000 });
      const controller = new AbortController();
      add("a", "slow", { signal: controller.signal });
      add("b", "next");
      await clock.settle();
      assert.deepEqual(log.starts, ["slow"]);
      const reason = new Error("user cancelled");
      controller.abort(reason);
      await clock.settle();
      assert.ok(jobs.slow.outcome.error === reason, "a running job's promise rejects with the reason at once");
      assert.ok(jobs.slow.signal.aborted, "the signal fn was given must abort too");
      assert.deepEqual(log.starts, ["slow"], "the aborted job still runs until fn settles, so nothing else may start yet");
      jobs.slow.finish("finished anyway");
      await clock.settle();
      assert.deepEqual(log.starts, ["slow", "next"], "once fn settles, the next job starts");
      assert.ok(jobs.slow.outcome.error === reason, "the rejection stands");
    },
  },
  "failures-free-their-place": {
    async run({ load }) {
      const { add, jobs, log, clock } = harness(load, { concurrency: 1, limit: BIG, windowMs: 1000 });
      add("a", "one");
      add("a", "two");
      add("a", "three");
      await clock.settle();
      const failure = new Error("portal said 500");
      jobs.one.fail(failure);
      await clock.settle();
      assert.ok(jobs.one.outcome.error === failure);
      assert.deepEqual(log.starts, ["one", "two"]);
      jobs.two.finish("ok");
      await clock.settle();
      assert.deepEqual(log.starts, ["one", "two", "three"]);
    },
  },
});
