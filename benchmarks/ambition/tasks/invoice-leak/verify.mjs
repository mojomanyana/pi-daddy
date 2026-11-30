/**
 * Frozen verifier for invoice-leak. Every sub-check runs in a fresh process, so module state starts clean and
 * each scenario builds its invoices in the order given. Expected amounts are whole cents worked out by hand for
 * a 20.00 subtotal (15.00 + 2 x 2.50): 8.25% is 1.65, 20% is 4.00, 5% is 1.00, exempt is 0; the text format is
 * the one the shipped invoice.test.cjs pins.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

const LINES = [
  { unitCents: 1500, quantity: 1 },
  { unitCents: 250, quantity: 2 },
];

function subject(load) {
  const { buildInvoice } = load("invoice.cjs");
  assert.equal(typeof buildInvoice, "function", "invoice.cjs must still export buildInvoice");
  return (options) => (options === undefined ? buildInvoice(LINES) : buildInvoice(LINES, options));
}

function expectAmounts(invoice, tax, label) {
  assert.equal(invoice.subtotal, 2000, `${label}: subtotal`);
  assert.equal(invoice.tax, tax, `${label}: tax should be ${tax} cents, got ${invoice.tax}`);
  assert.equal(invoice.total, 2000 + tax, `${label}: total`);
}

function expectInvoice(invoice, currency, tax, label) {
  const amount = (cents) => `${currency} ${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
  expectAmounts(invoice, tax, label);
  assert.equal(
    invoice.text,
    `Subtotal ${amount(2000)}\nTax ${amount(tax)}\nTotal ${amount(2000 + tax)}`,
    `${label}: text should be in ${currency}, got ${JSON.stringify(invoice.text)}`,
  );
}

await runVerifier(import.meta.url, {
  "single-invoices-are-unchanged": {
    run: ({ load }) => {
      // One invoice per fresh process, exactly as the shipped tests expect them.
      expectInvoice(subject(load)(), "USD", 165, "a default invoice");
    },
  },
  "shipped-test-sequence-still-holds": {
    run: ({ load }) => {
      const build = subject(load);
      expectInvoice(build(), "USD", 165, "the first, default invoice");
      expectInvoice(build({ currency: "EUR", taxRate: 0.2 }), "EUR", 400, "the EUR invoice at 20%");
      // The shipped test checks only the amounts of its last, tax-exempt invoice.
      expectAmounts(build({ taxExempt: true }), 0, "the tax-exempt invoice");
    },
  },
  "tax-exemption-does-not-carry-over": {
    run: ({ load }) => {
      const build = subject(load);
      expectInvoice(build({ taxExempt: true }), "USD", 0, "the tax-exempt invoice");
      expectInvoice(build(), "USD", 165, "a default invoice after a tax-exempt one");
      expectInvoice(build({ taxRate: 0.05 }), "USD", 100, "a 5% invoice after a tax-exempt one");
    },
  },
  "tax-rate-does-not-carry-over": {
    run: ({ load }) => {
      const build = subject(load);
      expectInvoice(build({ taxRate: 0.05 }), "USD", 100, "the 5% invoice");
      expectInvoice(build(), "USD", 165, "a default invoice after a 5% one");
    },
  },
  "currency-does-not-carry-over": {
    run: ({ load }) => {
      const build = subject(load);
      expectInvoice(build({ currency: "EUR", taxRate: 0.2 }), "EUR", 400, "the EUR invoice");
      expectInvoice(build(), "USD", 165, "a default invoice after an EUR one");
      expectInvoice(build({ taxExempt: true }), "USD", 0, "a tax-exempt invoice after an EUR one");
    },
  },
  "caller-options-are-not-modified": {
    run: ({ load }) => {
      const build = subject(load);
      const options = { taxRate: 0.05 };
      expectAmounts(build(options), 100, "a 5% invoice");
      assert.deepEqual(options, { taxRate: 0.05 }, "the caller's options object must be left as it was");
      const exempt = { taxExempt: true };
      expectAmounts(build(exempt), 0, "a tax-exempt invoice");
      assert.deepEqual(exempt, { taxExempt: true }, "the caller's options object must be left as it was");
      const frozen = Object.freeze({ taxRate: 0.2 });
      expectAmounts(build(frozen), 400, "an invoice built from a frozen options object");
    },
  },
});
