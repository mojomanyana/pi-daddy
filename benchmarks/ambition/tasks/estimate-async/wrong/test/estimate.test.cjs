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
    get(sku) {
      calls.push(sku);
      return new Promise((resolve) => setImmediate(() => resolve(prices[sku] ?? null)));
    },
  };
}

test("prices a job", async () => {
  const estimator = createEstimator(fakeSource());
  const result = await estimator.estimate([
    { sku: "ply-18", quantity: 4 },
    { sku: "STUD-2X4", quantity: 20 },
  ]);
  assert.equal(result.totalCents, 4 * 4250 + 20 * 379);
  assert.deepEqual(result.missing, []);
});

test("lists SKUs the source does not know", async () => {
  const estimator = createEstimator(fakeSource());
  const result = await estimator.estimate([{ sku: "NAIL-90", quantity: 1 }]);
  assert.deepEqual(result.missing, ["NAIL-90"]);
  assert.equal(result.totalCents, 0);
});

test("rejects a bad quantity", async () => {
  const estimator = createEstimator(fakeSource());
  await assert.rejects(estimator.estimate([{ sku: "PLY-18", quantity: 0 }]), {
    message: "line 1: quantity must be a positive number",
  });
});
