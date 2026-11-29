import test from "node:test";
import assert from "node:assert/strict";

const { buildReceiptDoc } = await import("../apps/printer-service/src/worker.js");

test("receipt prints locked promotion line and order discount breakdown", () => {
  const doc = buildReceiptDoc({
    order: {
      order_no: "A-1", service_type: "takeaway", created_at: "2026-10-12T12:00:00.000Z",
      subtotal: 20, promotion_discount: 4, discount: 5, tax: 0, service_charge: 0, total: 15
    },
    items: [{
      name_i18n: { "zh-CN": "牛肉面", "en-GB": "Beef noodles" }, quantity: 2, unit_price: 10,
      modifiers: [], promotion_name_i18n: { "zh-CN": "午市八折", "en-GB": "Lunch offer" },
      promotion_discount_rate: 8, promotion_discount: 4
    }],
    payments: [], settings: { locale: "en-GB", currency: "GBP" }, table: null
  });
  const text = doc.flatMap((entry) => entry.type === "row" ? entry.cols.map((column) => column.text) : [entry.text]).join("\n");

  assert.match(text, /Lunch offer/);
  assert.match(text, /Original/);
  assert.match(text, /Promotion/);
  assert.match(text, /Manual/);
  assert.match(text, /Discount/);
  assert.match(text, /TOTAL/);
});

function receiptText(order) {
  const doc = buildReceiptDoc({
    order: { order_no: "A-2", created_at: "2026-10-12T12:00:00.000Z", subtotal: 10, tax: 0, total: 10, ...order },
    items: [{ name_i18n: { "en-GB": "Beef noodles" }, quantity: 1, unit_price: 10, modifiers: [] }],
    payments: [], settings: { locale: "en-GB", currency: "GBP", service_charge_rate: 0.15 }, table: null
  });
  return doc.flatMap((entry) => entry.type === "row" ? entry.cols.map((column) => column.text) : [entry.text]).join("\n");
}

test("service-charge-exempt takeaway receipts omit the zero service charge line", () => {
  assert.doesNotMatch(receiptText({ service_type: "takeaway", service_charge: 0, service_charge_exempt: true }), /Service/);
});

test("receipts still print the service charge line when it applies", () => {
  assert.match(receiptText({ service_type: "dine_in", service_charge: 1.5, total: 11.5, service_charge_exempt: false }), /Service \(15%\)/);
  // Takeaway with a manually re-enabled charge must still show it.
  assert.match(receiptText({ service_type: "takeaway", service_charge: 1.5, total: 11.5, service_charge_exempt: true }), /Service/);
});

test("receipts mark zero-rated lines and print one VAT line per rate", () => {
  const doc = buildReceiptDoc({
    order: {
      order_no: "A-3", service_type: "takeaway", created_at: "2026-10-12T12:00:00.000Z",
      subtotal: 18, tax: 2, total: 18, service_charge: 0, service_charge_exempt: true,
      tax_breakdown: [{ rate: 0.2, gross: 12, net: 10, tax: 2 }, { rate: 0, gross: 6, net: 6, tax: 0 }]
    },
    items: [
      { name_i18n: { "en-GB": "Hot noodles" }, quantity: 1, unit_price: 12, modifiers: [], vat_rate: null },
      { name_i18n: { "en-GB": "Cold noodles" }, quantity: 1, unit_price: 6, modifiers: [], vat_rate: "0.0000" }
    ],
    payments: [], settings: { locale: "en-GB", currency: "GBP", tax_rate: 0.2, prices_include_tax: true, show_tax_on_receipt: true }, table: null
  });
  const text = doc.flatMap((entry) => entry.type === "row" ? entry.cols.map((column) => column.text) : [entry.text]).join("\n");
  assert.equal((text.match(/Z {2}零税率 VAT 0%/g) || []).length, 1);
  assert.match(text, /VAT 20% 含 incl\. £12\.00/);
  assert.match(text, /Z VAT 0% 含 incl\. £6\.00/);
});

test("single-rate receipts keep the original VAT line", () => {
  const doc = buildReceiptDoc({
    order: { order_no: "A-4", service_type: "dine_in", created_at: "2026-10-12T12:00:00.000Z", subtotal: 12, tax: 2, total: 12,
      tax_breakdown: [{ rate: 0.2, gross: 12, net: 10, tax: 2 }] },
    items: [{ name_i18n: { "en-GB": "Hot noodles" }, quantity: 1, unit_price: 12, modifiers: [] }],
    payments: [], settings: { locale: "en-GB", currency: "GBP", tax_rate: 0.2, prices_include_tax: true, show_tax_on_receipt: true }, table: null
  });
  const text = doc.flatMap((entry) => entry.type === "row" ? entry.cols.map((column) => column.text) : [entry.text]).join("\n");
  assert.match(text, /VAT \(含 incl\. 20%\)/);
  assert.doesNotMatch(text, /零税率/);
});
