"use strict";

/**
 * Pushes each customer's price updates to the supplier portal. The portal allows 4 requests in flight and
 * 10 new requests per second across all of our customers, and answers 429 when we go over. Today this
 * fires everything at once.
 */
async function syncAll(api, updatesByCustomer) {
  const jobs = [];
  for (const [customer, updates] of Object.entries(updatesByCustomer)) {
    for (const update of updates) jobs.push(api.push(customer, update));
  }
  return Promise.allSettled(jobs);
}

module.exports = { syncAll };
