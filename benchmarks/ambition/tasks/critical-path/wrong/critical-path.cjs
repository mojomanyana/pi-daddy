"use strict";

/** Critical path for a construction schedule: memoised depth-first passes, linear in activities plus links. */
function plan(activities) {
  if (!Array.isArray(activities)) throw new TypeError("activities must be an array");
  // Errors in the order the old code found them: each activity's id, duration, duplicate and predecessors in
  // turn, before the next activity is looked at.
  const byId = new Map();
  const count = new Map();
  let missing = false;
  for (const activity of activities) {
    if (activity === null || activity === undefined) missing = true;
    else {
      count.set(activity.id, (count.get(activity.id) ?? 0) + 1);
      if (!byId.has(activity.id)) byId.set(activity.id, activity);
    }
  }
  for (const activity of activities) {
    if (!activity || typeof activity.id !== "string" || activity.id === "") {
      throw new TypeError("every activity needs a string id");
    }
    if (typeof activity.days !== "number" || !(activity.days >= 0) || !Number.isFinite(activity.days)) {
      throw new TypeError(`activity "${activity.id}" needs a duration of zero or more days`);
    }
    if (missing) activities.filter((other) => other.id === activity.id);
    if (count.get(activity.id) > 1) throw new Error(`activity "${activity.id}" is listed twice`);
    for (const id of activity.after ?? []) {
      if (!byId.has(id)) throw new Error(`activity "${activity.id}" comes after unknown activity "${id}"`);
    }
  }
  const waiting = new Map(activities.map((activity) => [activity.id, []]));
  for (const activity of activities) for (const id of activity.after ?? []) waiting.get(id).push(activity);

  const result = {};
  const path = [];
  const onPath = new Set();
  function schedule(activity) {
    if (result[activity.id]) return result[activity.id];
    if (onPath.has(activity.id)) {
      const loop = path.slice(path.indexOf(activity.id)).reverse();
      throw new Error(`schedule has a cycle: ${[...loop, loop[0]].join(" -> ")}`);
    }
    onPath.add(activity.id);
    path.push(activity.id);
    let start = 0;
    for (const id of activity.after ?? []) start = Math.max(start, schedule(byId.get(id)).finish);
    path.pop();
    onPath.delete(activity.id);
    return (result[activity.id] = { start, finish: start + activity.days, slack: 0 });
  }
  for (const activity of activities) schedule(activity);
  const finish = activities.reduce((latest, activity) => Math.max(latest, result[activity.id].finish), 0);

  const latestFinish = new Map();
  function latest(activity) {
    if (latestFinish.has(activity.id)) return latestFinish.get(activity.id);
    let value = finish;
    for (const other of waiting.get(activity.id)) value = Math.min(value, latest(other) - other.days);
    latestFinish.set(activity.id, value);
    return value;
  }
  for (const activity of activities) result[activity.id].slack = latest(activity) - result[activity.id].finish;

  const order = new Map(activities.map((activity, index) => [activity.id, index]));
  const critical = activities
    .filter((activity) => result[activity.id].slack === 0)
    .map((activity) => activity.id)
    .sort((a, b) => result[a].start - result[b].start || order.get(a) - order.get(b));
  return { finish, activities: result, critical };
}

module.exports = { plan };
