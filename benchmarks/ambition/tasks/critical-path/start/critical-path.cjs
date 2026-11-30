"use strict";

/**
 * Critical path for a construction schedule.
 *
 * An activity is `{ id, days, after }`: a unique id, its duration in working days (zero or more, halves
 * allowed), and the ids of the activities it must wait for. `plan(activities)` returns
 *
 *   finish       the day the whole schedule finishes
 *   activities   for every id: { start, finish, slack }, earliest start and finish, and how many days it can
 *                slip without moving the overall finish
 *   critical     the ids with no slack, ordered by start day, then in the order they were given
 */
function plan(activities) {
  if (!Array.isArray(activities)) throw new TypeError("activities must be an array");
  for (const activity of activities) {
    if (!activity || typeof activity.id !== "string" || activity.id === "") {
      throw new TypeError("every activity needs a string id");
    }
    if (typeof activity.days !== "number" || !(activity.days >= 0) || !Number.isFinite(activity.days)) {
      throw new TypeError(`activity "${activity.id}" needs a duration of zero or more days`);
    }
    if (activities.filter((other) => other.id === activity.id).length > 1) {
      throw new Error(`activity "${activity.id}" is listed twice`);
    }
    for (const before of activity.after ?? []) {
      if (!activities.find((other) => other.id === before)) {
        throw new Error(`activity "${activity.id}" comes after unknown activity "${before}"`);
      }
    }
  }

  // Forward pass: keep sweeping until every activity whose predecessors are done has been scheduled.
  const result = {};
  let done = 0;
  while (done < activities.length) {
    let progress = false;
    for (const activity of activities) {
      if (result[activity.id]) continue;
      const after = activity.after ?? [];
      if (!after.every((before) => result[before])) continue;
      const start = after.reduce((latest, before) => Math.max(latest, result[before].finish), 0);
      result[activity.id] = { start, finish: start + activity.days, slack: 0 };
      done++;
      progress = true;
    }
    if (!progress) throw new Error("schedule has a cycle");
  }
  const finish = activities.reduce((latest, activity) => Math.max(latest, result[activity.id].finish), 0);

  // Backward pass: the latest an activity may finish is the earliest latest-start among those waiting for it.
  const latestFinish = {};
  let settled = 0;
  while (settled < activities.length) {
    for (const activity of activities) {
      if (activity.id in latestFinish) continue;
      const waiting = activities.filter((other) => (other.after ?? []).includes(activity.id));
      if (!waiting.every((other) => other.id in latestFinish)) continue;
      latestFinish[activity.id] = waiting.reduce(
        (earliest, other) => Math.min(earliest, latestFinish[other.id] - other.days),
        finish,
      );
      settled++;
    }
  }
  for (const activity of activities) {
    result[activity.id].slack = latestFinish[activity.id] - result[activity.id].finish;
  }

  const order = new Map(activities.map((activity, index) => [activity.id, index]));
  const critical = activities
    .filter((activity) => result[activity.id].slack === 0)
    .map((activity) => activity.id)
    .sort((a, b) => result[a].start - result[b].start || order.get(a) - order.get(b));
  return { finish, activities: result, critical };
}

module.exports = { plan };
