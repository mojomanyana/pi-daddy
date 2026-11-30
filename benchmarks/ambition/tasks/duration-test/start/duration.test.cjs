const assert = require("assert");
const { parseDuration } = require("./duration.cjs");

assert.strictEqual(parseDuration("90s"), 90000);
assert.strictEqual(parseDuration("15m"), 900000);
assert.strictEqual(parseDuration("1m30s"), 90000);
assert.strictEqual(parseDuration("1h"), 3600000);
assert.strictEqual(parseDuration("1h30m"), 5400000);
assert.throws(() => parseDuration("soon"));
assert.throws(() => parseDuration(""));

console.log("duration tests passed");
