"use strict";

/**
 * The jobs of the site-app release pipeline. Each `run` stands in for the real step: it waits a little and
 * resolves with a short note. `pipeline({ failing })` makes the named job reject instead, for trying failures.
 */

const step = (name, ms, failing) => () =>
  new Promise((resolve, reject) =>
    setTimeout(() => (failing.includes(name) ? reject(new Error(`${name} failed`)) : resolve(`${name} ok`)), ms),
  );

function pipeline({ failing = [] } = {}) {
  const job = (name, after, ms) => ({ name, after, run: step(name, ms, failing) });
  return [
    job("install", [], 30),
    job("lint", ["install"], 20),
    job("unit-tests", ["install"], 40),
    job("build", ["install"], 50),
    job("e2e-tests", ["build"], 60),
    job("docs", [], 10),
    job("package", ["build", "unit-tests", "lint"], 20),
    job("publish", ["package", "e2e-tests", "docs"], 10),
  ];
}

module.exports = { pipeline };
