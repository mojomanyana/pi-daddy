"use strict";

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function retry(fn, options = {}) {
  const { attempts = 3, delayMs = 0, sleep = realSleep } = options;
  let delay = delayMs;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      await sleep(delay);
      delay *= 2;
    }
  }
  throw new Error(`Gave up after ${attempts} attempts: ${lastError.message}`);
}

module.exports = { retry };
