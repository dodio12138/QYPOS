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
import registerOnlineOrders, { nextFulfilmentStatus, updateRemoteFulfilmentStatus } from "../apps/api/src/routes/online-orders.js";
import { withEnv } from "./helpers.mjs";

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
    fulfilmentStatus: "new",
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

test("connector refreshes an updated order without sending a second ACK", async () => {
  const calls = [];
  const detail = {
    externalOrderId: "website-order-1", reference: "GN-1", paymentStatus: "Captured", fulfilmentStatus: "ready",
    currency: "GBP", totalMinor: 100, customer: { name: "Customer" },
    items: [{ sourceItemId: "item-1", nameEn: "Noodles", nameZh: "面", quantity: 1, unitPriceMinor: 100, lineTotalMinor: 100 }],
    createdAt: "2026-08-22T12:00:00.000Z"
  };
  const connector = new OnlineOrderConnector({
    baseUrl: "https://example.test", syncSecret: "sync-secret", importSecret: "import-secret",
    connectorId: "restaurant-pos-1", cursor: "124", localApiUrl: "http://api:4000",
    reconnectMinMs: 1, reconnectMaxMs: 2
  }, {
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, options });
      return { ok: true, status: 200, async json() { return url.includes("/internal/") ? { ok: true } : detail; } };
    },
    logger: { info() {}, error() {}, warn() {} }
  });

  await connector.handleEvent({ event: "order.updated", id: "125", data: JSON.stringify({ orderId: "website-order-1" }) });

  assert.equal(connector.cursor, "125");
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/api\/pos\/orders\/website-order-1$/);
  assert.match(calls[1].url, /\/internal\/online-orders\/import$/);
  assert.equal(calls.some((call) => call.url.endsWith("/ack")), false);
});

test("connector imports a Refunded update, advances the cursor, and never ACKs it", async () => {
  const calls = [];
  const detail = {
    externalOrderId: "website-order-1", reference: "GN-1", paymentStatus: "Refunded", fulfilmentStatus: "new",
    currency: "GBP", totalMinor: 100, customer: { name: "Customer" }, items: [], createdAt: "2026-08-22T12:00:00.000Z"
  };
  const connector = new OnlineOrderConnector({
    baseUrl: "https://example.test", syncSecret: "sync-secret", importSecret: "import-secret",
    connectorId: "restaurant-pos-1", cursor: "125", localApiUrl: "http://api:4000", reconnectMinMs: 1, reconnectMaxMs: 2
  }, {
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, options });
      return { ok: true, status: 200, async json() { return url.includes("/internal/") ? { ok: true, skipped: false } : detail; } };
    },
    logger: { info() {}, error() {}, warn() {} }
  });

  await connector.handleEvent({ event: "order.available", id: "126", data: JSON.stringify({ orderId: "website-order-1" }) });

  assert.equal(connector.cursor, "126");
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /\/internal\/online-orders\/import$/);
  assert.match(calls[1].options.body, /"cursor":"126"/);
  assert.equal(calls.some((call) => call.url.endsWith("/ack")), false);
});

test("connector keeps its cursor when saving a refund fails so it retries", async () => {
  const detail = { externalOrderId: "website-order-1", paymentStatus: "Refunded" };
  const connector = new OnlineOrderConnector({
    baseUrl: "https://example.test", syncSecret: "sync-secret", importSecret: "import-secret",
    connectorId: "restaurant-pos-1", cursor: "125", localApiUrl: "http://api:4000", reconnectMinMs: 1, reconnectMaxMs: 2
  }, {
    fetchImpl: async (url) => (url.includes("/internal/")
      ? { ok: false, status: 500, async json() { return {}; } }
      : { ok: true, status: 200, async json() { return detail; } }),
    logger: { info() {}, error() {}, warn() {} }
  });

  await assert.rejects(connector.handleEvent({ event: "order.updated", id: "126", data: JSON.stringify({ orderId: "website-order-1" }) }));
  assert.equal(connector.cursor, "125");
});

test("connector still stops on unexpected unpaid payment states", async () => {
  const connector = new OnlineOrderConnector({
    baseUrl: "https://example.test", syncSecret: "s", importSecret: "i", connectorId: "c", cursor: "1", localApiUrl: "http://api:4000"
  }, {
    fetchImpl: async () => ({ ok: true, status: 200, async json() { return { paymentStatus: "Pending" }; } }),
    logger: { info() {}, error() {}, warn() {} }
  });
  await assert.rejects(connector.handleEvent({ event: "order.updated", id: "2", data: JSON.stringify({ orderId: "o" }) }), /not Captured/);
  assert.equal(connector.cursor, "1");
});

test("kitchen tickets cannot be printed for non-Captured online orders", async () => {
  const handlers = new Map();
  const app = { get(path, h) { handlers.set(`GET ${path}`, h); }, post(path, h) { handlers.set(`POST ${path}`, h); }, patch(path, h) { handlers.set(`PATCH ${path}`, h); } };
  let printerLookups = 0;
  registerOnlineOrders({
    app,
    pool: { async query(sql) {
      if (sql.includes("FROM online_order_inbox WHERE id")) return { rows: [{ id: "inbox-1", external_order_id: "o", payment_status: "Refunded", total_minor: 100, customer_payload: {} }] };
      return { rows: [] };
    } },
    redis: {}, requirePermission: async () => true, query: async () => [], emit() {},
    getSettings: async () => { printerLookups += 1; return {}; }, selectPrinter: () => ({}), isValidPrinter: () => true, auditLog: async () => {}
  });
  let code;
  const result = await handlers.get("POST /online-orders/:id/print-kitchen")({ params: { id: "inbox-1" } }, { code(value) { code = value; } });
  assert.equal(code, 409);
  assert.match(result.error, /Captured/);
  assert.equal(printerLookups, 0);
});

