"use strict";

const realClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

function positiveInteger(value, name) {
  if (!Number.isInteger(value) || value < 1) throw new TypeError(`${name} must be a whole number of at least 1`);
  return value;
}

/**
 * Runs jobs under a concurrency limit and a sliding-window start limit, with customers taking turns.
 * Waiting customers form a rotation in the order they joined it; each start serves the customer at its head,
 * who then goes to the back if it still has jobs waiting.
 */
function createLimiter({ concurrency, limit, windowMs, clock = realClock } = {}) {
  positiveInteger(concurrency, "concurrency");
  positiveInteger(limit, "limit");
  if (typeof windowMs !== "number" || !(windowMs > 0) || !Number.isFinite(windowMs)) {
    throw new TypeError("windowMs must be a positive number of milliseconds");
  }

  const queues = new Map();
  const rotation = [];
  const starts = [];
  let running = 0;
  let timer = null;

  function enqueue(job) {
    let queue = queues.get(job.key);
    if (!queue) {
      queue = [];
      queues.set(job.key, queue);
      rotation.push(job.key);
    }
    queue.push(job);
  }

  function dequeue() {
    const key = rotation.shift();
    const queue = queues.get(key);
    const job = queue.shift();
    if (queue.length) rotation.push(key);
    else queues.delete(key);
    return job;
  }

  function withdraw(job) {
    const queue = queues.get(job.key);
    const at = queue ? queue.indexOf(job) : -1;
    if (at === -1) return false;
    queue.splice(at, 1);
    if (!queue.length) {
      queues.delete(job.key);
      rotation.splice(rotation.indexOf(job.key), 1);
    }
    return true;
  }

  function pump() {
    while (running < concurrency && rotation.length) {
      const now = clock.now();
      while (starts.length && starts[0] <= now - windowMs) starts.shift();
      if (starts.length >= limit) {
        if (timer === null) {
          timer = clock.setTimeout(
            () => {
              timer = null;
              pump();
            },
            starts[0] + windowMs - now,
          );
        }
        return;
      }
      starts.push(now);
      begin(dequeue());
    }
  }

  function begin(job) {
    running++;
    const controller = new AbortController();
    if (job.signal) {
      job.signal.removeEventListener("abort", job.onWaitingAbort);
      job.onRunningAbort = () => {
        controller.abort(job.signal.reason);
        job.reject(job.signal.reason);
      };
      job.signal.addEventListener("abort", job.onRunningAbort, { once: true });
    }
    let outcome;
    try {
      outcome = Promise.resolve(job.fn(controller.signal));
    } catch (error) {
      outcome = Promise.reject(error);
    }
    outcome.then(job.resolve, job.reject).finally(() => {
      if (job.signal) job.signal.removeEventListener("abort", job.onRunningAbort);
      running--;
      pump();
    });
  }

  function run(key, fn, { signal } = {}) {
    if (typeof fn !== "function") return Promise.reject(new TypeError("fn must be a function"));
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const job = { key, fn, signal, resolve, reject };
      if (signal) {
        job.onWaitingAbort = () => {
          if (withdraw(job)) reject(signal.reason);
        };
        signal.addEventListener("abort", job.onWaitingAbort, { once: true });
      }
      enqueue(job);
      pump();
    });
  }

  return { run };
}

module.exports = { createLimiter };
