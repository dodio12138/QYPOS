import crypto from "node:crypto";
import { ReservationValidationError, saveReservationInbox, validateConnectorId } from "../services/reservation-inbox.js";

const MAX_CLOCK_SKEW_SECONDS = 5 * 60;

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function signatureFor(secret, timestamp, method, path, body) {
  return `sha256=${crypto.createHmac("sha256", secret).update(`${timestamp}.${method} ${path}.${body}`).digest("hex")}`;
}

async function verifyConnectorRequest({ request, redis, secret, body }) {
  if (!secret) return false;
  const timestamp = String(request.headers["x-qypos-sync-timestamp"] || "");
  const signature = String(request.headers["x-qypos-sync-signature"] || "");
  const connectorId = String(request.headers["x-qypos-connector-id"] || request.body?.connectorId || request.query?.connectorId || "");
  const timestampNumber = Number(timestamp);
  if (!connectorId || !/^\d+$/.test(timestamp) || !Number.isFinite(timestampNumber)
    || Math.abs(Math.floor(Date.now() / 1000) - timestampNumber) > MAX_CLOCK_SKEW_SECONDS) return false;
  const path = request.url.split("?")[0];
  if (!safeEqual(signature, signatureFor(secret, timestamp, request.method, path, body))) return false;
  const replayKey = `reservation-sync:nonce:${connectorId}:${timestamp}:${signature}`;
  return Boolean(await redis.set(replayKey, "1", "NX", "EX", MAX_CLOCK_SKEW_SECONDS));
}

function limitOffset(request) {
  const limit = Math.min(100, Math.max(1, Number.parseInt(request.query?.limit || "50", 10) || 50));
  const offset = Math.max(0, Number.parseInt(request.query?.offset || "0", 10) || 0);
  return { limit, offset };
}

function validDateFilter(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.getUTCFullYear() === Number(match[1])
    && date.getUTCMonth() === Number(match[2]) - 1
    && date.getUTCDate() === Number(match[3]);
}

function publicReservation(row, { detail = false } = {}) {
  const result = {
    id: row.id,
    external_reservation_id: row.external_reservation_id,
    website_reference: row.website_reference,
    status: row.status,
    reservation_date: row.reservation_date,
    reservation_time: row.reservation_time,
    party_size: Number(row.party_size),
    customer_name: row.customer_name,
    website_created_at: row.website_created_at,
    website_updated_at: row.website_updated_at,
    source: row.source,
    last_synced_at: row.last_synced_at,
    received_at: row.received_at
  };
  if (detail) {
    result.customer_phone = row.customer_phone;
    result.customer_email = row.customer_email;
    result.customer_note = row.customer_note;
    result.customer_locale = row.customer_locale;
  }
  return result;
}

function internalSecret() {
  return process.env.RESERVATION_IMPORT_SECRET || process.env.ONLINE_ORDER_IMPORT_SECRET
    || process.env.RESERVATION_SYNC_SECRET || process.env.ONLINE_ORDER_SYNC_SECRET || process.env.POS_SYNC_SECRET;
}

function testAlertReservation() {
  const now = new Date();
  const londonDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(now);
  return {
    id: `test-reservation-${Date.now()}`,
    external_reservation_id: "TESTRESERVATIONALERT000000000001",
    website_reference: "TEST-GR-ALERT",
    status: "requested",
    reservation_date: londonDate,
    reservation_time: "19:30",
    party_size: 12,
    customer_name: "测试顾客 / Test guest",
    customer_phone: "+44 7000 000000",
    customer_email: "test@example.com",
    customer_note: "这是预约弹窗测试，不是真实预约",
    inserted: true,
    test: true
  };
}

// Alert catch-up only recovers reservations first received recently. Keying on
// received_at (never bumped by re-sync) instead of last_synced_at stops every
// historical reservation from replaying after an update or connector restart.
export const RESERVATION_ALERT_CATCH_UP_SQL = `SELECT id, external_reservation_id, website_reference, status, reservation_date::text AS reservation_date,
        to_char(reservation_time, 'HH24:MI') AS reservation_time, party_size,
        customer_name, website_created_at, website_updated_at, source, last_synced_at, received_at
 FROM reservation_inbox
 WHERE status IN ('confirmed', 'requested')
   AND received_at >= now() - interval '12 hours'
   AND reservation_date >= CURRENT_DATE - 1
 ORDER BY received_at DESC, id DESC
 LIMIT $1`;

