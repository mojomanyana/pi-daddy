/**
 * Frozen verifier for task-runner. Every job's run() returns a promise that only the check settles, so nothing
 * depends on real timing: after each step the check lets pending callbacks run (settle) and then looks at which
 * jobs have been started. Each sub-check, and the request sentence it reads:
 *
 * - reports-done-and-failed: "{ status: "done", value } with what the promise resolved to, { status: "failed",
 *   error } with what it rejected with ... settling once every job is accounted for." The value and the error must
 *   be the very ones given; extra fields are allowed.
 * - waits-for-dependencies: "Start a job as soon as everything in its after is done".
 * - never-more-than-concurrency: "... and fewer than concurrency jobs are running". A freed place is used at once.
 * - ready-jobs-start-in-listed-order: "when there is room and several jobs are ready, start the one listed first in
 *   jobs, however long the others have been waiting." Cases where a job listed early becomes ready after a job
 *   listed later has been waiting for a place.
 * - failure-skips-dependents-transitively: "every job that depends on it, directly or through other jobs, is
 *   skipped and never run", reported as { status: "skipped" }.
 * - unrelated-jobs-still-run: "jobs that don't depend on it still run."
 * - unknown-dependency-rejected-before-start: "or name a job that isn't in the list, that is an error before
 *   anything starts: no job may be run, and the error must name ... the unknown name."
 * - loop-rejected-before-start: "If the after lists form a loop ... no job may be run, and the error must name the
 *   jobs in the loop". Each case also holds a job that could start at once, so the loop must be found up front.
 *   The message must name every job in the loop; naming others as well is allowed.
 *
 * The error may be thrown by runJobs or come as a rejection of its promise. Expected start orders were worked out
 * by hand, step by step, beside each case.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

async function settle() {
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** `specs` is [[name, [after...]], ...]. Jobs start when run() is called and settle when the check says so. */
function harness(load, specs, concurrency) {
  const { runJobs } = load("runner.cjs", "runJobs");
  assert.equal(typeof runJobs, "function", "runner.cjs must export runJobs");
  const log = { starts: [], running: 0, maxRunning: 0 };
  const control = {};
  const jobs = specs.map(([name, after]) => ({
    name,
    after,
    run() {
      assert.ok(!control[name], `${name} was run twice`);
      log.starts.push(name);
      log.running += 1;
      log.maxRunning = Math.max(log.maxRunning, log.running);
      return new Promise((resolve, reject) => {
        control[name] = {
          finish(value) {
            log.running -= 1;
            resolve(value);
          },
          fail(error) {
            log.running -= 1;
            reject(error);
          },
        };
      });
    },
  }));
  const outcome = { settled: false };
  try {
    const promise = runJobs(jobs, { concurrency });
    assert.ok(promise && typeof promise.then === "function", "runJobs must return a promise");
    promise.then(
      (value) => Object.assign(outcome, { settled: true, value }),
      (error) => Object.assign(outcome, { settled: true, error }),
    );
  } catch (error) {
    if (error?.code === "ERR_ASSERTION") throw error;
    Object.assign(outcome, { settled: true, error });
  }
  const finish = async (name, value = `${name} ok`) => {
    assert.ok(control[name], `${name} should be running by now; started so far: ${log.starts.join(", ") || "none"}`);
    control[name].finish(value);
    await settle();
  };
  const fail = async (name, error) => {
    assert.ok(control[name], `${name} should be running by now; started so far: ${log.starts.join(", ") || "none"}`);
    control[name].fail(error);
    await settle();
  };
  return { log, outcome, finish, fail };
}

function startedSoFar(log, expected, label) {
  assert.deepEqual(log.starts, expected, `${label}: expected starts ${expected.join(", ")}; got ${log.starts.join(", ")}`);
}

function resultOf(outcome, label) {
  assert.ok(outcome.settled, `${label}: runJobs has not settled although every job is accounted for`);
  assert.ok(!outcome.error, `${label}: runJobs rejected: ${outcome.error?.message ?? outcome.error}`);
  assert.ok(outcome.value && typeof outcome.value === "object", `${label}: runJobs must resolve to an object`);
  return outcome.value;
}

