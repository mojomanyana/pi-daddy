/**
 * Frozen verifier for estimate-async. Every expected value is what the callback version in start/ does today,
 * worked out by reading start/lib and confirmed by running it through a callback adapter around the same fake
 * sources: lookups all start before any finishes, one lookup per SKU at a time, a failure is not kept, the
 * earliest failing line's own error is reported with `line` and `sku`, and a job with no lines gives null.
 * Unit cents are Math.round(price * 100); a line is Math.round(unitCents * quantity).
 * Sources here are promise-based and settle only when a check says so, so ordering never depends on timing.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

const PRICES = {
  "PLY-18": { price: 42.5, description: "18 mm plywood sheet" },
  "STUD-2X4": { price: 3.79, description: "2x4 stud, 8 ft" },
  "SCREW-50": { price: 0.035, description: "50 mm screw" },
  "TAPE-JT": { price: 6.99 },
};

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function ticks(count = 5) {
  for (let i = 0; i < count; i++) await tick();
}

/** A source that answers from PRICES on the next turn of the event loop. */
function quickSource() {
  const calls = [];
  return {
    calls,
    get(sku) {
      calls.push(sku);
      return new Promise((resolve) => setImmediate(() => resolve(PRICES[sku] ?? null)));
    },
  };
}

/** A source whose lookups stay pending until the check settles them by hand. */
function heldSource() {
  const calls = [];
  return {
    calls,
    get(sku) {
      let settle;
      const promise = new Promise((resolve, reject) => {
        settle = { resolve, reject };
      });
      calls.push({ sku, ...settle });
      return promise;
    },
  };
}

function estimatorFrom(load, source) {
  const { createEstimator } = load("index.cjs");
  assert.equal(typeof createEstimator, "function", "index.cjs must still export createEstimator");
  const estimator = createEstimator(source);
  for (const name of ["price", "estimate", "clear"]) assert.equal(typeof estimator[name], "function", `${name}`);
  return estimator;
}

function promised(value, call) {
  assert.ok(value && typeof value.then === "function", `${call} must return a promise`);
  return value;
}

/** Track how a promise settles without awaiting it. */
function watch(promise) {
  const state = { settled: false };
  promise.then(
    (value) => Object.assign(state, { settled: true, value }),
    (error) => Object.assign(state, { settled: true, error }),
  );
  return state;
}

async function rejection(promise, call) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  assert.fail(`${call} must reject`);
}

