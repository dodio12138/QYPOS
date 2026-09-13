import test from "node:test";
import assert from "node:assert/strict";
import {
  OnlineOrderConnector,
  ReservationConnector,
  connectorConfig,
  reservationConnectorConfig,
  isWithinMonitoringHours,
  parseSseText,
  signedHeaders
} from "../apps/online-order-connector/src/worker.js";

test("connector monitors only during the configured opening window", () => {
  const config = connectorConfig({
    ONLINE_ORDER_BASE_URL: "https://example.test",
    ONLINE_ORDER_SYNC_SECRET: "sync-secret",
    ONLINE_ORDER_IMPORT_SECRET: "import-secret"
  });
  assert.equal(config.openTime, "11:00");
  assert.equal(config.closeTime, "22:05");
  assert.equal(config.timeZone, "Europe/London");
  assert.equal(isWithinMonitoringHours(new Date("2026-08-22T09:59:00.000Z"), config), false);
  assert.equal(isWithinMonitoringHours(new Date("2026-08-22T10:00:00.000Z"), config), true);
  assert.equal(isWithinMonitoringHours(new Date("2026-08-22T21:04:00.000Z"), config), true);
  assert.equal(isWithinMonitoringHours(new Date("2026-08-22T21:05:00.000Z"), config), false);
});

test("parses SSE events and preserves multiline data", () => {
  const events = parseSseText(": heartbeat\nid: 124\nevent: order.available\ndata: {\"orderId\":\ndata: \"website-order-1\"}\n\n");
  assert.deepEqual(events, [{ event: "order.available", id: "124", data: "{\"orderId\":\n\"website-order-1\"}" }]);
});

test("connector fetches, imports, and ACKs an available order", async () => {
  const calls = [];
  const order = {
    externalOrderId: "website-order-1",
    reference: "GN-1",
    paymentStatus: "Captured",
    currency: "GBP",
    totalMinor: 100,
    customer: { name: "Customer" },
    items: [{ sourceItemId: "item-1", nameEn: "Noodles", nameZh: "面", quantity: 1, unitPriceMinor: 100, lineTotalMinor: 100 }],
    createdAt: "2026-08-22T12:00:00.000Z"
  };
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      async json() {
        if (url.includes("/api/pos/orders/") && !url.endsWith("/ack")) return order;
        return { ok: true };
      }
    };
  };
  const connector = new OnlineOrderConnector({
    baseUrl: "https://example.test",
    syncSecret: "sync-secret",
    importSecret: "import-secret",
    connectorId: "restaurant-pos-1",
    cursor: "123",
    localApiUrl: "http://api:4000",
    reconnectMinMs: 1,
    reconnectMaxMs: 2
  }, { fetchImpl, logger: { info() {}, error() {}, warn() {} } });
  await connector.handleEvent({ event: "order.available", id: "124", data: JSON.stringify({ orderId: "website-order-1" }) });
  assert.equal(connector.cursor, "124");
  assert.equal(calls.length, 3);
  assert.match(calls[1].options.body, /"cursor":"124"/);
  assert.equal(calls[1].options.headers["X-QYPOS-Connector-Id"], "restaurant-pos-1");
  assert.equal(calls[2].options.method, "POST");
  assert.match(calls[2].url, /\/ack$/);
  assert.match(signedHeaders({ secret: "secret", method: "GET", url: "https://example.test/path" })["X-QYPOS-Sync-Signature"], /^sha256=/);
});

test("reservation connector uses an independent cursor and config fallback", () => {
  const config = reservationConnectorConfig({
    ONLINE_ORDER_BASE_URL: "https://example.test",
    ONLINE_ORDER_SYNC_SECRET: "sync-secret",
    ONLINE_ORDER_IMPORT_SECRET: "import-secret",
    ONLINE_ORDER_CONNECTOR_ID: "main-till",
    RESERVATION_CURSOR: "42"
  });
  assert.equal(config.baseUrl, "https://example.test");
  assert.equal(config.connectorId, "main-till");
  assert.equal(config.cursor, "42");
});

