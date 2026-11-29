import assert from "node:assert/strict";
import test from "node:test";

import {
  buildAccountingWorkbookSheets,
  buildAccountingXlsx,
  styleSheetRows
} from "../apps/api/src/services/accounting-xlsx.js";

const options = {
  report: {
    from: "2026-07-01",
    to: "2026-07-01",
    summary: {
      orders: 1,
      complimentary_orders: 0,
      items_sold: 1,
      dine_in_orders: 1,
      takeaway_orders: 0,
      subtotal: 12,
      discount: 0,
      net_sales: 10,
      tax: 2,
      service_charge: 0,
      revenue: 12,
      average_ticket: 12
    },
    websiteSales: { orders: 1, items_sold: 2, gross_sales: 18.5, average_order: 18.5, currency: "GBP" }
  },
  orderRows: [{
    business_day: "2026-07-01",
    order_no: "D260701-001",
    created_at: "2026-07-01T11:00:00.000Z",
    paid_at: "2026-07-01T11:05:00.000Z",
    service_type: "dine_in",
    guests: 2,
    items_sold: 1,
    payment_methods: "card",
    payment_providers: "manual",
    subtotal: 12,
    discount: 0,
    net_sales: 10,
    tax: 2,
    service_charge: 0,
    total: 12,
    tendered_amount: 12,
    change_due: 0,
    retained_amount: 0,
    cash_recorded_income: 0,
    card_recorded_income: 12
  }],
  paymentRows: [{
    method: "card",
    provider: "manual",
    transactions: 1,
    tendered_amount: 12,
    change_due: 0,
    retained_amount: 0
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
};

test("builds accounting workbook sheets including website sales", () => {
  const sheets = buildAccountingWorkbookSheets(options);

  assert.deepEqual(sheets.map((sheet) => sheet.name), [
    "说明与汇总 Summary",
    "支付对账 Payments",
    "每日汇总 Daily",
    "订单账簿 Orders",
    "网站销售 Website"
  ]);
  assert.equal(sheets[1].rows[0][0], "支付方式 / Payment method");
  assert.equal(sheets[2].rows[0][0], "日期 / Date");
  assert.equal(sheets[2].rows[0][13], "现金实收入账 / Cash recorded income (GBP)");
  assert.equal(sheets[2].rows[0][14], "银行卡实收入账 / Card recorded income (GBP)");
  assert.equal(sheets[2].rows[1][14], 12);
  assert.equal(sheets[3].rows[0][0], "业务日期 / Business date");
  assert.equal(sheets[3].rows[1][1], "D260701-001");
  assert.ok(sheets[4].rows.some((row) => row.includes("GN-WEB-1")));
});

test("writes a valid XLSX zip buffer", async () => {
  const buffer = await buildAccountingXlsx(options);

  assert.ok(Buffer.isBuffer(buffer));
  assert.equal(buffer.subarray(0, 2).toString("ascii"), "PK");
  assert.ok(buffer.length > 5000);
});

test("formats website summary money with two decimal places", () => {
  const websiteSheet = buildAccountingWorkbookSheets(options)[4];
  const styledRows = styleSheetRows(websiteSheet.rows, 4);
  const grossSalesRow = styledRows.find((row) => row[0]?.value === "网站营业额 / Website gross sales (GBP)");
  const averageOrderRow = styledRows.find((row) => row[0]?.value === "网站客单价 / Website average order (GBP)");

  assert.equal(grossSalesRow[1].format, "#,##0.00");
  assert.equal(averageOrderRow[1].format, "#,##0.00");
});

test("website orders appear in the summary, daily summary and order ledger with VAT", () => {
  const sheets = buildAccountingWorkbookSheets({
    ...options,
    settings: { ...options.settings, tax_rate: 0.2 },
    websiteOrderRows: [
      { ...options.websiteOrderRows[0], total_minor: 1800,
        tax_breakdown: [{ rate: 0.2, gross: 12, net: 10, tax: 2 }, { rate: 0, gross: 6, net: 6, tax: 0 }] },
      // Imported before VAT snapshots: treated as fully standard-rated.
      { ...options.websiteOrderRows[0], external_reference: "GN-WEB-OLD", external_order_id: "old", total_minor: 1200, tax_breakdown: null }
    ]
  });
  const summary = new Map(sheets[0].rows.map((row) => [row[0], row[1]]));
  assert.equal(summary.get("网站营业额 / Website revenue"), 30);
  assert.equal(summary.get("网站税额 / Website tax"), 4);
  assert.equal(summary.get("网站零税率净销售额 / Website zero-rated net sales"), 6);
  assert.equal(summary.get("合计营业额 / Combined revenue"), 42);
  assert.equal(summary.get("合计税额 / Combined tax"), 6);

  const dailyHeader = sheets[2].rows[0];
  const day = sheets[2].rows[1];
  assert.equal(day[dailyHeader.indexOf("网站订单 / Website orders")], 2);
  assert.equal(day[dailyHeader.indexOf("网站营业额 / Website revenue (GBP)")], 30);
  assert.equal(day[dailyHeader.indexOf("合计营业额 / Combined revenue (GBP)")], 42);
  // POS columns keep their original positions.
  assert.equal(dailyHeader[14], "银行卡实收入账 / Card recorded income (GBP)");

  const ledgerHeader = sheets[3].rows[0];
  const sourceIndex = ledgerHeader.indexOf("来源 / Source");
  assert.equal(sourceIndex, ledgerHeader.length - 1);
  const websiteRows = sheets[3].rows.filter((row) => row[sourceIndex] === "网站 / Website");
  assert.equal(websiteRows.length, 2);
  const newer = websiteRows.find((row) => row[1] === "GN-WEB-1");
  assert.equal(newer[ledgerHeader.indexOf("订单总额 / Order total (GBP)")], 18);
  assert.equal(newer[ledgerHeader.indexOf("税额 / Tax (GBP)")], 2);
  assert.equal(newer[ledgerHeader.indexOf("零税率净销售额 / Zero-rated net sales (GBP)")], 6);
  assert.equal(sheets[3].rows[1][1], "D260701-001", "ledger stays in time order with POS first here");
});
