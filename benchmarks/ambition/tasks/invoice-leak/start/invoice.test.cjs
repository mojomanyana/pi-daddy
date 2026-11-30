"use strict";

const assert = require("node:assert/strict");
const { buildInvoice } = require("./invoice.cjs");

const lines = [
  { unitCents: 1500, quantity: 1 },
  { unitCents: 250, quantity: 2 },
];

const standard = buildInvoice(lines);
assert.equal(standard.subtotal, 2000);
assert.equal(standard.tax, 165);
assert.equal(standard.total, 2165);
assert.equal(standard.text, "Subtotal USD 20.00\nTax USD 1.65\nTotal USD 21.65");

const euro = buildInvoice(lines, { currency: "EUR", taxRate: 0.2 });
assert.equal(euro.tax, 400);
assert.equal(euro.text, "Subtotal EUR 20.00\nTax EUR 4.00\nTotal EUR 24.00");

const exempt = buildInvoice(lines, { taxExempt: true });
assert.equal(exempt.tax, 0);
assert.equal(exempt.total, 2000);

console.log("invoice tests passed");
