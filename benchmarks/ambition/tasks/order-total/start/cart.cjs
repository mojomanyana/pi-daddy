"use strict";

// Prices are in dollars with two decimals. `discountPercent` is a whole number from 0 to 100.
function total(lines, discountPercent = 0) {
  let sum = 0;
  for (const line of lines) {
    sum += line.price * line.quantity * (1 - discountPercent / 100);
  }
  return Number(sum.toFixed(2));
}

module.exports = { total };
