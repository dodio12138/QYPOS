import { calculateTaxBreakdown, resolveVatRate } from "@qypos/shared";

const MAX_RAW_PAYLOAD_BYTES = 512 * 1024;
const MAX_TEXT_LENGTH = 1000;
const FULFILMENT_STATUSES = new Set(["new", "preparing", "ready", "collected", "cancelled"]);
// Website payment states that only update an already-imported order's status.
// They never create a new inbox order, never replace its amount/items, and never trigger a POS refund.
export const REFUND_PAYMENT_STATUSES = new Set(["Refunded", "PartiallyRefunded"]);

export class OnlineOrderValidationError extends Error {
  constructor(message, code = "invalid_payload") {
    super(message);
    this.name = "OnlineOrderValidationError";
    this.code = code;
    this.statusCode = code === "not_captured" ? 422 : 400;
  }
}

function text(value, field, { required = true, max = MAX_TEXT_LENGTH } = {}) {
  if (value === null || value === undefined || value === "") {
    if (required) throw new OnlineOrderValidationError(`${field} is required`);
    return null;
  }
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    throw new OnlineOrderValidationError(`${field} must be a non-empty string`);
  }
  return value.trim();
}

function integer(value, field, { min = 0, max = 2147483647 } = {}) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new OnlineOrderValidationError(`${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function validateOnlineOrderPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new OnlineOrderValidationError("order payload must be an object");
  }
  const externalOrderId = text(payload.externalOrderId, "externalOrderId", { max: 200 });
  const externalReference = text(payload.reference ?? payload.externalReference, "reference", { max: 200 });
  const paymentStatus = text(payload.paymentStatus, "paymentStatus", { max: 40 });
  if (paymentStatus !== "Captured") {
    throw new OnlineOrderValidationError("only Captured orders can enter the inbox", "not_captured");
  }
  const currency = text(payload.currency, "currency", { max: 3 }).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new OnlineOrderValidationError("currency must be an ISO 4217 code");
  const paymentIntentId = text(payload.paymentIntentId, "paymentIntentId", { required: false, max: 200 });
  const fulfilmentStatus = text(payload.fulfilmentStatus ?? "new", "fulfilmentStatus", { max: 40 });
  if (!FULFILMENT_STATUSES.has(fulfilmentStatus)) {
    throw new OnlineOrderValidationError("fulfilmentStatus is invalid");
  }
  const totalMinor = integer(payload.totalMinor, "totalMinor");
  const createdAt = text(payload.createdAt, "createdAt", { max: 80 });
  if (Number.isNaN(Date.parse(createdAt))) throw new OnlineOrderValidationError("createdAt must be an ISO date");
  if (!payload.customer || typeof payload.customer !== "object" || Array.isArray(payload.customer)) {
    throw new OnlineOrderValidationError("customer must be an object");
  }
  if (!Array.isArray(payload.items)) throw new OnlineOrderValidationError("items must be an array");
  const items = payload.items.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new OnlineOrderValidationError(`items[${index}] must be an object`);
    }
    return {
      sourceItemId: text(item.sourceItemId, `items[${index}].sourceItemId`, { max: 200 }),
      nameEn: text(item.nameEn, `items[${index}].nameEn`),
      nameZh: text(item.nameZh, `items[${index}].nameZh`),
      optionLabelEn: text(item.optionLabelEn, `items[${index}].optionLabelEn`, { required: false }),
      optionLabelZh: text(item.optionLabelZh, `items[${index}].optionLabelZh`, { required: false }),
      quantity: integer(item.quantity, `items[${index}].quantity`, { min: 1, max: 100000 }),
      unitPriceMinor: integer(item.unitPriceMinor, `items[${index}].unitPriceMinor`),
      lineTotalMinor: integer(item.lineTotalMinor, `items[${index}].lineTotalMinor`)
    };
  });
  const rawBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (rawBytes > MAX_RAW_PAYLOAD_BYTES) throw new OnlineOrderValidationError("order payload is too large");
  return {
    externalOrderId,
    externalReference,
    paymentIntentId,
    paymentStatus,
    fulfilmentStatus,
    currency,
    totalMinor,
    customer: payload.customer,
    items,
    createdAt,
    rawPayload: payload
  };
}

async function storeStandardRate(client) {
  const result = await client.query("SELECT tax_rate FROM settings ORDER BY updated_at DESC LIMIT 1");
  const rate = Number(result.rows[0]?.tax_rate ?? 0);
  return Number.isFinite(rate) && rate >= 0 ? rate : 0;
}

async function lookupMenuVatClass(client, item) {
  const result = await client.query(
    `SELECT i.vat_class AS item_vat_class, c.vat_class AS category_vat_class
     FROM menu_items i
     LEFT JOIN menu_categories c ON c.id = i.category_id
     WHERE lower(btrim(i.name_i18n->>'en-GB')) = lower(btrim($1))
        OR btrim(i.name_i18n->>'zh-CN') = btrim($2)
     ORDER BY i.active DESC, i.updated_at DESC
     LIMIT 1`,
    [item.nameEn, item.nameZh]
  );
  return result.rows[0] || null;
}

// Locks each website line's VAT treatment. Website orders are always takeaway, so a
// dish matched (by name) to a POS cold-food item is zero-rated; unmatched dishes stay
// standard-rated, which never under-declares VAT. Snapshots are taken on first import
// and reused on later updates/replays; orders imported before VAT snapshots existed
// keep a NULL breakdown (all standard-rated) so history never changes.
async function snapshotOnlineOrderVat({ client, inbox, items }) {
  if (!inbox.inserted) {
    if (!inbox.tax_breakdown) return null;
    const existing = await client.query(
      "SELECT source_item_id, vat_class, vat_rate FROM online_order_inbox_items WHERE inbox_order_id = $1",
      [inbox.id]
    );
    const bySource = new Map(existing.rows.map((row) => [row.source_item_id, row]));
    const lines = [];
    for (const item of items) {
      const previous = bySource.get(item.sourceItemId);
      if (previous) lines.push({ vatClass: previous.vat_class, vatRate: previous.vat_rate == null ? null : Number(previous.vat_rate) });
      else lines.push(await resolveOnlineItemVat(client, item));
    }
    return lines;
  }
  const lines = [];
  for (const item of items) lines.push(await resolveOnlineItemVat(client, item));
  return lines;
}

async function resolveOnlineItemVat(client, item) {
  const match = await lookupMenuVatClass(client, item);
  return resolveVatRate({ itemClass: match?.item_vat_class, categoryClass: match?.category_vat_class, serviceType: "takeaway" });
}

export function refundStatusUpdate(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  if (!REFUND_PAYMENT_STATUSES.has(payload.paymentStatus)) return null;
  return {
    externalOrderId: text(payload.externalOrderId, "externalOrderId", { max: 200 }),
    paymentStatus: payload.paymentStatus
  };
}

async function saveSyncCursor(client, connectorId, cursor) {
  if (!connectorId) return;
  await client.query(
    `INSERT INTO online_order_sync_state (connector_id, last_cursor, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (connector_id) DO UPDATE SET last_cursor = EXCLUDED.last_cursor, updated_at = now()`,
    [connectorId, cursor === undefined || cursor === null ? null : String(cursor)]
  );
}

async function saveRefundStatus({ client, refund, connectorId, cursor }) {
  const result = await client.query(
    `UPDATE online_order_inbox
     SET payment_status = $2,
         raw_payload = jsonb_set(raw_payload, '{paymentStatus}', to_jsonb($2::text), true),
         updated_at = now()
     WHERE external_order_id = $1
     RETURNING *, false AS inserted`,
    [refund.externalOrderId, refund.paymentStatus]
  );
  await saveSyncCursor(client, connectorId, cursor);
  return { inbox: result.rows[0] || null, itemCount: 0, refund, skipped: !result.rows[0] };
}

export async function saveOnlineOrderInbox({ client, payload, connectorId, cursor }) {
  const refund = refundStatusUpdate(payload);
  const order = refund ? null : validateOnlineOrderPayload(payload);
  const ownTransaction = !client.__qyposTransaction;
  if (ownTransaction) await client.query("BEGIN");
  try {
    if (refund) {
      const saved = await saveRefundStatus({ client, refund, connectorId, cursor });
      if (ownTransaction) await client.query("COMMIT");
      return saved;
    }
    const result = await client.query(
      `INSERT INTO online_order_inbox
        (external_order_id, external_reference, payment_intent_id, payment_status, fulfilment_status, currency, total_minor, customer_payload, raw_payload, status, last_error, received_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, 'received', NULL, now(), now())
       ON CONFLICT (external_order_id) DO UPDATE SET
         external_reference = EXCLUDED.external_reference,
         payment_intent_id = EXCLUDED.payment_intent_id,
         payment_status = EXCLUDED.payment_status,
         fulfilment_status = EXCLUDED.fulfilment_status,
         currency = EXCLUDED.currency,
         total_minor = EXCLUDED.total_minor,
         customer_payload = EXCLUDED.customer_payload,
         raw_payload = EXCLUDED.raw_payload,
         updated_at = now()
       RETURNING *, (xmax = 0) AS inserted`,
      [order.externalOrderId, order.externalReference, order.paymentIntentId, order.paymentStatus, order.fulfilmentStatus,
        order.currency, order.totalMinor, JSON.stringify(order.customer), JSON.stringify(order.rawPayload)]
    );
    let inbox = result.rows[0];
    const vatLines = await snapshotOnlineOrderVat({ client, inbox, items: order.items });
    await client.query("DELETE FROM online_order_inbox_items WHERE inbox_order_id = $1", [inbox.id]);
    for (const [index, item] of order.items.entries()) {
      const vat = vatLines?.[index] ?? { vatClass: null, vatRate: null };
      await client.query(
        `INSERT INTO online_order_inbox_items
          (inbox_order_id, source_item_id, name_en, name_zh, option_label_en, option_label_zh, quantity, unit_price_minor, line_total_minor, vat_class, vat_rate)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [inbox.id, item.sourceItemId, item.nameEn, item.nameZh, item.optionLabelEn, item.optionLabelZh,
          item.quantity, item.unitPriceMinor, item.lineTotalMinor, vat.vatClass, vat.vatRate]
      );
    }
    if (vatLines) {
      const standardRate = await storeStandardRate(client);
      const taxBreakdown = calculateTaxBreakdown(
        order.items.map((item, index) => ({ unit_price: item.lineTotalMinor / 100, quantity: 1, vat_rate: vatLines[index].vatRate })),
        order.totalMinor / 100,
        standardRate,
        true // UK website prices are shown to consumers VAT-inclusive
      );
      const updated = await client.query(
        "UPDATE online_order_inbox SET tax_breakdown = $2::jsonb WHERE id = $1 RETURNING *",
        [inbox.id, JSON.stringify(taxBreakdown)]
      );
      if (updated.rows[0]) inbox = { ...updated.rows[0], inserted: inbox.inserted };
    }
    await saveSyncCursor(client, connectorId, cursor);
    if (ownTransaction) await client.query("COMMIT");
    return { inbox, itemCount: order.items.length, order };
  } catch (error) {
    if (ownTransaction) await client.query("ROLLBACK");
    throw error;
  }
}