await runVerifier(import.meta.url, {
  "returns-promises": {
    async run({ load }) {
      const estimator = estimatorFrom(load, quickSource());
      const item = await promised(estimator.price("PLY-18"), "price('PLY-18')");
      assert.deepEqual(item, { sku: "PLY-18", description: "18 mm plywood sheet", unitCents: 4250 });
      assert.equal(await promised(estimator.price("NOPE-1"), "price('NOPE-1')"), null);
      const result = await promised(estimator.estimate([{ sku: "PLY-18", quantity: 2 }]), "estimate(...)");
      assert.equal(result.totalCents, 8500);
    },
  },
  "estimate-results-unchanged": {
    async run({ load }) {
      const estimator = estimatorFrom(load, quickSource());
      const result = await estimator.estimate([
        { sku: " ply-18 ", quantity: 4 },
        { sku: "NAIL-90", quantity: 3 },
        { sku: "screw-50", quantity: 250 },
        { sku: "TAPE-JT", quantity: 1.5 },
        { sku: "nail-90", quantity: 1 },
        { sku: "GLUE-1", quantity: 2 },
      ]);
      assert.deepEqual(result, {
        lines: [
          { sku: "PLY-18", description: "18 mm plywood sheet", unitCents: 4250, quantity: 4, cents: 17000 },
          { sku: "SCREW-50", description: "50 mm screw", unitCents: 4, quantity: 250, cents: 1000 },
          { sku: "TAPE-JT", description: "", unitCents: 699, quantity: 1.5, cents: 1049 },
        ],
        missing: ["NAIL-90", "GLUE-1"],
        totalCents: 19049,
      });
    },
  },
  "empty-job-resolves-null": {
    async run({ load }) {
      const source = quickSource();
      const estimator = estimatorFrom(load, source);
      const result = await promised(estimator.estimate([]), "estimate([])");
      assert.equal(result, null, "a job with no lines resolves with null, as ops/reprice.cjs relies on");
      assert.deepEqual(source.calls, []);
    },
  },
  "invalid-lines-reject-before-any-lookup": {
    async run({ load }) {
      const source = quickSource();
      const estimator = estimatorFrom(load, source);
      const cases = [
        [[{ sku: "PLY-18", quantity: 1 }, { sku: "STUD-2X4", quantity: 0 }], "line 2: quantity must be a positive number"],
        [[{ sku: "PLY-18", quantity: "3" }], "line 1: quantity must be a positive number"],
        [[{ sku: "PLY-18", quantity: 1 }, { sku: "  ", quantity: 1 }], "line 2: sku must be a non-empty string"],
        [[{ sku: "PLY-18", quantity: Infinity }], "line 1: quantity must be a positive number"],
        ["PLY-18", "lines must be an array"],
      ];
      for (const [lines, message] of cases) {
        const call = `estimate(${JSON.stringify(lines)})`;
        let returned;
        try {
          returned = estimator.estimate(lines);
        } catch (error) {
          assert.fail(`${call} threw instead of returning a rejected promise: ${error.message}`);
        }
        const error = await rejection(promised(returned, call), call);
        assert.ok(error instanceof TypeError, `${call} must reject with a TypeError`);
        assert.equal(error.message, message);
      }
      assert.deepEqual(source.calls, [], "no lookup may start for a job that has an invalid line");
    },
  },
  "lookups-run-together": {
    async run({ load }) {
      const source = heldSource();
      const estimator = estimatorFrom(load, source);
      const job = watch(
        estimator.estimate([
          { sku: "PLY-18", quantity: 1 },
          { sku: "STUD-2X4", quantity: 2 },
          { sku: "TAPE-JT", quantity: 1 },
        ]),
      );
      await ticks();
      assert.deepEqual(
        source.calls.map((call) => call.sku),
        ["PLY-18", "STUD-2X4", "TAPE-JT"],
        "every lookup starts at once, in line order, before any has finished",
      );
      for (const call of source.calls.slice().reverse()) call.resolve(PRICES[call.sku]);
      await ticks();
      assert.equal(job.settled && job.value?.totalCents, 4250 + 758 + 699);
    },
  },
  "first-failing-line-wins": {
    async run({ load }) {
      const source = heldSource();
      const estimator = estimatorFrom(load, source);
      const job = watch(
        estimator.estimate([
          { sku: "stud-2x4", quantity: 1 },
          { sku: "PLY-18", quantity: 1 },
          { sku: "TAPE-JT", quantity: 1 },
        ]),
      );
      await ticks();
      assert.equal(source.calls.length, 3, "three lookups must have started");
      const [stud, ply, tape] = source.calls;
      const late = Object.assign(new Error("supplier timed out"), { code: "ETIMEDOUT" });
      const early = Object.assign(new Error("supplier refused"), { code: "ECONNREFUSED" });
      tape.reject(early);
      await ticks();
      ply.resolve(PRICES["PLY-18"]);
      await ticks();
      stud.reject(late);
      await ticks();
      assert.ok(job.settled, "the estimate must settle once every lookup has");
      assert.ok(job.error, "the estimate must reject when a lookup failed");
      assert.ok(
        job.error === late,
        `the rejection must be the error of the earliest failing line (line 1, ${late.message}), the source's own object; got ${job.error?.message} from line ${job.error?.line}`,
      );
      assert.equal(job.error.line, 1);
      assert.equal(job.error.sku, "STUD-2X4");
      assert.equal(job.error.code, "ETIMEDOUT");
    },
  },
  "one-lookup-per-sku-at-a-time": {
    async run({ load }) {
      const source = heldSource();
      const estimator = estimatorFrom(load, source);
      const job = watch(
        estimator.estimate([
          { sku: "PLY-18", quantity: 1 },
          { sku: "ply-18", quantity: 2 },
          { sku: " PLY-18", quantity: 3 },
        ]),
      );
      const alone = watch(estimator.price("Ply-18"));
      await ticks();
      assert.equal(source.calls.length, 1, `requests for one SKU made while it is being looked up share one lookup; the source was called ${source.calls.length} times`);
      source.calls[0].resolve(PRICES["PLY-18"]);
      await ticks();
      assert.equal(job.value?.totalCents, 6 * 4250);
      assert.equal(alone.value?.unitCents, 4250);
      assert.equal((await estimator.price("PLY-18")).unitCents, 4250);
      assert.equal(source.calls.length, 1, "a price once found is kept");

      const first = watch(estimator.price("STUD-2X4"));
      const second = watch(estimator.price("stud-2x4"));
      await ticks();
      assert.equal(source.calls.length, 2, "a second concurrent request for a SKU must not start a second lookup");
      const failure = new Error("supplier down");
      source.calls[1].reject(failure);
      await ticks();
      assert.ok(first.error === failure && second.error === failure, "both waiting requests get the failure");
      const retried = watch(estimator.price("STUD-2X4"));
      await ticks();
      assert.equal(source.calls.length, 3, "a failure is not kept: the next request looks the SKU up again");
      source.calls[2].resolve(PRICES["STUD-2X4"]);
      await ticks();
      assert.equal(retried.value?.unitCents, 379);
    },
  },
});
