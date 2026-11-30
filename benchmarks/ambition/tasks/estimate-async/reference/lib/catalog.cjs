"use strict";

const { createCache } = require("./cache.cjs");

function normaliseSku(sku) {
  if (typeof sku !== "string" || sku.trim() === "") throw new TypeError("sku must be a non-empty string");
  return sku.trim().toUpperCase();
}

function createCatalog(source) {
  const cache = createCache(async (sku) => {
    const record = await source.get(sku);
    if (record == null) return null;
    return { sku, description: record.description || "", unitCents: Math.round(record.price * 100) };
  });

  async function price(sku) {
    return cache.get(normaliseSku(sku));
  }

  return { price, clear: cache.clear };
}

module.exports = { createCatalog, normaliseSku };
