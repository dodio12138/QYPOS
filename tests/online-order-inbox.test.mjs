import test from "node:test";
import assert from "node:assert/strict";
import { saveOnlineOrderInbox, validateOnlineOrderPayload } from "../apps/api/src/services/online-order-inbox.js";

const payload = {
  externalOrderId: "website-order-1",
  reference: "GN-260822-AB12CD34",
  paymentStatus: "Captured",
  paymentIntentId: "pi_live_1",
  fulfilmentStatus: "new",
  currency: "gbp",
  totalMinor: 1480,
  customer: { name: "Customer", phone: "+447000000000", email: "customer@example.com", note: "No onions" },
  items: [{
    sourceItemId: "website-item-1",
    nameEn: "Vegan Cold Xiao Mian",
    nameZh: "素小面",
    optionLabelEn: "Large",
    optionLabelZh: "大份",
    quantity: 1,
    unitPriceMinor: 1480,
    lineTotalMinor: 1480
  }],
  createdAt: "2026-08-22T12:00:00.000Z"
};

test("validates captured orders and preserves the raw payload", () => {
  const result = validateOnlineOrderPayload(payload);
  assert.equal(result.currency, "GBP");
  assert.equal(result.externalOrderId, payload.externalOrderId);
  assert.equal(result.fulfilmentStatus, "new");
  assert.deepEqual(result.rawPayload, payload);
  assert.throws(() => validateOnlineOrderPayload({ ...payload, paymentStatus: "Authorized" }), /Captured/);
  assert.throws(() => validateOnlineOrderPayload({ ...payload, fulfilmentStatus: "dispatched" }), /fulfilmentStatus/);
});

test("saves the inbox order and its item snapshot in one transaction", async () => {
  const statements = [];
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes("INSERT INTO online_order_inbox")) {
        return { rows: [{ id: "inbox-1", external_order_id: payload.externalOrderId }] };
      }
      return { rows: [] };
    }
  };
  const result = await saveOnlineOrderInbox({ client, payload, connectorId: "restaurant-pos-1", cursor: "124" });
  assert.equal(result.inbox.id, "inbox-1");
  assert.equal(result.itemCount, 1);
  assert.equal(statements.filter((item) => item.sql.includes("INSERT INTO online_order_inbox_items")).length, 1);
  assert.match(statements.find((item) => item.sql.includes("INSERT INTO online_order_inbox"))?.sql, /ON CONFLICT \(external_order_id\)/);
  assert.match(statements.find((item) => item.sql.includes("INSERT INTO online_order_inbox"))?.sql, /fulfilment_status = EXCLUDED\.fulfilment_status/);
  assert.ok(statements.some((item) => item.sql.includes("online_order_sync_state")));
  assert.ok(statements.some((item) => item.sql === "COMMIT"));
  assert.ok(!statements.some((item) => /INSERT INTO (orders|order_items|payments|print_jobs)/.test(item.sql)));
});

const refundedPayload = { ...payload, paymentStatus: "Refunded", totalMinor: 0, items: [] };

test("a refunded known order only updates payment status and the cursor in one transaction", async () => {
  const statements = [];
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes("UPDATE online_order_inbox")) {
        return { rows: [{ id: "inbox-1", external_order_id: payload.externalOrderId, payment_status: "Refunded", total_minor: 1480, inserted: false }] };
      }
      return { rows: [] };
    }
  };
  const result = await saveOnlineOrderInbox({ client, payload: refundedPayload, connectorId: "restaurant-pos-1", cursor: "130" });
  const sqls = statements.map((item) => item.sql);
  assert.equal(result.skipped, false);
  assert.equal(result.refund.paymentStatus, "Refunded");
  assert.equal(sqls[0], "BEGIN");
  assert.equal(sqls.at(-1), "COMMIT");
  const update = statements.find((item) => item.sql.includes("UPDATE online_order_inbox"));
  assert.doesNotMatch(update.sql, /total_minor|customer_payload|fulfilment_status/);
  assert.deepEqual(update.params, [payload.externalOrderId, "Refunded"]);
  assert.deepEqual(statements.find((item) => item.sql.includes("online_order_sync_state"))?.params, ["restaurant-pos-1", "130"]);
  assert.ok(!sqls.some((sql) => /online_order_inbox_items|INSERT INTO online_order_inbox|print_jobs|payments/.test(sql)));
});

test("a refunded unknown order advances the cursor without creating an inbox order", async () => {
  const statements = [];
  const client = { async query(sql, params = []) { statements.push({ sql, params }); return { rows: [] }; } };
  const result = await saveOnlineOrderInbox({ client, payload: refundedPayload, connectorId: "restaurant-pos-1", cursor: "131" });
  assert.equal(result.skipped, true);
  assert.equal(result.inbox, null);
  assert.ok(statements.some((item) => item.sql.includes("online_order_sync_state")));
  assert.ok(!statements.some((item) => item.sql.includes("INSERT INTO online_order_inbox")));
});

