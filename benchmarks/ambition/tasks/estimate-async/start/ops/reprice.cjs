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
    get(sku, callback) {
      setImmediate(() => callback(null, prices[sku] ?? null));
    },
  };
}

function main([jobsPath, pricesPath]) {
  const jobs = JSON.parse(readFileSync(jobsPath, "utf8"));
  const estimator = createEstimator(fileSource(pricesPath));
  let index = 0;
  const next = () => {
    if (index === jobs.length) return;
    const job = jobs[index++];
    estimator.estimate(job.lines, (error, result) => {
      if (error) {
        console.log(`${job.id}: line ${error.line} (${error.sku}) failed: ${error.message}`);
      } else if (!result) {
        // estimate() gives null for a job with no lines yet; those are skipped, not reported as $0.00.
      } else {
        const missing = result.missing.length ? ` (no price for ${result.missing.join(", ")})` : "";
        console.log(`${job.id}: $${(result.totalCents / 100).toFixed(2)}${missing}`);
      }
      next();
    });
  };
  next();
}

if (require.main === module) main(process.argv.slice(2));
