import assert from "node:assert/strict";
import test from "node:test";
import registerReservations from "../apps/api/src/routes/reservations.js";

import {
  POS_RESERVATION_ALERT_ACKNOWLEDGED_KEY,
  RESERVATION_ALERT_ACKNOWLEDGED_KEY,
  mergeUnacknowledgedReservationAlerts,
  readAcknowledgedReservationAlerts,
  rememberAcknowledgedReservationAlert
} from "../apps/web/src/app/admin/_components/reservation-alert-state.js";

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); }
  };
}

test("reservation alert catch-up queues missed confirmed and requested reservations once", () => {
  const items = [
    { id: "newer", status: "confirmed", received_at: "2026-09-13T18:20:00Z" },
    { id: "older", status: "requested", received_at: "2026-09-13T18:17:00Z" },
    { id: "cancelled", status: "cancelled", received_at: "2026-09-13T18:16:00Z" }
  ];
  const now = Date.parse("2026-09-13T18:30:00Z");
  const queued = mergeUnacknowledgedReservationAlerts([], items, new Set(), now);

  assert.deepEqual(queued.map((item) => item.id), ["older", "newer"]);
  assert.equal(mergeUnacknowledgedReservationAlerts(queued, items, new Set(), now), queued);
});

test("re-synced historical reservations never replay as alerts after an update", () => {
  const now = Date.parse("2026-09-13T18:30:00Z");
  const queued = mergeUnacknowledgedReservationAlerts([], [
    // Re-sync bumps last_synced_at, but received_at keeps the original first-seen time.
    { id: "history-1", status: "confirmed", received_at: "2026-09-01T12:00:00Z", last_synced_at: "2026-09-13T18:29:00Z" },
    { id: "history-2", status: "requested", received_at: "2026-09-12T18:00:00Z", last_synced_at: "2026-09-13T18:29:00Z" },
    { id: "legacy-without-received-at", status: "confirmed", last_synced_at: "2026-09-13T18:29:00Z" },
    { id: "fresh", status: "confirmed", received_at: "2026-09-13T18:25:00Z", last_synced_at: "2026-09-13T18:29:00Z" }
  ], new Set(), now);

  assert.deepEqual(queued.map((item) => item.id), ["fresh"]);
});

test("acknowledged reservation alerts stay dismissed across refreshes", () => {
  const storage = memoryStorage();
  rememberAcknowledgedReservationAlert(storage, "reservation-1");
  const acknowledged = readAcknowledgedReservationAlerts(storage);
  const receivedAt = new Date().toISOString();
  const queued = mergeUnacknowledgedReservationAlerts([], [
    { id: "reservation-1", status: "confirmed", received_at: receivedAt },
    { id: "reservation-2", status: "confirmed", received_at: receivedAt }
  ], acknowledged);

  assert.equal(acknowledged.has("reservation-1"), true);
  assert.deepEqual(queued.map((item) => item.id), ["reservation-2"]);
});

test("POS and Admin remember reservation alerts independently", () => {
  const storage = memoryStorage();
  rememberAcknowledgedReservationAlert(storage, "reservation-1");
  rememberAcknowledgedReservationAlert(storage, "reservation-2", POS_RESERVATION_ALERT_ACKNOWLEDGED_KEY);

  assert.deepEqual([...readAcknowledgedReservationAlerts(storage, RESERVATION_ALERT_ACKNOWLEDGED_KEY)], ["reservation-1"]);
  assert.deepEqual([...readAcknowledgedReservationAlerts(storage, POS_RESERVATION_ALERT_ACKNOWLEDGED_KEY)], ["reservation-2"]);
});

test("POS reservation alert endpoints use manage_orders and return only recent actionable bookings", async () => {
  const handlers = new Map();
  const permissions = [];
  const statements = [];
  const row = {
    id: "reservation-1", external_reservation_id: "external-1", website_reference: "GR-1", status: "confirmed",
    reservation_date: "2026-09-14", reservation_time: "19:30", party_size: 4, customer_name: "Guest",
    customer_phone: "07000", customer_email: "guest@example.com", customer_note: "Window",
    website_created_at: "2026-09-13T19:00:00Z", website_updated_at: "2026-09-13T19:00:00Z",
    source: "website", last_synced_at: "2026-09-13T19:00:00Z", received_at: "2026-09-13T19:00:00Z"
  };
  const app = {
    get(path, handler) { handlers.set(`GET ${path}`, handler); },
    post(path, handler) { handlers.set(`POST ${path}`, handler); }
  };
  registerReservations({
    app,
    pool: { async query(sql) { statements.push(sql); return { rows: [row] }; } },
    redis: {},
    requirePermission: async (_request, _reply, permission) => { permissions.push(permission); return true; },
    emit() {}
  });

  const list = await handlers.get("GET /reservations/alerts")({ query: { limit: "20" } }, {});
  const detail = await handlers.get("GET /reservations/:id")({ params: { id: row.id } }, { code() {} });
  await handlers.get("GET /ops/reservations/alerts")({ query: { limit: "20" } }, {});

  assert.deepEqual(permissions, ["manage_orders", "manage_orders", "manage_ops"]);
  assert.match(statements[0], /status IN \('confirmed', 'requested'\)/);
  assert.match(statements[0], /received_at >= now\(\) - interval '12 hours'/);
  assert.doesNotMatch(statements[0], /last_synced_at >=/);
  assert.match(statements[0], /ORDER BY received_at DESC/);
  assert.equal(statements[2], statements[0]);
  assert.equal(list.items[0].received_at, row.received_at);
  assert.equal(list.items[0].party_size, 4);
  assert.equal(detail.customer_phone, "07000");
});