async function listReservationAlerts(pool, request) {
  const { limit } = limitOffset(request);
  const result = await pool.query(RESERVATION_ALERT_CATCH_UP_SQL, [limit]);
  return { items: result.rows.map(publicReservation), limit };
}

export default function register({ app, pool, redis, requirePermission, emit }) {
  app.get("/reservations/alerts", async (request, reply) => {
    if (!await requirePermission(request, reply, "manage_orders")) return;
    return listReservationAlerts(pool, request);
  });

  app.get("/ops/reservations/alerts", async (request, reply) => {
    if (!await requirePermission(request, reply, "manage_ops")) return;
    return listReservationAlerts(pool, request);
  });

  app.get("/reservations/:id", async (request, reply) => {
    if (!await requirePermission(request, reply, "manage_orders")) return;
    const result = await pool.query(
      `SELECT id, external_reservation_id, website_reference, status, reservation_date::text AS reservation_date,
              to_char(reservation_time, 'HH24:MI') AS reservation_time, party_size,
              customer_name, customer_phone, customer_email, customer_note, customer_locale,
              website_created_at, website_updated_at, source, last_synced_at
       FROM reservation_inbox WHERE id = $1`,
      [request.params.id]
    );
    if (!result.rows[0]) {
      reply.code(404);
      return { error: "Reservation not found" };
    }
    return publicReservation(result.rows[0], { detail: true });
  });

  app.get("/ops/reservations", async (request, reply) => {
    if (!await requirePermission(request, reply, "manage_ops")) return;
    const { limit, offset } = limitOffset(request);
    const status = String(request.query?.status || "").trim();
    const from = String(request.query?.from || "").trim();
    const to = String(request.query?.to || "").trim();
    const sort = String(request.query?.sort || "appointment").trim();
    if (status && !["confirmed", "requested", "declined", "cancelled", "completed", "no_show"].includes(status)) {
      reply.code(400);
      return { error: "Unsupported reservation status" };
    }
    if ((from && !validDateFilter(from)) || (to && !validDateFilter(to))) {
      reply.code(400);
      return { error: "Reservation date filters must use YYYY-MM-DD" };
    }
    if (!["appointment", "recent"].includes(sort)) {
      reply.code(400);
      return { error: "Unsupported reservation sort" };
    }
    const filters = [];
    const values = [];
    if (status) { values.push(status); filters.push(`status = $${values.length}`); }
    if (from) { values.push(from); filters.push(`reservation_date >= $${values.length}::date`); }
    if (to) { values.push(to); filters.push(`reservation_date <= $${values.length}::date`); }
    const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
    const orderBy = sort === "recent"
      ? "last_synced_at DESC, id DESC"
      : "reservation_date ASC, reservation_time ASC, website_reference ASC";
    const listValues = [...values, limit, offset];
    const [rows, count] = await Promise.all([
      pool.query(
        `SELECT id, external_reservation_id, website_reference, status, reservation_date::text AS reservation_date,
                to_char(reservation_time, 'HH24:MI') AS reservation_time, party_size,
                customer_name,
                website_created_at, website_updated_at, source, last_synced_at, received_at
         FROM reservation_inbox ${where} ORDER BY ${orderBy} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        listValues
      ),
      pool.query(`SELECT COUNT(*)::integer AS total FROM reservation_inbox ${where}`, values)
    ]);
    return { items: rows.rows.map(publicReservation), total: count.rows[0]?.total || 0, limit, offset };
  });

  app.get("/ops/reservations/:id", async (request, reply) => {
    if (!await requirePermission(request, reply, "manage_ops")) return;
    const result = await pool.query(
      `SELECT id, external_reservation_id, website_reference, status, reservation_date::text AS reservation_date,
              to_char(reservation_time, 'HH24:MI') AS reservation_time, party_size,
              customer_name, customer_phone, customer_email, customer_note, customer_locale,
              website_created_at, website_updated_at, source, last_synced_at
       FROM reservation_inbox WHERE id = $1`,
      [request.params.id]
    );
    if (!result.rows[0]) {
      reply.code(404);
      return { error: "Reservation not found" };
    }
    return publicReservation(result.rows[0], { detail: true });
  });

  app.get("/internal/reservations/sync-state", async (request, reply) => {
    if (!await verifyConnectorRequest({ request, redis, secret: internalSecret(), body: "" })) {
      reply.code(401);
      return { error: "Invalid connector signature" };
    }
    try {
      const connectorId = validateConnectorId(request.query?.connectorId || request.headers["x-qypos-connector-id"]);
      const result = await pool.query(
        "SELECT connector_id, last_cursor, updated_at FROM reservation_sync_state WHERE connector_id = $1",
        [connectorId]
      );
      return result.rows[0] || { connector_id: connectorId, last_cursor: null, updated_at: null };
    } catch (error) {
      reply.code(error.statusCode || 400);
      return { error: error.message, code: error.code };
    }
  });

  app.post("/internal/reservations/import", async (request, reply) => {
    const body = JSON.stringify(request.body ?? {});
    if (!await verifyConnectorRequest({ request, redis, secret: internalSecret(), body })) {
      reply.code(401);
      return { error: "Invalid connector signature" };
    }
    const { connectorId, cursor, reservation } = request.body ?? {};
    const client = await pool.connect();
    try {
      client.__qyposTransaction = true;
      await client.query("BEGIN");
      const result = await saveReservationInbox({ client, payload: reservation, connectorId, cursor });
      await client.query("COMMIT");
      emit("reservation.received", {
          id: result.inbox.id,
          external_reservation_id: result.inbox.external_reservation_id,
          website_reference: result.inbox.website_reference,
          status: result.inbox.status,
          reservation_date: result.inbox.reservation_date,
          reservation_time: result.inbox.reservation_time,
          party_size: Number(result.inbox.party_size),
          customer_name: result.inbox.customer_name,
          inserted: Boolean(result.inbox.inserted),
          test: false
        });
      return { ok: true, id: result.inbox.id, external_reservation_id: result.inbox.external_reservation_id, pending_ack_id: result.pendingAck?.id || null };
    } catch (error) {
      await client.query("ROLLBACK");
      reply.code(error.statusCode || 400);
      return { error: error.message, code: error.code };
    } finally {
      client.release();
    }
  });

  app.get("/internal/reservations/pending-acks", async (request, reply) => {
    if (!await verifyConnectorRequest({ request, redis, secret: internalSecret(), body: "" })) {
      reply.code(401);
      return { error: "Invalid connector signature" };
    }
    try {
      const connectorId = validateConnectorId(request.query?.connectorId || request.headers["x-qypos-connector-id"]);
      const limit = Math.min(100, Math.max(1, Number.parseInt(request.query?.limit || "50", 10) || 50));
      const result = await pool.query(
        `SELECT ack.id, ack.connector_id, ack.cursor, ack.created_at, ack.updated_at,
                reservation.external_reservation_id, reservation.website_reference
         FROM reservation_pending_acks ack
         JOIN reservation_inbox reservation ON reservation.id = ack.reservation_inbox_id
         WHERE ack.connector_id = $1 AND ack.status = 'pending'
         ORDER BY ack.created_at ASC LIMIT $2`,
        [connectorId, limit]
      );
      return { items: result.rows, limit };
    } catch (error) {
      reply.code(error.statusCode || 400);
      return { error: error.message, code: error.code };
    }
  });

  app.post("/internal/reservations/pending-acks/:id/complete", async (request, reply) => {
    const body = JSON.stringify(request.body ?? {});
    if (!await verifyConnectorRequest({ request, redis, secret: internalSecret(), body })) {
      reply.code(401);
      return { error: "Invalid connector signature" };
    }
    try {
      const connectorId = validateConnectorId(request.body?.connectorId || request.headers["x-qypos-connector-id"]);
      const result = await pool.query(
        `UPDATE reservation_pending_acks
         SET status = 'completed', completed_at = COALESCE(completed_at, now()), updated_at = now()
         WHERE id = $1 AND connector_id = $2
         RETURNING id, connector_id, cursor, status, completed_at`,
        [request.params.id, connectorId]
      );
      if (!result.rows[0]) {
        reply.code(404);
        return { error: "Pending reservation acknowledgement not found" };
      }
      return { ok: true, acknowledgement: result.rows[0] };
    } catch (error) {
      reply.code(error instanceof ReservationValidationError ? error.statusCode : 400);
      return { error: error.message, code: error.code };
    }
  });

  app.post("/ops/reservations/test-alert", async (request, reply) => {
    if (!await requirePermission(request, reply, "manage_ops")) return;
    const reservation = testAlertReservation();
    emit("reservation.received", reservation);
    return { ok: true, reservation };
  });
}
