export const RESERVATION_ALERT_ACKNOWLEDGED_KEY = "qypos_reservation_alert_acknowledged_v1";
export const POS_RESERVATION_ALERT_ACKNOWLEDGED_KEY = "qypos_pos_reservation_alert_acknowledged_v1";
const MAX_ACKNOWLEDGED_ALERTS = 200;
const ALERT_STATUSES = new Set(["confirmed", "requested"]);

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

export function mergeUnacknowledgedReservationAlerts(current, items, acknowledgedIds) {
  const queuedIds = new Set(current.map((item) => String(item.id)));
  const acknowledged = acknowledgedIds instanceof Set ? acknowledgedIds : new Set(acknowledgedIds || []);
  const additions = (Array.isArray(items) ? items : [])
    .filter((item) => item?.id && ALERT_STATUSES.has(item.status))
    .filter((item) => !queuedIds.has(String(item.id)) && !acknowledged.has(String(item.id)))
    .sort((left, right) => String(left.last_synced_at || "").localeCompare(String(right.last_synced_at || "")))
    .map((item) => ({ ...item, alertKey: String(item.id), catchUp: true }));
  return additions.length ? [...current, ...additions] : current;
}
