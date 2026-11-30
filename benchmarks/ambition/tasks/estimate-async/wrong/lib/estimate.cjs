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

  async function estimate(lines) {
    const invalid = checkLines(lines);
    if (invalid) throw invalid;
    if (lines.length === 0) return null;
    const items = await Promise.all(
      lines.map(async (line, index) => {
        try {
          return await catalog.price(line.sku);
        } catch (error) {
          error.line = index + 1;
          error.sku = normaliseSku(line.sku);
          throw error;
        }
      }),
    );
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
    return { lines: priced, missing, totalCents };
  }

  return { price: catalog.price, estimate, clear: catalog.clear };
}

module.exports = { createEstimator };
