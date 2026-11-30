"use strict";

/**
 * A clock for tests: `now()`, `setTimeout(fn, ms)` and `clearTimeout(handle)`, with time moving only when a
 * test calls `advance(ms)`. Timers due at the same moment run in the order they were set. Between timers,
 * pending promise callbacks are allowed to run, so code that awaits inside a timer behaves as it would live.
 */
function createFakeClock(start = 0) {
  let now = start;
  let nextId = 1;
  const timers = new Map();

  const settle = () => new Promise((resolve) => setImmediate(resolve));

  return {
    now: () => now,
    setTimeout(fn, ms = 0) {
      const id = nextId++;
      timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    async advance(ms) {
      const until = now + ms;
      await settle();
      for (;;) {
        let due;
        for (const [id, timer] of timers) {
          if (timer.at <= until && (!due || timer.at < due[1].at)) due = [id, timer];
        }
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
        await settle();
      }
      now = until;
      await settle();
    },
  };
}

module.exports = { createFakeClock };
