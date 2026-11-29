export const RESERVATION_ALERT_ACKNOWLEDGED_KEY = "qypos_reservation_alert_acknowledged_v1";
export const POS_RESERVATION_ALERT_ACKNOWLEDGED_KEY = "qypos_pos_reservation_alert_acknowledged_v1";
const MAX_ACKNOWLEDGED_ALERTS = 200;
const ALERT_STATUSES = new Set(["confirmed", "requested"]);
// Catch-up only recovers alerts missed while disconnected; anything first received
// earlier than this is history and must never pop up again.
export const RESERVATION_ALERT_CATCH_UP_MS = 12 * 60 * 60 * 1000;

function receivedTime(item) {
  return Date.parse(item?.received_at || "");
}

export function readAcknowledgedReservationAlerts(storage, storageKey = RESERVATION_ALERT_ACKNOWLEDGED_KEY) {
  if (!storage) return new Set();
  try {
    const value = JSON.parse(storage.getItem(storageKey) || "[]");
    return new Set(Array.isArray(value) ? value.filter((id) => typeof id === "string" && id) : []);
  } catch {
    return new Set();
  }
}

export function rememberAcknowledgedReservationAlert(storage, id, storageKey = RESERVATION_ALERT_ACKNOWLEDGED_KEY) {
  if (!storage || typeof id !== "string" || !id) return;
  const acknowledged = [...readAcknowledgedReservationAlerts(storage, storageKey)];
  const next = [...acknowledged.filter((value) => value !== id), id].slice(-MAX_ACKNOWLEDGED_ALERTS);
  try { storage.setItem(storageKey, JSON.stringify(next)); } catch { /* storage may be unavailable */ }
}

export function mergeUnacknowledgedReservationAlerts(current, items, acknowledgedIds, now = Date.now()) {
  const queuedIds = new Set(current.map((item) => String(item.id)));
  const acknowledged = acknowledgedIds instanceof Set ? acknowledgedIds : new Set(acknowledgedIds || []);
  const additions = (Array.isArray(items) ? items : [])
    .filter((item) => item?.id && ALERT_STATUSES.has(item.status))
    .filter((item) => {
      const received = receivedTime(item);
      return Number.isFinite(received) && now - received <= RESERVATION_ALERT_CATCH_UP_MS;
    })
    .filter((item) => !queuedIds.has(String(item.id)) && !acknowledged.has(String(item.id)))
    .sort((left, right) => receivedTime(left) - receivedTime(right))
    .map((item) => ({ ...item, alertKey: String(item.id), catchUp: true }));
  return additions.length ? [...current, ...additions] : current;
}
