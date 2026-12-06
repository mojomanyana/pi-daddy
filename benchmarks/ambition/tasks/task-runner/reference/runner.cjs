"use strict";

/**
 * Runs jobs that wait for each other, at most `concurrency` at a time. Among the jobs that are ready, the one
 * listed first starts first. A failed job's dependents, and theirs, are skipped. The graph is checked before
 * anything starts: an unknown name or a loop rejects without running a job.
 */

function checkGraph(jobs, byName) {
  for (const job of jobs) {
    for (const name of job.after ?? []) {
      if (!byName.has(name)) throw new Error(`job "${job.name}" waits for "${name}", which is not a job`);
    }
  }
  // Depth-first search; a job met again while still on the path closes a loop.
  const state = new Map();
  for (const root of jobs) {
    if (state.has(root.name)) continue;
    const path = [];
    const stack = [{ job: root, next: 0 }];
    state.set(root.name, "open");
    path.push(root.name);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const after = top.job.after ?? [];
      if (top.next >= after.length) {
        state.set(top.job.name, "closed");
        path.pop();
        stack.pop();
        continue;
      }
      const name = after[top.next++];
      if (state.get(name) === "open") {
        const loop = [...path.slice(path.indexOf(name)), name];
        throw new Error(`jobs wait for each other in a loop: ${loop.join(" -> ")}`);
      }
      if (!state.has(name)) {
        state.set(name, "open");
        path.push(name);
        stack.push({ job: byName.get(name), next: 0 });
      }
    }
  }
}

async function runJobs(jobs, { concurrency = Infinity } = {}) {
  const byName = new Map(jobs.map((job) => [job.name, job]));
  checkGraph(jobs, byName);

  const dependents = new Map(jobs.map((job) => [job.name, []]));
  for (const job of jobs) for (const name of job.after ?? []) dependents.get(name).push(job.name);

  const results = {};
  const status = new Map(jobs.map((job) => [job.name, "waiting"]));
  let running = 0;
  let accounted = 0;

  return new Promise((resolve) => {
    const settle = (name, result) => {
      status.set(name, result.status);
      results[name] = result;
      accounted += 1;
    };
    const skipDependents = (name) => {
      const stack = [...dependents.get(name)];
      while (stack.length) {
        const next = stack.pop();
        if (status.get(next) !== "waiting") continue;
        settle(next, { status: "skipped" });
        stack.push(...dependents.get(next));
      }
    };
    const ready = (job) =>
      status.get(job.name) === "waiting" && (job.after ?? []).every((n) => status.get(n) === "done");
    const pump = () => {
      while (running < concurrency) {
        const job = jobs.find(ready);
        if (!job) break;
        status.set(job.name, "running");
        running += 1;
        Promise.resolve()
          .then(() => job.run())
          .then(
            (value) => {
              running -= 1;
              settle(job.name, { status: "done", value });
              pump();
            },
            (error) => {
              running -= 1;
              settle(job.name, { status: "failed", error });
              skipDependents(job.name);
              pump();
            },
          );
      }
      if (accounted === jobs.length) resolve(results);
    };
    pump();
  });
}

module.exports = { runJobs };
