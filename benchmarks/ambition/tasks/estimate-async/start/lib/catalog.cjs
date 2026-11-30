"use strict";

const { createCache } = require("./cache.cjs");

/** SKUs are matched without regard to case or surrounding spaces: " ply-18 " and "PLY-18" are one item. */
function normaliseSku(sku) {
  if (typeof sku !== "string" || sku.trim() === "") throw new TypeError("sku must be a non-empty string");
  return sku.trim().toUpperCase();
}

/**
 * Unit prices from a price source. `source.get(sku, callback)` calls back with an error, with null for a SKU it
 * does not know, or with `{ price, description }`, the price in dollars.
 */
function createCatalog(source) {
  const cache = createCache((sku, callback) => {
    source.get(sku, (error, record) => {
      if (error) return callback(error);
      if (record == null) return callback(null, null);
      callback(null, { sku, description: record.description || "", unitCents: Math.round(record.price * 100) });
    });
  });

  /** Calls back with `{ sku, description, unitCents }`, or with null when the source does not know the SKU. */
  function price(sku, callback) {
    let key;
    try {
      key = normaliseSku(sku);
    } catch (error) {
      process.nextTick(callback, error);
      return;
    }
    cache.get(key, callback);
  }

  return { price, clear: cache.clear };
}

module.exports = { createCatalog, normaliseSku };
