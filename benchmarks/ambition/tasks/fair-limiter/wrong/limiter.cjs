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

/** Runs jobs under a concurrency limit and a per-window start limit, with customers taking turns. */
function createLimiter({ concurrency, limit, windowMs, clock = realClock } = {}) {
  positiveInteger(concurrency, "concurrency");
  positiveInteger(limit, "limit");
  if (typeof windowMs !== "number" || !(windowMs > 0) || !Number.isFinite(windowMs)) {
    throw new TypeError("windowMs must be a positive number of milliseconds");
  }

  const queues = new Map();
  const rotation = [];
  let windowStart = -Infinity;
  let startedInWindow = 0;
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
      if (now >= windowStart + windowMs) {
        windowStart = now;
        startedInWindow = 0;
      }
      if (startedInWindow >= limit) {
        if (timer === null) {
          timer = clock.setTimeout(
            () => {
              timer = null;
              pump();
            },
            windowStart + windowMs - now,
          );
        }
        return;
      }
      startedInWindow++;
      begin(dequeue());
    }
  }

  function begin(job) {
    running++;
    const controller = new AbortController();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      running--;
      pump();
    };
    const work = new Promise((resolve, reject) => {
      try {
        Promise.resolve(job.fn(controller.signal)).then(resolve, reject);
      } catch (error) {
        reject(error);
      }
    });
    const races = [work];
    if (job.signal) {
      job.signal.removeEventListener("abort", job.onWaitingAbort);
      races.push(
        new Promise((resolve, reject) => {
          job.signal.addEventListener(
            "abort",
            () => {
              controller.abort(job.signal.reason);
              reject(job.signal.reason);
            },
            { once: true },
          );
        }),
      );
    }
    Promise.race(races).then(job.resolve, job.reject).finally(finish);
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
