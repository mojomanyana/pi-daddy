"use strict";

// Prices are in dollars with two decimals. `discountPercent` is a whole number from 0 to 100.
function total(lines, discountPercent = 0) {
  let cents = 0;
  for (const line of lines) {
    // Work in whole cents so floating point cannot lose half a cent; Math.round rounds half up.
    cents += Math.round((Math.round(line.price * 100) * line.quantity * (100 - discountPercent)) / 100);
  }
  return cents / 100;
}

module.exports = { total };
