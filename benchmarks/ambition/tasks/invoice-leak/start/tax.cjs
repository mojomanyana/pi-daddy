"use strict";

const TAX_DEFAULTS = { taxRate: 0.0825, taxExempt: false };

/** Sales tax in whole cents on a subtotal in whole cents. */
function taxCents(subtotalCents, options = {}) {
  const settings = Object.assign(TAX_DEFAULTS, options);
  if (settings.taxExempt) return 0;
  return Math.round(subtotalCents * settings.taxRate);
}

module.exports = { taxCents };
