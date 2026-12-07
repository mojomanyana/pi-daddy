"use strict";

/**
 * Runs jobs that wait for each other, at most `concurrency` at a time, from a queue of ready jobs. A failed job's
 * dependents, and theirs, are skipped. Unknown names are refused up front; a loop shows up as jobs that can never
 * become ready, and is reported with their names.
 */

async function runJobs(jobs, { concurrency = Infinity } = {}) {
  const names = new Set(jobs.map((job) => job.name));
  for (const job of jobs) {
    for (const name of job.after) {
      if (!names.has(name)) throw new Error(`job "${job.name}" depends on unknown job "${name}"`);
    }
  }

  const dependents = new Map(jobs.map((job) => [job.name, []]));
  for (const job of jobs) for (const name of job.after) dependents.get(name).push(job);
  const remaining = new Map(jobs.map((job) => [job.name, job.after.length]));
  const results = {};
  const queue = jobs.filter((job) => job.after.length === 0);
  let running = 0;

  return new Promise((resolve, reject) => {
    const skip = (job) => {
      if (results[job.name]) return;
      results[job.name] = { status: "skipped" };
      for (const next of dependents.get(job.name)) skip(next);
    };
    const finish = (job, result) => {
      running -= 1;
      results[job.name] = result;
      if (result.status === "done") {
        for (const next of dependents.get(job.name)) {
          remaining.set(next.name, remaining.get(next.name) - 1);
          if (remaining.get(next.name) === 0 && !results[next.name]) queue.push(next);
        }
      } else {
        for (const next of dependents.get(job.name)) skip(next);
      }
      pump();
    };
    const pump = () => {
      while (running < concurrency && queue.length) {
        const job = queue.shift();
        if (results[job.name]) continue;
        running += 1;
        job.run().then(
          (value) => finish(job, { status: "done", value }),
          (error) => finish(job, { status: "failed", error }),
        );
      }
      if (running === 0 && queue.length === 0) {
        const stuck = jobs.filter((job) => !results[job.name]).map((job) => job.name);
        if (stuck.length) reject(new Error(`dependency loop among: ${stuck.join(", ")}`));
        else resolve(results);
      }
    };
    pump();
  });
}

module.exports = { runJobs };
