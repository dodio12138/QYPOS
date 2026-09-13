import assert from "node:assert/strict";
import test from "node:test";

import {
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
