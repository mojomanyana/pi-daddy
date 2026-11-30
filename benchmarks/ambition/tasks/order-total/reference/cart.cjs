"use strict";

// Prices are in dollars with two decimals. `discountPercent` is a whole number from 0 to 100.
function total(lines, discountPercent = 0) {
  let cents = 0;
  for (const line of lines) {
    cents += Math.round(line.price * 100) * line.quantity;
  }
  // Whole cents times a whole percentage is exact. Adding 50 before the division rounds half a cent up,
  // once, on the order total.
  return Math.floor((cents * (100 - discountPercent) + 50) / 100) / 100;
}

module.exports = { total };
