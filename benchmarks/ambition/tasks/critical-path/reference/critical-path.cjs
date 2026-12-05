"use strict";

/**
 * Critical path for a construction schedule, in time proportional to activities plus links.
 * Same results and errors as before; a loop is reported by naming the activities in it.
 */
function plan(activities) {
  if (!Array.isArray(activities)) throw new TypeError("activities must be an array");
  // Errors in the order the old code found them: each activity's id, duration, duplicate and predecessors in
  // turn, before the next activity is looked at. The lookups are prepared first so that order costs nothing.
  const index = new Map();
  const count = new Map();
  let missing = false;
  for (const activity of activities) {
    if (activity === null || activity === undefined) missing = true;
    else count.set(activity.id, (count.get(activity.id) ?? 0) + 1);
  }
  activities.forEach((activity, at) => {
    if (activity && !index.has(activity.id)) index.set(activity.id, at);
  });
  const before = [];
  for (const activity of activities) {
    if (!activity || typeof activity.id !== "string" || activity.id === "") {
      throw new TypeError("every activity needs a string id");
    }
    if (typeof activity.days !== "number" || !(activity.days >= 0) || !Number.isFinite(activity.days)) {
      throw new TypeError(`activity "${activity.id}" needs a duration of zero or more days`);
    }
    // The old duplicate check read every activity's id, so a missing activity failed there, as it does here.
    if (missing) activities.filter((other) => other.id === activity.id);
    if (count.get(activity.id) > 1) throw new Error(`activity "${activity.id}" is listed twice`);
    before.push(
      (activity.after ?? []).map((id) => {
        const at = index.get(id);
        if (at === undefined) throw new Error(`activity "${activity.id}" comes after unknown activity "${id}"`);
        return at;
      }),
    );
  }
  const n = activities.length;
  const waiting = Array.from({ length: n }, () => []);
  const blockers = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    for (const b of before[i]) waiting[b].push(i);
    blockers[i] = before[i].length;
  }

  // Forward pass in topological order (Kahn).
  const order = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) if (blockers[i] === 0) order[tail++] = i;
  const start = new Float64Array(n);
  const end = new Float64Array(n);
  while (head < tail) {
    const i = order[head++];
    end[i] = start[i] + activities[i].days;
    for (const w of waiting[i]) {
      if (end[i] > start[w]) start[w] = end[i];
      if (--blockers[w] === 0) order[tail++] = w;
    }
  }
  if (tail < n) throw new Error(`schedule has a cycle: ${describeLoop(activities, before, blockers)}`);

  let finish = 0;
  for (let i = 0; i < n; i++) if (end[i] > finish) finish = end[i];

  // Backward pass in reverse topological order.
  const latestFinish = new Float64Array(n).fill(finish);
  for (let k = n - 1; k >= 0; k--) {
    const i = order[k];
    const latestStart = latestFinish[i] - activities[i].days;
    for (const b of before[i]) if (latestStart < latestFinish[b]) latestFinish[b] = latestStart;
  }

  const result = {};
  const critical = [];
  for (let i = 0; i < n; i++) {
    const slack = latestFinish[i] - end[i];
    result[activities[i].id] = { start: start[i], finish: end[i], slack };
    if (slack === 0) critical.push(i);
  }
  critical.sort((a, b) => start[a] - start[b] || a - b);
  return { finish, activities: result, critical: critical.map((i) => activities[i].id) };
}

/**
 * Every activity Kahn could not schedule waits on at least one other it could not schedule, so walking back
 * through those from any of them must revisit one: that stretch is a loop. Returned in the order the work
 * would run, each activity coming after the one before it.
 */
function describeLoop(activities, before, blockers) {
  const stuck = (i) => blockers[i] > 0;
  let at = blockers.findIndex((count) => count > 0);
  const seenAt = new Map();
  const walk = [];
  while (!seenAt.has(at)) {
    seenAt.set(at, walk.length);
    walk.push(at);
    at = before[at].find(stuck);
  }
  const loop = walk.slice(seenAt.get(at)).reverse();
  return [...loop, loop[0]].map((i) => activities[i].id).join(" -> ");
}

module.exports = { plan };