test("reservation connector saves locally, ACKs remotely, then completes the pending ACK", async () => {
  const calls = [];
  const reservation = {
    externalReservationId: "W4XPDTprTUIbmGr2f3DPMye1YELrkDL9",
    reference: "GR-260913-63AA5117",
    status: "confirmed",
    reservation: { date: "2026-09-13", time: "15:30", partySize: 4 },
    customer: { name: "Example Customer", phone: "07123 456789", email: "guest@example.com", note: "Window" },
    locale: "en",
    createdAt: "2026-09-13T14:22:08.000Z",
    updatedAt: "2026-09-13T14:22:08.000Z"
  };
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      async json() {
        if (url.includes("/api/pos/reservations/") && !url.endsWith("/ack")) return reservation;
        if (url.endsWith("/ack")) return { acknowledged: true };
        if (url.endsWith("/internal/reservations/import")) return { ok: true, pending_ack_id: "pending-ack-1" };
        return { ok: true };
      }
    };
  };
  const connector = new ReservationConnector({
    baseUrl: "https://example.test",
    syncSecret: "sync-secret",
    importSecret: "import-secret",
    connectorId: "main-till",
    cursor: "41",
    localApiUrl: "http://api:4000",
    reconnectMinMs: 1,
    reconnectMaxMs: 2
  }, { fetchImpl, logger: { info() {}, error() {}, warn() {} } });

  await connector.handleEvent({
    event: "reservation.available",
    id: "42",
    data: JSON.stringify({ reservationId: reservation.externalReservationId, reference: reservation.reference })
  });

  assert.equal(connector.cursor, "42");
  assert.equal(calls.length, 4);
  assert.match(calls[0].url, /\/api\/pos\/reservations\/W4XP/);
  assert.match(calls[1].url, /\/internal\/reservations\/import$/);
  assert.match(calls[1].options.body, /"cursor":"42"/);
  assert.match(calls[2].url, /\/api\/pos\/reservations\/W4XP.*\/ack$/);
  assert.deepEqual(JSON.parse(calls[2].options.body), { connectorId: "main-till", cursor: "42" });
  assert.match(calls[3].url, /\/internal\/reservations\/pending-acks\/pending-ack-1\/complete$/);
});

test("reservation connector does not ACK when local persistence fails", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.endsWith("/internal/reservations/import")) return { ok: false, status: 500, async json() { return {}; } };
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          externalReservationId: "W4XPDTprTUIbmGr2f3DPMye1YELrkDL9",
          reference: "GR-1",
          status: "confirmed",
          reservation: { date: "2026-09-13", time: "15:30", partySize: 4 },
          customer: { name: "A", phone: "1", email: "a@example.com" },
          locale: "en",
          createdAt: "2026-09-13T14:22:08.000Z",
          updatedAt: "2026-09-13T14:22:08.000Z"
        };
      }
    };
  };
  const connector = new ReservationConnector({
    baseUrl: "https://example.test", syncSecret: "s", importSecret: "i", connectorId: "main-till",
    cursor: "0", localApiUrl: "http://api:4000", reconnectMinMs: 1, reconnectMaxMs: 2
  }, { fetchImpl, logger: { info() {}, error() {}, warn() {} } });
  await assert.rejects(() => connector.handleEvent({
    event: "reservation.available", id: "1", data: JSON.stringify({ reservationId: "W4XPDTprTUIbmGr2f3DPMye1YELrkDL9" })
  }), /500/);
  assert.equal(connector.cursor, "0");
  assert.equal(calls.some((url) => url.endsWith("/ack")), false);
});

test("reservation connector retries every pending ACK when one fails", async () => {
  const acked = [];
  const errors = [];
  const connector = new ReservationConnector({
    baseUrl: "https://example.test", syncSecret: "s", importSecret: "i", connectorId: "main-till",
    cursor: "0", localApiUrl: "http://api:4000", reconnectMinMs: 1, reconnectMaxMs: 2
  }, {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          items: [
            { id: "bad-ack", external_reservation_id: "reservation-1", cursor: "1" },
            { id: "good-ack", external_reservation_id: "reservation-2", cursor: "2" }
          ]
        };
      }
    }),
    logger: { info() {}, warn() {}, error(message) { errors.push(message); } }
  });
  connector.ackRemote = async (_reservationId, _cursor, pendingAckId) => {
    acked.push(pendingAckId);
    if (pendingAckId === "bad-ack") throw new Error("remote 404");
  };

  await connector.retryPendingAcks();

  assert.deepEqual(acked, ["bad-ack", "good-ack"]);
  assert.deepEqual(errors, ["reservation pending ACK bad-ack failed: remote 404"]);
});
