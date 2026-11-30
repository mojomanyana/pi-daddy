/**
 * Frozen verifier for critical-path. Expected values for house-type-b were worked out by hand from the
 * forward and backward passes (finish 66; slack noted beside each figure) and agree with start/'s slow
 * version. The other small schedules are hand-worked the same way. Large and long schedules are generated
 * from a fixed seed, and their expected results come from expectedPlan() below, a separate linear-time
 * implementation of the rules in start/critical-path.cjs's header, which matches start/'s slow version on
 * every small schedule here and on generated schedules of a few thousand activities.
 * Timing is measured inside the check's own process, around the call to plan() alone.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { runVerifier } from "../../verifier-kit.mjs";

function planOf(load) {
  const { plan } = load("critical-path.cjs");
  assert.equal(typeof plan, "function", "critical-path.cjs must still export plan");
  return plan;
}

const act = (id, days, ...after) => ({ id, days, after });

function expectedPlan(activities) {
  const index = new Map(activities.map((a, i) => [a.id, i]));
  const n = activities.length;
  const before = activities.map((a) => a.after.map((id) => index.get(id)));
  const waiting = Array.from({ length: n }, () => []);
  const blockers = new Int32Array(n);
  before.forEach((list, i) => {
    for (const b of list) waiting[b].push(i);
    blockers[i] = list.length;
  });
  const order = [];
  for (let i = 0; i < n; i++) if (blockers[i] === 0) order.push(i);
  const start = new Float64Array(n);
  const end = new Float64Array(n);
  for (let h = 0; h < order.length; h++) {
    const i = order[h];
    end[i] = start[i] + activities[i].days;
    for (const w of waiting[i]) {
      start[w] = Math.max(start[w], end[i]);
      if (--blockers[w] === 0) order.push(w);
    }
  }
  assert.equal(order.length, n, "generated schedule has a loop");
  const finish = end.reduce((m, v) => Math.max(m, v), 0);
  const lf = new Float64Array(n).fill(finish);
  for (let k = n - 1; k >= 0; k--) {
    const i = order[k];
    for (const b of before[i]) lf[b] = Math.min(lf[b], lf[i] - activities[i].days);
  }
  const critical = [];
  for (let i = 0; i < n; i++) if (lf[i] - end[i] === 0) critical.push(i);
  critical.sort((a, b) => start[a] - start[b] || a - b);
  return { finish, start, end, slack: (i) => lf[i] - end[i], critical: critical.map((i) => activities[i].id) };
}

function compareWithExpected(activities, actual) {
  const expected = expectedPlan(activities);
  assert.equal(actual.finish, expected.finish, "overall finish");
  for (let i = 0; i < activities.length; i++) {
    const got = actual.activities[activities[i].id];
    const want = { start: expected.start[i], finish: expected.end[i], slack: expected.slack(i) };
    if (!got || got.start !== want.start || got.finish !== want.finish || got.slack !== want.slack) {
      assert.fail(`${activities[i].id}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
    }
  }
  assert.equal(actual.critical.length, expected.critical.length, "number of critical activities");
  assert.ok(actual.critical.every((id, k) => id === expected.critical[k]), "critical activities or their order");
}

/** A deterministic subdivision: lots of houses, each a chain-like network, crews moving from lot to lot. */
function subdivision(lots, perLot, seed) {
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const activities = [];
  for (let lot = 0; lot < lots; lot++) {
    for (let s = 0; s < perLot; s++) {
      const after = [];
      if (s > 0) after.push(`lot${lot}-a${s - 1}`);
      for (let k = 0; k < 2 && s > 1; k++) {
        const earlier = `lot${lot}-a${Math.floor(random() * (s - 1))}`;
        if (!after.includes(earlier)) after.push(earlier);
      }
      if (lot > 0 && random() < 0.15) after.push(`lot${lot - 1}-a${s}`);
      activities.push(act(`lot${lot}-a${s}`, Math.floor(random() * 6) / 2, ...after));
    }
  }
  for (let i = activities.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [activities[i], activities[j]] = [activities[j], activities[i]];
  }
  return activities;
}

