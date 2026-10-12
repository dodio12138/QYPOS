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