test("a failed refund save rolls back so the cursor is retried from the same position", async () => {
  const statements = [];
  const client = {
    async query(sql) {
      statements.push(sql);
      if (sql.includes("online_order_sync_state")) throw new Error("db down");
      return { rows: [{ id: "inbox-1" }] };
    }
  };
  await assert.rejects(saveOnlineOrderInbox({ client, payload: refundedPayload, connectorId: "restaurant-pos-1", cursor: "132" }), /db down/);
  assert.equal(statements.at(-1), "ROLLBACK");
  assert.ok(!statements.includes("COMMIT"));
});

test("unexpected non-Captured payment statuses are still rejected", () => {
  assert.throws(() => validateOnlineOrderPayload({ ...payload, paymentStatus: "Pending" }), /Captured/);
});

function vatClient({ inserted, existingBreakdown = null, existingItems = [], menuMatch = null, taxRate = "0.2000" }) {
  const statements = [];
  return {
    statements,
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes("INSERT INTO online_order_inbox\n") || sql.includes("INSERT INTO online_order_inbox (") || /INSERT INTO online_order_inbox\s/.test(sql) && !sql.includes("_items")) {
        return { rows: [{ id: "inbox-1", external_order_id: payload.externalOrderId, inserted, tax_breakdown: existingBreakdown }] };
      }
      if (sql.includes("FROM settings")) return { rows: [{ tax_rate: taxRate }] };
      if (sql.includes("FROM menu_items")) return { rows: menuMatch ? [menuMatch] : [] };
      if (sql.startsWith("SELECT source_item_id")) return { rows: existingItems };
      if (sql.startsWith("UPDATE online_order_inbox SET tax_breakdown")) return { rows: [{ id: "inbox-1", tax_breakdown: JSON.parse(params[1]) }] };
      return { rows: [] };
    }
  };
}

const twoItemPayload = {
  ...payload,
  totalMinor: 1800,
  items: [
    { sourceItemId: "hot", nameEn: "Beef Noodles", nameZh: "牛肉面", quantity: 1, unitPriceMinor: 1200, lineTotalMinor: 1200 },
    { sourceItemId: "cold", nameEn: "Cold Noodles", nameZh: "凉面", quantity: 1, unitPriceMinor: 600, lineTotalMinor: 600 }
  ]
};

test("new website orders zero-rate dishes matched to POS cold food and store a VAT breakdown", async () => {
  const client = vatClient({ inserted: true });
  const originalQuery = client.query.bind(client);
  client.query = async (sql, params = []) => {
    if (sql.includes("FROM menu_items")) {
      client.statements.push({ sql, params });
      return { rows: params[0] === "Cold Noodles" ? [{ item_vat_class: null, category_vat_class: "cold_food" }] : [{ item_vat_class: null, category_vat_class: "standard" }] };
    }
    return originalQuery(sql, params);
  };
  const result = await saveOnlineOrderInbox({ client, payload: twoItemPayload, connectorId: "restaurant-pos-1", cursor: "200" });
  const itemInserts = client.statements.filter((item) => item.sql.includes("INSERT INTO online_order_inbox_items"));
  assert.deepEqual(itemInserts.map((item) => item.params.slice(-2)), [["standard", null], ["cold_food", 0]]);
  assert.deepEqual(result.inbox.tax_breakdown, [
    { rate: 0.2, gross: 12, net: 10, tax: 2 },
    { rate: 0, gross: 6, net: 6, tax: 0 }
  ]);
  assert.equal(result.inbox.inserted, true);
});

test("unmatched website dishes stay standard-rated", async () => {
  const client = vatClient({ inserted: true, menuMatch: null });
  const result = await saveOnlineOrderInbox({ client, payload: twoItemPayload });
  assert.deepEqual(result.inbox.tax_breakdown, [{ rate: 0.2, gross: 18, net: 15, tax: 3 }]);
});

test("updates to website orders imported before VAT snapshots keep history unchanged", async () => {
  const client = vatClient({ inserted: false, existingBreakdown: null, menuMatch: { category_vat_class: "cold_food" } });
  await saveOnlineOrderInbox({ client, payload: twoItemPayload });
  assert.ok(!client.statements.some((item) => item.sql.includes("FROM menu_items")));
  assert.ok(!client.statements.some((item) => item.sql.startsWith("UPDATE online_order_inbox SET tax_breakdown")));
});

test("replayed website orders reuse their locked VAT snapshot even if the menu changed", async () => {
  const client = vatClient({
    inserted: false,
    existingBreakdown: [{ rate: 0.2, gross: 12, net: 10, tax: 2 }, { rate: 0, gross: 6, net: 6, tax: 0 }],
    existingItems: [
      { source_item_id: "hot", vat_class: "standard", vat_rate: null },
      { source_item_id: "cold", vat_class: "cold_food", vat_rate: "0.0000" }
    ],
    menuMatch: { category_vat_class: "standard" } // menu was changed back since import
  });
  const result = await saveOnlineOrderInbox({ client, payload: twoItemPayload });
  assert.ok(!client.statements.some((item) => item.sql.includes("FROM menu_items")));
  assert.deepEqual(result.inbox.tax_breakdown.map((bucket) => bucket.rate), [0.2, 0]);
});
