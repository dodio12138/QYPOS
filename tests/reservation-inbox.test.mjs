import test from "node:test";
import assert from "node:assert/strict";
import { saveReservationInbox, validateCursor, validateReservationPayload } from "../apps/api/src/services/reservation-inbox.js";

const reservationId = "W4XPDTprTUIbmGr2f3DPMye1YELrkDL9";
const payload = {
  externalReservationId: reservationId,
  reference: "GR-260913-63AA5117",
  status: "confirmed",
  reservation: { date: "2026-09-13", time: "15:30", partySize: 4 },
  customer: { name: "Example Customer", phone: "07123 456789", email: "guest@example.com", note: "Window seat if available" },
  locale: "en",
  createdAt: "2026-09-13T14:22:08.000Z",
  updatedAt: "2026-09-13T14:22:08.000Z"
};

test("validates every documented reservation status and preserves wall time strings", () => {
  for (const status of ["confirmed", "requested", "declined", "cancelled", "completed", "no_show"]) {
    const result = validateReservationPayload({ ...payload, status });
    assert.equal(result.status, status);
    assert.equal(result.reservationDate, "2026-09-13");
    assert.equal(result.reservationTime, "15:30");
  }
  assert.throws(() => validateReservationPayload({ ...payload, status: "pending" }), /supported reservation status/);
  assert.throws(() => validateReservationPayload({ ...payload, reservation: { ...payload.reservation, date: "2026-02-30" } }), /wall date/);
  assert.throws(() => validateReservationPayload({ ...payload, reservation: { ...payload.reservation, time: "25:30" } }), /wall time/);
  assert.throws(() => validateReservationPayload({ ...payload, reservation: { ...payload.reservation, partySize: 51 } }), /between 1 and 50/);
  assert.equal(validateCursor("00042"), "00042");
});

test("upserts the external reservation snapshot, cursor, and pending acknowledgement atomically", async () => {
  const statements = [];
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes("INSERT INTO reservation_inbox")) {
        return { rows: [{ id: "reservation-1", external_reservation_id: reservationId, inserted: false }] };
      }
      if (sql.includes("INSERT INTO reservation_pending_acks")) return { rows: [{ id: "ack-1", cursor: "42" }] };
      return { rows: [] };
    }
  };
  const result = await saveReservationInbox({ client, payload, connectorId: "qypos-main-till", cursor: "42" });
  assert.equal(result.inbox.id, "reservation-1");
  assert.equal(statements[0].sql, "BEGIN");
  assert.match(statements.find((statement) => statement.sql.includes("INSERT INTO reservation_inbox"))?.sql, /ON CONFLICT \(external_reservation_id\)/);
  assert.ok(statements.some((statement) => statement.sql.includes("reservation_sync_state")));
  assert.ok(statements.some((statement) => statement.sql.includes("reservation_pending_acks")));
  assert.equal(statements.at(-1).sql, "COMMIT");
  assert.ok(!statements.some((statement) => /INSERT INTO (orders|order_items|payments|print_jobs)/.test(statement.sql)));
});

test("rolls back the whole local transaction when cursor or pending acknowledgement persistence fails", async () => {
  const statements = [];
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes("INSERT INTO reservation_inbox")) return { rows: [{ id: "reservation-1" }] };
      if (sql.includes("reservation_sync_state")) throw new Error("database unavailable");
      return { rows: [] };
    }
  };
  await assert.rejects(
    saveReservationInbox({ client, payload, connectorId: "qypos-main-till", cursor: "42" }),
    /database unavailable/
  );
  assert.equal(statements[0].sql, "BEGIN");
  assert.equal(statements.at(-1).sql, "ROLLBACK");
  assert.ok(!statements.some((statement) => statement.sql === "COMMIT"));
});
