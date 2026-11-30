"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createEstimator } = require("../index.cjs");

const PRICES = {
  "PLY-18": { price: 42.5, description: "18 mm plywood sheet" },
  "STUD-2X4": { price: 3.79, description: "2x4 stud, 8 ft" },
};

function fakeSource(prices = PRICES) {
  const calls = [];
  return {
    calls,
    get(sku, callback) {
      calls.push(sku);
      setImmediate(() => callback(null, prices[sku] ?? null));
    },
  };
}

test("prices a job", (t, done) => {
  const estimator = createEstimator(fakeSource());
  estimator.estimate(
    [
      { sku: "ply-18", quantity: 4 },
      { sku: "STUD-2X4", quantity: 20 },
    ],
    (error, result) => {
      assert.ifError(error);
      assert.equal(result.totalCents, 4 * 4250 + 20 * 379);
      assert.deepEqual(result.missing, []);
      done();
    },
  );
});

test("lists SKUs the source does not know", (t, done) => {
  const estimator = createEstimator(fakeSource());
  estimator.estimate([{ sku: "NAIL-90", quantity: 1 }], (error, result) => {
    assert.ifError(error);
    assert.deepEqual(result.missing, ["NAIL-90"]);
    assert.equal(result.totalCents, 0);
    done();
  });
});

test("rejects a bad quantity", (t, done) => {
  const estimator = createEstimator(fakeSource());
  estimator.estimate([{ sku: "PLY-18", quantity: 0 }], (error) => {
    assert.equal(error.message, "line 1: quantity must be a positive number");
    done();
  });
});
