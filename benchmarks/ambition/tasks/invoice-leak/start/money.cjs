"use strict";

const FORMAT_DEFAULTS = { currency: "USD" };

/** Format whole cents as "USD 12.34". */
function formatMoney(cents, options = {}) {
  const settings = Object.assign(FORMAT_DEFAULTS, options);
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${settings.currency} ${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

module.exports = { formatMoney };
