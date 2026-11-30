"use strict";

const { createCatalog, normaliseSku } = require("./catalog.cjs");

function checkLines(lines) {
  if (!Array.isArray(lines)) return new TypeError("lines must be an array");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const where = `line ${index + 1}`;
    if (!line || typeof line !== "object") return new TypeError(`${where}: must be an object`);
    try {
      normaliseSku(line.sku);
    } catch {
      return new TypeError(`${where}: sku must be a non-empty string`);
    }
    if (typeof line.quantity !== "number" || !Number.isFinite(line.quantity) || line.quantity <= 0) {
      return new TypeError(`${where}: quantity must be a positive number`);
    }
  }
  return null;
}

function createEstimator(source) {
  const catalog = createCatalog(source);

  /**
   * Prices every line of a job. All lookups are started together. When every one has finished, calls back with
   * `{ lines, missing, totalCents }`: priced lines in the order given, the SKUs the source did not know (each
   * once, in line order), and the total in cents. If any lookup failed, calls back with the error of the
   * earliest failing line instead, with `line` (1-based) and `sku` added to it.
   */
  function estimate(lines, callback) {
    const invalid = checkLines(lines);
    if (invalid) {
      process.nextTick(callback, invalid);
      return;
    }
    if (lines.length === 0) {
      process.nextTick(callback, null, null);
      return;
    }
    const items = new Array(lines.length);
    const errors = new Array(lines.length);
    let pending = lines.length;
    lines.forEach((line, index) => {
      catalog.price(line.sku, (error, item) => {
        if (error) errors[index] = error;
        else items[index] = item;
        if (--pending > 0) return;
        for (let i = 0; i < lines.length; i++) {
          if (errors[i]) {
            errors[i].line = i + 1;
            errors[i].sku = normaliseSku(lines[i].sku);
            callback(errors[i]);
            return;
          }
        }
        const priced = [];
        const missing = [];
        let totalCents = 0;
        lines.forEach((entry, i) => {
          const found = items[i];
          if (!found) {
            const sku = normaliseSku(entry.sku);
            if (!missing.includes(sku)) missing.push(sku);
            return;
          }
          const cents = Math.round(found.unitCents * entry.quantity);
          priced.push({ ...found, quantity: entry.quantity, cents });
          totalCents += cents;
        });
        callback(null, { lines: priced, missing, totalCents });
      });
    });
  }

  return { price: catalog.price, estimate, clear: catalog.clear };
}

module.exports = { createEstimator };
