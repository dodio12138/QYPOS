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
    { id: "newer", status: "confirmed", last_synced_at: "2026-09-13T18:20:00Z" },
    { id: "older", status: "requested", last_synced_at: "2026-09-13T18:17:00Z" },
    { id: "cancelled", status: "cancelled", last_synced_at: "2026-09-13T18:16:00Z" }
  ];
  const queued = mergeUnacknowledgedReservationAlerts([], items, new Set());

  assert.deepEqual(queued.map((item) => item.id), ["older", "newer"]);
  assert.equal(mergeUnacknowledgedReservationAlerts(queued, items, new Set()), queued);
});

test("acknowledged reservation alerts stay dismissed across refreshes", () => {
  const storage = memoryStorage();
  rememberAcknowledgedReservationAlert(storage, "reservation-1");
  const acknowledged = readAcknowledgedReservationAlerts(storage);
  const queued = mergeUnacknowledgedReservationAlerts([], [
    { id: "reservation-1", status: "confirmed" },
    { id: "reservation-2", status: "confirmed" }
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
    source: "website", last_synced_at: "2026-09-13T19:00:00Z"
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

  assert.deepEqual(permissions, ["manage_orders", "manage_orders"]);
  assert.match(statements[0], /status IN \('confirmed', 'requested'\)/);
  assert.match(statements[0], /last_synced_at >= now\(\) - interval '24 hours'/);
  assert.equal(list.items[0].party_size, 4);
  assert.equal(detail.customer_phone, "07000");
});
