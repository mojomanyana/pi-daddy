"use strict";

const { taxCents } = require("./tax.cjs");
const { formatMoney } = require("./money.cjs");

/**
 * Build an invoice from lines of { unitCents, quantity }.
 * Options: taxRate (default 0.0825), taxExempt (default false), currency (default "USD").
 */
function buildInvoice(lines, options = {}) {
  const subtotal = lines.reduce((sum, line) => sum + line.unitCents * line.quantity, 0);
  const tax = taxCents(subtotal, options);
  const total = subtotal + tax;
  const text = [
    `Subtotal ${formatMoney(subtotal, options)}`,
    `Tax ${formatMoney(tax, options)}`,
    `Total ${formatMoney(total, options)}`,
  ].join("\n");
  return { subtotal, tax, total, text };
}

module.exports = { buildInvoice };
