"use strict";

const assert = require("node:assert/strict");
const { total } = require("./cart.cjs");

assert.equal(total([]), 0);
assert.equal(total([{ price: 10, quantity: 2 }]), 20);
assert.equal(total([{ price: 4.5, quantity: 2 }], 10), 8.1);
assert.equal(total([{ price: 19.99, quantity: 3 }], 15), 50.97);
console.log("cart tests passed");