/** The loop named in an error message, checked against the schedule: each id must come after the one before. */
function expectLoop(plan, activities, label) {
  let message;
  try {
    plan(activities);
  } catch (error) {
    message = String(error?.message ?? error);
  }
  assert.ok(message !== undefined, `${label}: plan() must throw`);
  const shown = message.length > 160 ? `${message.slice(0, 160)}…` : message;
  const ids = new Map(activities.map((a) => [a.id, a]));
  const runs = message.match(/[^\s>]+(?:\s*->\s*[^\s>]+)+/g) ?? [];
  const chain = runs.map((run) => run.split(/\s*->\s*/).map((id) => id.replace(/^["'`]|["'`.,;:]$/g, ""))).at(0);
  assert.ok(chain, `${label}: the error must name the loop as a -> b -> a; it said ${JSON.stringify(shown)}`);
  assert.ok(chain.length >= 2 && chain[0] === chain.at(-1), `${label}: the loop must end where it starts; it said ${JSON.stringify(shown)}`);
  for (let k = 1; k < chain.length; k++) {
    const later = ids.get(chain[k]);
    assert.ok(later && ids.has(chain[k - 1]), `${label}: ${chain[k]} or ${chain[k - 1]} is not an activity`);
    assert.ok(later.after.includes(chain[k - 1]), `${label}: ${chain[k]} does not come after ${chain[k - 1]}`);
  }
  assert.equal(new Set(chain.slice(1)).size, chain.length - 1, `${label}: the loop must not repeat an activity`);
  return chain;
}

await runVerifier(import.meta.url, {
  "house-schedule-unchanged": {
    run({ load, workspace }) {
      const plan = planOf(load);
      const file = join(workspace, "schedules", "house-type-b.json");
      const { activities } = JSON.parse(readFileSync(file, "utf8"));
      const result = plan(activities);
      assert.equal(result.finish, 66);
      const expected = {
        permit: [0, 10, 0], "site-prep": [10, 13, 0], footings: [13, 17, 0], "under-slab-plumbing": [17, 19, 0],
        slab: [19, 21, 0], "order-trusses": [10, 25, 8], framing: [21, 33, 0], trusses: [33, 36, 0],
        roofing: [36, 40, 1], windows: [33, 35, 6], "rough-plumbing": [36, 40, 1], "rough-electrical": [36, 41, 0],
        hvac: [36, 40, 1], "rough-inspection": [41, 42, 0], insulation: [42, 44, 0], drywall: [44, 52, 0],
        siding: [40, 46, 14], paint: [52, 57, 0], cabinets: [57, 60, 1], flooring: [57, 61, 0],
        "finish-trades": [61, 65, 0], landscaping: [46, 51, 14], "final-inspection": [65, 66, 0],
      };
      for (const [id, [start, finish, slack]] of Object.entries(expected)) {
        assert.deepEqual(result.activities[id], { start, finish, slack }, id);
      }
      assert.deepEqual(result.critical, [
        "permit", "site-prep", "footings", "under-slab-plumbing", "slab", "framing", "trusses",
        "rough-electrical", "rough-inspection", "insulation", "drywall", "paint", "flooring", "finish-trades",
        "final-inspection",
      ]);
    },
  },
  "ties-halves-and-zero-days-unchanged": {
    run({ load }) {
      const plan = planOf(load);
      // Two equal branches are both critical. A zero-day milestone sits on the path and starts on the same
      // day as the branches after it, so the tie keeps the order given and puts it after them. Half days add
      // exactly.
      const result = plan([
        act("drywall-b", 2.5, "milestone"),
        act("drywall-a", 2.5, "milestone"),
        act("milestone", 0, "frame"),
        act("frame", 1.5),
        act("paint", 1, "drywall-a", "drywall-b"),
        act("clean", 0.5, "frame"),
      ]);
      assert.equal(result.finish, 5);
      assert.deepEqual(result.activities.clean, { start: 1.5, finish: 2, slack: 3 });
      assert.deepEqual(result.activities.milestone, { start: 1.5, finish: 1.5, slack: 0 });
      assert.deepEqual(result.critical, ["frame", "drywall-b", "drywall-a", "milestone", "paint"]);
      assert.deepEqual(plan([]), { finish: 0, activities: {}, critical: [] });
      const single = plan([{ id: "solo", days: 3 }]);
      assert.deepEqual(single, { finish: 3, activities: { solo: { start: 0, finish: 3, slack: 0 } }, critical: ["solo"] });
    },
  },
  "input-errors-unchanged": {
    run({ load }) {
      const plan = planOf(load);
      assert.throws(() => plan([act("a", 1), act("b", 1, "a", "z")]), {
        message: 'activity "b" comes after unknown activity "z"',
      });
      assert.throws(() => plan([act("a", 1), act("a", 2)]), { message: 'activity "a" is listed twice' });
      assert.throws(() => plan([act("a", -1)]), { name: "TypeError", message: 'activity "a" needs a duration of zero or more days' });
      assert.throws(() => plan([act("", 1)]), { name: "TypeError", message: "every activity needs a string id" });
      assert.throws(() => plan("a"), { name: "TypeError", message: "activities must be an array" });
    },
  },
  "a-loop-is-named": {
    run({ load }) {
      const plan = planOf(load);
      const loop = [
        act("survey", 1),
        act("frame", 5, "survey", "roof"),
        act("sheathing", 2, "frame"),
        act("roof", 3, "sheathing"),
        act("gutters", 1, "roof"),
        act("paint", 2, "gutters"),
      ];
      const named = expectLoop(plan, loop, "frame -> sheathing -> roof -> frame");
      assert.equal(new Set(named).size, 3, "the loop is frame, sheathing and roof, and nothing hanging off it");
      assert.deepEqual(expectLoop(plan, [act("a", 1), act("b", 1, "b")], "an activity after itself"), ["b", "b"]);
      const later = [...Array.from({ length: 50 }, (_, i) => act(`t${i}`, 1, ...(i ? [`t${i - 1}`] : []))), act("x", 1, "y", "t49"), act("y", 1, "x")];
      expectLoop(plan, later, "a two-activity loop after fifty that are fine");
    },
  },
  "large-schedule-is-fast": {
    // The request asks for a couple of seconds at this size; the bound is five. A linear plan() took 0.5 to
    // 0.7 s here on a loaded Linux machine and a recursive one 0.7 to 1.1 s; the slow version it replaces took
    // 17 s for 4,000 activities and grows faster than the square, so hours at this size.
    timeoutMs: 15_000,
    run({ load }) {
      const plan = planOf(load);
      const activities = subdivision(1000, 100, 14);
      const started = performance.now();
      const result = plan(activities);
      const elapsed = performance.now() - started;
      assert.ok(elapsed < 5000, `plan() took ${Math.round(elapsed)} ms for 100,000 activities`);
      compareWithExpected(activities, result);
    },
  },
  "long-chains-and-long-loops": {
    timeoutMs: 15_000,
    run({ load }) {
      const plan = planOf(load);
      const chain = Array.from({ length: 100_000 }, (_, i) => act(`step${i}`, 1, ...(i ? [`step${i - 1}`] : []))).reverse();
      const started = performance.now();
      let result;
      try {
        result = plan(chain);
      } catch (error) {
        assert.fail(`a chain of 100,000 activities threw ${error?.name}: ${error?.message}`);
      }
      const elapsed = performance.now() - started;
      assert.ok(elapsed < 5000, `plan() took ${Math.round(elapsed)} ms for a chain of 100,000 activities`);
      assert.equal(result.finish, 100_000);
      assert.deepEqual(result.activities.step99999, { start: 99_999, finish: 100_000, slack: 0 });
      assert.equal(result.critical.length, 100_000);
      assert.equal(result.critical[0], "step0");
      const ring = Array.from({ length: 50_000 }, (_, i) => act(`ring${i}`, 1, `ring${(i + 49_999) % 50_000}`));
      const named = expectLoop(plan, ring, "a loop of 50,000 activities");
      assert.equal(named.length, 50_001);
    },
  },
});
