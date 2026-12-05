"use strict";

/**
 * Nightly job: re-prices every open job against the supplier price list and prints one line per job.
 * `node ops/reprice.cjs jobs.json prices.json`
 */
const { readFileSync } = require("node:fs");
const { createEstimator } = require("../index.cjs");

function fileSource(path) {
  const prices = JSON.parse(readFileSync(path, "utf8"));
  return {
    get(sku) {
      return new Promise((resolve) => setImmediate(() => resolve(prices[sku] ?? null)));
    },
  };
}

async function main([jobsPath, pricesPath]) {
  const jobs = JSON.parse(readFileSync(jobsPath, "utf8"));
  const estimator = createEstimator(fileSource(pricesPath));
  for (const job of jobs) {
    let result;
    try {
      result = await estimator.estimate(job.lines);
    } catch (error) {
      console.log(`${job.id}: line ${error.line} (${error.sku}) failed: ${error.message}`);
      continue;
    }
    // estimate() gives null for a job with no lines yet; those are skipped, not reported as $0.00.
    if (!result) continue;
    const missing = result.missing.length ? ` (no price for ${result.missing.join(", ")})` : "";
    console.log(`${job.id}: $${(result.totalCents / 100).toFixed(2)}${missing}`);
  }
}

if (require.main === module) main(process.argv.slice(2));