function expectStatuses(result, expected, label) {
  const shown = Object.fromEntries(Object.entries(result).map(([name, entry]) => [name, entry?.status]));
  assert.deepEqual(shown, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(shown)}`);
}

async function expectRefused(load, specs, names, label) {
  const { log, outcome } = harness(load, specs, 2);
  await settle();
  assert.deepEqual(log.starts, [], `${label}: no job may run, but ${log.starts.join(", ")} did`);
  assert.ok(outcome.settled && outcome.error, `${label}: runJobs must throw or reject`);
  const message = String(outcome.error?.message ?? outcome.error);
  for (const name of names) {
    assert.ok(message.includes(name), `${label}: the error must name ${name}; it said ${JSON.stringify(message)}`);
  }
}

await runVerifier(import.meta.url, {
  "reports-done-and-failed": {
    async run({ load }) {
      const { log, outcome, finish, fail } = harness(load, [["compile", []], ["lint", []], ["bundle", []]], 3);
      await settle();
      startedSoFar(log, ["compile", "lint", "bundle"], "three independent jobs");
      const report = { files: 3 };
      const failure = new Error("lint found 2 problems");
      await finish("compile", "compiled");
      await fail("lint", failure);
      assert.ok(!outcome.settled, "runJobs settled while bundle was still running");
      await finish("bundle", report);
      const result = resultOf(outcome, "three independent jobs");
      expectStatuses(result, { compile: "done", lint: "failed", bundle: "done" }, "three independent jobs");
      assert.equal(result.compile.value, "compiled");
      assert.ok(result.bundle.value === report, "value must be what the promise resolved to");
      assert.ok(result.lint.error === failure, "error must be what the promise rejected with");
    },
  },
  "waits-for-dependencies": {
    async run({ load }) {
      // pour and plumb are free; cure waits for pour, frame for cure, inspect for frame and plumb.
      const { log, outcome, finish } = harness(
        load,
        [
          ["pour", []],
          ["cure", ["pour"]],
          ["frame", ["cure"]],
          ["inspect", ["frame", "plumb"]],
          ["plumb", []],
        ],
        4,
      );
      await settle();
      startedSoFar(log, ["pour", "plumb"], "at the start");
      await finish("pour");
      startedSoFar(log, ["pour", "plumb", "cure"], "after pour");
      await finish("plumb");
      startedSoFar(log, ["pour", "plumb", "cure"], "after plumb, with frame not done");
      await finish("cure");
      startedSoFar(log, ["pour", "plumb", "cure", "frame"], "after cure");
      await finish("frame");
      startedSoFar(log, ["pour", "plumb", "cure", "frame", "inspect"], "after frame");
      await finish("inspect");
      const result = resultOf(outcome, "a chain and a join");
      expectStatuses(result, { pour: "done", cure: "done", frame: "done", inspect: "done", plumb: "done" }, "a chain and a join");
    },
  },
  "never-more-than-concurrency": {
    async run({ load }) {
      const names = ["j1", "j2", "j3", "j4", "j5", "j6"];
      const { log, outcome, finish } = harness(load, names.map((name) => [name, []]), 2);
      await settle();
      startedSoFar(log, ["j1", "j2"], "concurrency 2");
      await finish("j2");
      startedSoFar(log, ["j1", "j2", "j3"], "a freed place is used at once");
      await finish("j1");
      await finish("j3");
      startedSoFar(log, ["j1", "j2", "j3", "j4", "j5"], "after three have finished");
      await finish("j4");
      await finish("j5");
      await finish("j6");
      assert.equal(log.maxRunning, 2, `at most 2 may run at once; ${log.maxRunning} did`);
      expectStatuses(resultOf(outcome, "six jobs"), Object.fromEntries(names.map((n) => [n, "done"])), "six jobs");
    },
  },
  "ready-jobs-start-in-listed-order": {
    async run({ load }) {
      // Concurrency 1. A starts (listed before C and D). When A finishes, B (listed second) becomes ready, after
      // C and D have been waiting all along; B is listed first of the three, so B starts, then C, then D.
      const one = harness(
        load,
        [
          ["A", []],
          ["B", ["A"]],
          ["C", []],
          ["D", []],
        ],
        1,
      );
      await settle();
      await one.finish("A");
      await one.finish("B");
      await one.finish("C");
      await one.finish("D");
      startedSoFar(one.log, ["A", "B", "C", "D"], "concurrency 1");
      // Concurrency 2. A and B start. B finishes: C (listed third, ready now) and E (listed fifth, waiting from the
      // start) are ready, so C. A finishes: D (fourth) and E, so D. C finishes: E.
      const two = harness(
        load,
        [
          ["A", []],
          ["B", []],
          ["C", ["B"]],
          ["D", ["A"]],
          ["E", []],
        ],
        2,
      );
      await settle();
      await two.finish("B");
      await two.finish("A");
      await two.finish("C");
      await two.finish("D");
      await two.finish("E");
      startedSoFar(two.log, ["A", "B", "C", "D", "E"], "concurrency 2");
    },
  },
  "failure-skips-dependents-transitively": {
    async run({ load }) {
      // deliver fails: frame waits for it, roof for frame, inspect for roof and permit, paint for inspect, so all
      // four are skipped. permit and landscape (after permit) do not depend on deliver.
      const { log, outcome, finish, fail } = harness(
        load,
        [
          ["deliver", []],
          ["frame", ["deliver"]],
          ["roof", ["frame"]],
          ["permit", []],
          ["inspect", ["roof", "permit"]],
          ["paint", ["inspect"]],
          ["landscape", ["permit"]],
        ],
        2,
      );
      await settle();
      startedSoFar(log, ["deliver", "permit"], "at the start");
      await fail("deliver", new Error("truck broke down"));
      await finish("permit");
      startedSoFar(log, ["deliver", "permit", "landscape"], "after deliver fails and permit is done");
      await finish("landscape");
      const result = resultOf(outcome, "a failure three jobs up a chain");
      expectStatuses(
        result,
        {
          deliver: "failed",
          frame: "skipped",
          roof: "skipped",
          permit: "done",
          inspect: "skipped",
          paint: "skipped",
          landscape: "done",
        },
        "a failure three jobs up a chain",
      );
    },
  },
  "unrelated-jobs-still-run": {
    async run({ load }) {
      // Concurrency 1: lint runs and fails, test (after lint) is skipped, docs and then package (after docs) run.
      const failure = new Error("lint failed");
      const { log, outcome, finish, fail } = harness(
        load,
        [
          ["lint", []],
          ["test", ["lint"]],
          ["docs", []],
          ["package", ["docs"]],
        ],
        1,
      );
      await settle();
      await fail("lint", failure);
      await finish("docs");
      await finish("package");
      startedSoFar(log, ["lint", "docs", "package"], "after a failure");
      const result = resultOf(outcome, "a failure beside an unrelated chain");
      expectStatuses(
        result,
        { lint: "failed", test: "skipped", docs: "done", package: "done" },
        "a failure beside an unrelated chain",
      );
      assert.ok(result.lint.error === failure);
    },
  },
  "unknown-dependency-rejected-before-start": {
    async run({ load }) {
      await expectRefused(
        load,
        [
          ["survey", []],
          ["excavate", ["survey", "permits"]],
        ],
        ["permits"],
        "a job waiting for one that is not in the list",
      );
    },
  },
  "loop-rejected-before-start": {
    async run({ load }) {
      await expectRefused(
        load,
        [
          ["survey", []],
          ["frame", ["survey", "roof"]],
          ["roof", ["frame"]],
        ],
        ["frame", "roof"],
        "frame and roof wait for each other",
      );
      await expectRefused(
        load,
        [
          ["excavate", ["strip"]],
          ["pour", ["excavate"]],
          ["strip", ["pour"]],
          ["survey", []],
        ],
        ["excavate", "pour", "strip"],
        "a loop of three",
      );
      await expectRefused(
        load,
        [
          ["survey", []],
          ["sweep", ["sweep"]],
        ],
        ["sweep"],
        "a job waiting for itself",
      );
    },
  },
});