test("website fulfilment update signs the exact PATCH body and follows the forward path", async () => {
  const calls = [];
  const timestamp = 1789300000;
  const result = await updateRemoteFulfilmentStatus({
    baseUrl: "https://example.test",
    secret: "sync-secret",
    connectorId: "qypos-main-till",
    externalOrderId: "website/order 1",
    fulfilmentStatus: "ready",
    timestamp,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 200, async text() { return JSON.stringify({ fulfilmentStatus: "ready" }); } };
    }
  });

  assert.deepEqual(result, { fulfilmentStatus: "ready" });
  assert.equal(calls[0].options.method, "PATCH");
  assert.equal(calls[0].options.body, '{"connectorId":"qypos-main-till","fulfilmentStatus":"ready"}');
  assert.equal(calls[0].options.headers.Authorization, "Bearer sync-secret");
  assert.equal(calls[0].options.headers["X-QYPOS-Sync-Timestamp"], String(timestamp));
  assert.equal(
    calls[0].options.headers["X-QYPOS-Sync-Signature"],
    signedHeaders({ secret: "sync-secret", method: "PATCH", url: calls[0].url, body: calls[0].options.body, timestamp })["X-QYPOS-Sync-Signature"]
  );
  assert.equal(nextFulfilmentStatus("new"), "preparing");
  assert.equal(nextFulfilmentStatus("preparing"), "ready");
  assert.equal(nextFulfilmentStatus("ready"), "collected");
  assert.equal(nextFulfilmentStatus("collected"), null);
  assert.equal(nextFulfilmentStatus("cancelled"), null);
});

test("admin fulfilment route updates local state only after the website accepts the transition", async () => {
  let handler;
  const statements = [];
  const emitted = [];
  const audited = [];
  const app = {
    get() {},
    post() {},
    patch(path, routeHandler) { if (path.endsWith("/fulfilment-status")) handler = routeHandler; }
  };
  const pool = {
    async query(sql, params) {
      statements.push({ sql, params });
      if (sql.includes("SELECT id, external_order_id")) {
        return { rows: [{ id: "inbox-1", external_order_id: "website-order-1", external_reference: "GN-1", payment_status: "Captured", fulfilment_status: "new" }] };
      }
      if (sql.includes("UPDATE online_order_inbox")) {
        return { rows: [{
          id: "inbox-1", external_order_id: "website-order-1", external_reference: "GN-1", payment_status: "Captured",
          fulfilment_status: "preparing", currency: "GBP", total_minor: 100, customer_payload: { name: "Customer" },
          status: "received", last_error: null, received_at: "2026-08-22T12:00:00.000Z", updated_at: "2026-08-22T12:01:00.000Z"
        }] };
      }
      return { rows: [] };
    }
  };
  registerOnlineOrders({
    app, pool, redis: {}, query: async () => [], emit: (event, data) => emitted.push({ event, data }),
    requirePermission: async () => true, getSettings: async () => ({}), selectPrinter: () => null, isValidPrinter: () => false,
    auditLog: async (...args) => audited.push(args)
  });
  const originalFetch = globalThis.fetch;
  let remoteBody;
  let remoteAccepted = false;
  globalThis.fetch = async (_url, options) => {
    remoteBody = options.body;
    if (!remoteAccepted) return { ok: false, status: 409, async text() { return '{"error":"invalid transition"}'; } };
    return { ok: true, status: 200, async text() { return '{"fulfilmentStatus":"preparing"}'; } };
  };
  const reply = { statusCode: 200, code(value) { this.statusCode = value; return this; } };
  try {
    const config = {
      ONLINE_ORDER_BASE_URL: "https://example.test",
      ONLINE_ORDER_SYNC_SECRET: "sync-secret",
      ONLINE_ORDER_CONNECTOR_ID: "qypos-main-till"
    };
    const rejected = await withEnv(config, () => handler({ params: { id: "inbox-1" }, body: { fulfilmentStatus: "preparing" } }, reply));
    assert.equal(reply.statusCode, 409);
    assert.equal(rejected.error, "invalid transition");
    assert.equal(statements.some((item) => item.sql.includes("UPDATE online_order_inbox")), false);

    remoteAccepted = true;
    reply.statusCode = 200;
    const result = await withEnv({
      ONLINE_ORDER_BASE_URL: "https://example.test",
      ONLINE_ORDER_SYNC_SECRET: "sync-secret",
      ONLINE_ORDER_CONNECTOR_ID: "qypos-main-till"
    }, () => handler({ params: { id: "inbox-1" }, body: { fulfilmentStatus: "preparing" } }, reply));
    assert.equal(reply.statusCode, 200);
    assert.equal(remoteBody, '{"connectorId":"qypos-main-till","fulfilmentStatus":"preparing"}');
    assert.equal(result.fulfilment_status, "preparing");
    assert.equal(statements.some((item) => item.sql.includes("UPDATE online_order_inbox")), true);
    assert.equal(emitted[0].event, "online_order.updated");
    assert.equal(audited.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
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
