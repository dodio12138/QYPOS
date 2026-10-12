const TIMESTAMP_WITH_ZONE = /(?:Z|[+-]\d{2}:\d{2})$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeMenuDiscountCampaign(body, previous = null) {
  const name = body.name_i18n === undefined ? previous?.name_i18n : body.name_i18n;
  const zh = typeof name?.["zh-CN"] === "string" ? name["zh-CN"].trim() : "";
  const en = typeof name?.["en-GB"] === "string" ? name["en-GB"].trim() : "";
  if (!zh && !en) throw new Error("Campaign name is required");
  if (zh.length > 120 || en.length > 120) throw new Error("Campaign name is too long");

  const rawRate = body.discount_rate === undefined ? previous?.discount_rate : body.discount_rate;
  const rate = Number(rawRate);
  if (rawRate == null || !Number.isFinite(rate) || rate <= 0 || rate >= 10) {
    throw new Error("Discount rate must be greater than 0 and less than 10");
  }

  const parseTime = (value, label) => {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
    if (typeof value !== "string" || !TIMESTAMP_WITH_ZONE.test(value)) {
      throw new Error(`${label} must include a timezone offset`);
    }
    const time = new Date(value);
    if (Number.isNaN(time.getTime())) throw new Error(`${label} is invalid`);
    return time.toISOString();
  };
  const startsAt = parseTime(body.starts_at === undefined ? previous?.starts_at : body.starts_at, "Start time");
  const endsAt = parseTime(body.ends_at === undefined ? previous?.ends_at : body.ends_at, "End time");
  if (new Date(endsAt) <= new Date(startsAt)) throw new Error("End time must be after start time");

  const itemIds = body.item_ids === undefined ? previous?.item_ids : body.item_ids;
  if (!Array.isArray(itemIds) || itemIds.length === 0 || itemIds.length > 500 || itemIds.some((id) => typeof id !== "string" || !UUID.test(id))) {
    throw new Error("Select at least one valid menu item");
  }
  const uniqueItemIds = [...new Set(itemIds)];
  const enabled = body.enabled === undefined ? previous?.enabled !== false : body.enabled;
  if (typeof enabled !== "boolean") throw new Error("Enabled must be a boolean");

  return {
    name_i18n: { "zh-CN": zh || en, "en-GB": en || zh },
    discount_rate: rate,
    starts_at: startsAt,
    ends_at: endsAt,
    enabled,
    item_ids: uniqueItemIds
  };
}

export async function activeMenuDiscount(query, itemId) {
  const rows = await query(
    `SELECT c.id, c.name_i18n, c.discount_rate
     FROM menu_discount_campaigns c
     JOIN menu_discount_campaign_items ci ON ci.campaign_id = c.id
     WHERE ci.item_id = $1 AND c.enabled = true
       AND c.starts_at <= now() AND c.ends_at > now()
     ORDER BY c.discount_rate, c.starts_at, c.id
     LIMIT 1`,
    [itemId]
  );
  return rows[0] ?? null;
}
