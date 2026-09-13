const MAX_RAW_PAYLOAD_BYTES = 256 * 1024;
const MAX_TEXT_LENGTH = 1000;
const RESERVATION_STATUSES = new Set(["confirmed", "requested", "declined", "cancelled", "completed", "no_show"]);

export class ReservationValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ReservationValidationError";
    this.code = "invalid_reservation_payload";
    this.statusCode = 400;
  }
}

function text(value, field, { required = true, max = MAX_TEXT_LENGTH } = {}) {
  if (value === null || value === undefined || value === "") {
    if (required) throw new ReservationValidationError(`${field} is required`);
    return null;
  }
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    throw new ReservationValidationError(`${field} must be a non-empty string`);
  }
  return value.trim();
}

function integer(value, field, { min, max }) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ReservationValidationError(`${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function dateOnly(value) {
  const result = text(value, "reservation.date", { max: 10 });
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(result);
  const year = Number(match?.[1]);
  const month = Number(match?.[2]);
  const day = Number(match?.[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (!match || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new ReservationValidationError("reservation.date must use a real YYYY-MM-DD wall date");
  }
  return result;
}

function timeOnly(value) {
  const result = text(value, "reservation.time", { max: 5 });
  const match = /^(\d{2}):(\d{2})$/.exec(result);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    throw new ReservationValidationError("reservation.time must use HH:MM wall time");
  }
  return result;
}

function isoUtc(value, field) {
  const result = text(value, field, { max: 80 });
  if (!/^\d{4}-\d{2}-\d{2}T.+Z$/i.test(result) || Number.isNaN(Date.parse(result))) {
    throw new ReservationValidationError(`${field} must be an ISO 8601 UTC timestamp`);
  }
  return result;
}

export function validateConnectorId(value) {
  const connectorId = text(value, "connectorId", { max: 100 });
  if (!/^[A-Za-z0-9._-]+$/.test(connectorId)) {
    throw new ReservationValidationError("connectorId may contain only letters, numbers, dots, underscores, and hyphens");
  }
  return connectorId;
}

export function validateCursor(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new ReservationValidationError("cursor must be an unsigned decimal string");
  }
  return value;
}

export function validateReservationPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ReservationValidationError("reservation payload must be an object");
  }
  const externalReservationId = text(payload.externalReservationId, "externalReservationId", { max: 200 });
  if (!/^[A-Za-z0-9_-]{32}$/.test(externalReservationId)) {
    throw new ReservationValidationError("externalReservationId must be a 32-character URL-safe identifier");
  }
  const status = text(payload.status, "status", { max: 40 });
  if (!RESERVATION_STATUSES.has(status)) {
    throw new ReservationValidationError("status is not a supported reservation status");
  }
  if (!payload.reservation || typeof payload.reservation !== "object" || Array.isArray(payload.reservation)) {
    throw new ReservationValidationError("reservation must be an object");
  }
  if (!payload.customer || typeof payload.customer !== "object" || Array.isArray(payload.customer)) {
    throw new ReservationValidationError("customer must be an object");
  }
  const rawBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (rawBytes > MAX_RAW_PAYLOAD_BYTES) throw new ReservationValidationError("reservation payload is too large");
  return {
    externalReservationId,
    reference: text(payload.reference, "reference", { max: 200 }),
    status,
    reservationDate: dateOnly(payload.reservation.date),
    reservationTime: timeOnly(payload.reservation.time),
    partySize: integer(payload.reservation.partySize, "reservation.partySize", { min: 1, max: 50 }),
    customerName: text(payload.customer.name, "customer.name", { max: 200 }),
    customerPhone: text(payload.customer.phone, "customer.phone", { max: 100 }),
    customerEmail: text(payload.customer.email, "customer.email", { max: 320 }),
    customerNote: text(payload.customer.note, "customer.note", { required: false, max: 2000 }),
    customerLocale: text(payload.locale, "locale", { required: false, max: 40 }),
    websiteCreatedAt: isoUtc(payload.createdAt, "createdAt"),
    websiteUpdatedAt: isoUtc(payload.updatedAt, "updatedAt"),
    rawPayload: payload
  };
}

export async function saveReservationInbox({ client, payload, connectorId, cursor }) {
  const reservation = validateReservationPayload(payload);
  const hasSyncEvent = connectorId !== undefined || cursor !== undefined;
  const validatedConnectorId = hasSyncEvent ? validateConnectorId(connectorId) : null;
  const validatedCursor = hasSyncEvent ? validateCursor(cursor) : null;
  const ownTransaction = !client.__qyposTransaction;
  if (ownTransaction) await client.query("BEGIN");
  try {
    const result = await client.query(
      `INSERT INTO reservation_inbox
        (external_reservation_id, website_reference, status, reservation_date, reservation_time, party_size,
         customer_name, customer_phone, customer_email, customer_note, customer_locale,
         website_created_at, website_updated_at, source, raw_payload, last_synced_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::timestamptz, $13::timestamptz, 'qyltpweb', $14::jsonb, now())
       ON CONFLICT (external_reservation_id) DO UPDATE SET
         website_reference = EXCLUDED.website_reference,
         status = EXCLUDED.status,
         reservation_date = EXCLUDED.reservation_date,
         reservation_time = EXCLUDED.reservation_time,
         party_size = EXCLUDED.party_size,
         customer_name = EXCLUDED.customer_name,
         customer_phone = EXCLUDED.customer_phone,
         customer_email = EXCLUDED.customer_email,
         customer_note = EXCLUDED.customer_note,
         customer_locale = EXCLUDED.customer_locale,
         website_created_at = EXCLUDED.website_created_at,
         website_updated_at = EXCLUDED.website_updated_at,
         raw_payload = EXCLUDED.raw_payload,
         last_synced_at = now()
       RETURNING *, (xmax = 0) AS inserted`,
      [reservation.externalReservationId, reservation.reference, reservation.status, reservation.reservationDate,
        reservation.reservationTime, reservation.partySize, reservation.customerName, reservation.customerPhone,
        reservation.customerEmail, reservation.customerNote, reservation.customerLocale, reservation.websiteCreatedAt,
        reservation.websiteUpdatedAt, JSON.stringify(reservation.rawPayload)]
    );
    const inbox = result.rows[0];
    let pendingAck = null;
    if (hasSyncEvent) {
      await client.query(
        `INSERT INTO reservation_sync_state (connector_id, last_cursor, updated_at)
         VALUES ($1, $2, now())
         ON CONFLICT (connector_id) DO UPDATE SET
           last_cursor = CASE
             WHEN reservation_sync_state.last_cursor IS NULL
               OR EXCLUDED.last_cursor::numeric >= reservation_sync_state.last_cursor::numeric
             THEN EXCLUDED.last_cursor
             ELSE reservation_sync_state.last_cursor
           END,
           updated_at = now()`,
        [validatedConnectorId, validatedCursor]
      );
      const pendingAckResult = await client.query(
        `INSERT INTO reservation_pending_acks (reservation_inbox_id, connector_id, cursor, status, completed_at, updated_at)
         VALUES ($1, $2, $3, 'pending', NULL, now())
         ON CONFLICT (connector_id, cursor) DO UPDATE SET
           updated_at = now()
         WHERE reservation_pending_acks.reservation_inbox_id = EXCLUDED.reservation_inbox_id
         RETURNING *`,
        [inbox.id, validatedConnectorId, validatedCursor]
      );
      pendingAck = pendingAckResult.rows[0] || null;
      if (!pendingAck) throw new ReservationValidationError("cursor is already assigned to a different reservation event");
    }
    if (ownTransaction) await client.query("COMMIT");
    return { inbox, reservation, pendingAck };
  } catch (error) {
    if (ownTransaction) await client.query("ROLLBACK");
    throw error;
  }
}
