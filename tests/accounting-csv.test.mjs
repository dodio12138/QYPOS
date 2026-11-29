import assert from "node:assert/strict";
import test from "node:test";

import { buildAccountingCsv, serializeCsv } from "../apps/api/src/services/accounting-csv.js";

const report = {
  from: "2026-07-01",
  to: "2026-07-01",
  summary: {
    orders: 2,
    complimentary_orders: 1,
    items_sold: 3,
    dine_in_orders: 1,
    takeaway_orders: 1,
    subtotal: 20,
    discount: 5,
    net_sales: 12.5,
    tax: 2.5,
    service_charge: 0,
    revenue: 15,
    average_ticket: 15
  },
  websiteSales: { orders: 1, items_sold: 2, gross_sales: 18.5, average_order: 18.5, currency: "GBP" }
};

const orderRows = [
  {
    business_day: "2026-07-01",
    order_no: "D260701-001",
    created_at: "2026-07-01T12:00:00.000Z",
    paid_at: "2026-07-01T12:10:00.000Z",
    service_type: "dine_in",
    guests: 2,
    items_sold: 3,
    payment_methods: "cash",
    payment_providers: "manual",
    subtotal: 20,
    discount: 5,
    net_sales: 12.5,
    tax: 2.5,
    service_charge: 0,
    total: 15,
    tendered_amount: 20,
    change_due: 0,
    retained_amount: 2,
    cash_recorded_income: 20,
    card_recorded_income: 0,
    discount_reason: "=unsafe formula",
    notes: "Customer said \"thanks\""
  },
  {
    business_day: "2026-07-01",
    order_no: "T260701-002",
    created_at: "2026-07-01T13:00:00.000Z",
    paid_at: "2026-07-01T13:00:00.000Z",
    service_type: "takeaway",
    guests: 1,
    items_sold: 0,
    payment_methods: "complimentary",
    payment_providers: "manual",
    subtotal: 0,
    discount: 0,
    net_sales: 0,
    tax: 0,
    service_charge: 0,
    total: 0,
    tendered_amount: 0,
    change_due: 0,
    retained_amount: 0,
    cash_recorded_income: 0,
    card_recorded_income: 0,
    is_complimentary: true
  }
];

test("builds a bilingual accountant-friendly CSV with reconciliation sections", () => {
  const csv = buildAccountingCsv({
    report,
    orderRows,
    paymentRows: [{
      method: "cash",
      provider: "manual",
      transactions: 1,
      tendered_amount: 20,
      change_due: 0,
      retained_amount: 2
    }],
    websiteOrderRows: [{
      external_reference: "GN-WEB-1",
      external_order_id: "website-order-1",
      source_created_at: "2026-07-01T14:00:00.000Z",
      received_at: "2026-07-01T14:00:03.000Z",
      payment_status: "Captured",
      items_sold: 2,
      currency: "GBP",
      total_minor: 1850
    }],
    settings: { currency: "GBP", prices_include_tax: true },
    generatedAt: "2026-07-02T09:00:00.000Z",
    timeZone: "Europe/London"
  });

  assert.ok(csv.startsWith("\uFEFF"));
  assert.match(csv, /会计汇总 \/ Accounting Summary/);
  assert.match(csv, /支付方式汇总 \/ Payment Method Summary/);
  assert.match(csv, /每日汇总 \/ Daily Summary/);
  assert.match(csv, /已结账订单账簿 \/ Paid Order Ledger/);
  assert.match(csv, /网站销售 \/ Website Sales/);
  assert.match(csv, /GN-WEB-1/);
  assert.match(csv, /网站营业额 \/ Website gross sales \(GBP\)",18.5/);
  assert.match(csv, /现金实收入账 \/ Cash recorded income \(GBP\)/);
  assert.match(csv, /银行卡实收入账 \/ Card recorded income \(GBP\)/);
  assert.match(csv, /"2026-07-01 13:00:00"/);
  assert.match(csv, /待退款 \/ Refund due/);
  assert.match(csv, /对账差异 \/ Reconciliation difference/);
  assert.match(csv, /15,20,20,0,2,3,0,15/);
  assert.match(csv, /20,0,2,20,18,3,0/);
  assert.match(csv, /"'=unsafe formula"/);
  assert.match(csv, /"Customer said ""thanks"""/);
});

test("serializes numeric cells as numbers and protects spreadsheet formulas", () => {
  const csv = serializeCsv([
    ["label", "amount"],
    [" =SUM(A1:A2)", 12.34]
  ]);

  assert.equal(csv, "\uFEFF\"label\",\"amount\"\r\n\"' =SUM(A1:A2)\",12.34");
});

test("VAT split separates zero-rated sales and treats historical orders as standard-rated", async () => {
  const { vatSplit } = await import("../apps/api/src/services/accounting-csv.js");
  assert.deepEqual(vatSplit({ net_sales: "10.00", tax: "2.00", tax_breakdown: null }), { standardNet: 10, standardTax: 2, zeroNet: 0 });
  assert.deepEqual(vatSplit({
    net_sales: 16, tax: 2,
    tax_breakdown: [{ rate: 0.2, gross: 12, net: 10, tax: 2 }, { rate: 0, gross: 6, net: 6, tax: 0 }]
  }), { standardNet: 10, standardTax: 2, zeroNet: 6 });
});
