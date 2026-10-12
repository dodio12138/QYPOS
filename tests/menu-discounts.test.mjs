import test from "node:test";
import assert from "node:assert/strict";
import { activeMenuDiscount, normalizeMenuDiscountCampaign } from "../apps/api/src/services/menu-discounts.js";

const ITEM_ID = "11111111-1111-4111-8111-111111111111";

test("menu discount campaign requires an explicit timezone and valid rate", () => {
  const value = {
    name_i18n: { "zh-CN": "午市八折", "en-GB": "Lunch offer" },
    discount_rate: 8,
    starts_at: "2026-10-12T11:00:00+01:00",
    ends_at: "2026-10-12T14:00:00+01:00",
    item_ids: [ITEM_ID, ITEM_ID]
  };
  assert.deepEqual(normalizeMenuDiscountCampaign(value), {
    name_i18n: value.name_i18n,
    discount_rate: 8,
    starts_at: "2026-10-12T10:00:00.000Z",
    ends_at: "2026-10-12T13:00:00.000Z",
    enabled: true,
    item_ids: [ITEM_ID]
  });
  assert.throws(() => normalizeMenuDiscountCampaign({ ...value, starts_at: "2026-10-12T11:00" }), /timezone offset/);
  assert.throws(() => normalizeMenuDiscountCampaign({ ...value, discount_rate: 10 }), /Discount rate/);
  assert.throws(() => normalizeMenuDiscountCampaign({ ...value, ends_at: value.starts_at }), /after start/);
});

test("pausing a campaign retains its existing schedule and items", () => {
  const previous = {
    name_i18n: { "zh-CN": "午市八折", "en-GB": "Lunch offer" },
    discount_rate: "8.00",
    starts_at: new Date("2026-10-12T10:00:00.000Z"),
    ends_at: new Date("2026-10-12T13:00:00.000Z"),
    enabled: true,
    item_ids: [ITEM_ID]
  };
  const result = normalizeMenuDiscountCampaign({ enabled: false }, previous);
  assert.equal(result.enabled, false);
  assert.equal(result.starts_at, "2026-10-12T10:00:00.000Z");
  assert.deepEqual(result.item_ids, [ITEM_ID]);
});

test("active discount lookup uses the server clock and strongest rate order", async () => {
  let sql = "";
  const campaign = { id: "campaign", discount_rate: "8.00" };
  const result = await activeMenuDiscount(async (statement, params) => {
    sql = statement;
    assert.deepEqual(params, [ITEM_ID]);
    return [campaign];
  }, ITEM_ID);
  assert.equal(result, campaign);
  assert.match(sql, /starts_at <= now\(\) AND c\.ends_at > now\(\)/);
  assert.match(sql, /ORDER BY c\.discount_rate, c\.starts_at, c\.id/);
});
