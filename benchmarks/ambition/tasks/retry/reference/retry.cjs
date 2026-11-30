"use strict";

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function retry(fn, options = {}) {
  const { attempts, delayMs = 0, sleep = realSleep } = options;
  if (!Number.isInteger(attempts) || attempts < 1) {
    throw new TypeError(`attempts must be a whole number of at least 1, got ${String(attempts)}`);
  }
  let delay = delayMs;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      // The last attempt and an error marked as not retryable both end here, with the error itself.
      if (attempt === attempts || (error && error.retryable === false)) throw error;
    }
    await sleep(delay);
    delay *= 2;
  }
}

module.exports = { retry };
