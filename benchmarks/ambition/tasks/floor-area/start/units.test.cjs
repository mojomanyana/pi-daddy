"use strict";

const assert = require("node:assert/strict");
const { parseLength } = require("./units.cjs");

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);
close(parseLength("12'"), 3.6576);
close(parseLength(`12' 6"`), 3.81);
close(parseLength(`12'6"`), 3.81);
close(parseLength(`6 1/2"`), 0.1651);
close(parseLength("12 ft 6 in"), 3.81);
close(parseLength("3.2m"), 3.2);
close(parseLength("450mm"), 0.45);
close(parseLength("-45cm"), -0.45);
assert.throws(() => parseLength("12"), /give a unit/);
assert.throws(() => parseLength(""), /give a unit/);
console.log("units tests passed");
