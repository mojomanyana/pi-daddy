"use strict";

/** `node report.cjs schedules/house-type-b.json` prints the finish day and the critical activities. */
const { readFileSync } = require("node:fs");
const { plan } = require("./critical-path.cjs");

const schedule = JSON.parse(readFileSync(process.argv[2], "utf8"));
const started = Date.now();
const result = plan(schedule.activities);
console.log(`${schedule.name}: finishes on day ${result.finish} (${Date.now() - started} ms)`);
for (const id of result.critical) {
  const { start, finish } = result.activities[id];
  console.log(`  ${String(start).padStart(5)} - ${String(finish).padEnd(5)} ${id}`);
}
