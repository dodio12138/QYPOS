"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Check, Eye, RefreshCw, ShoppingBag } from "lucide-react";
import { api, money, t } from "./helpers";

function customerValue(customer, key) { return customer?.[key] || "—"; }
function wallDate(value) { return String(value || "").slice(0, 10) || "—"; }
function wallTime(value) { return String(value || "").slice(0, 5) || "—"; }

function reservationStatus(status, locale) {
  const labels = {
    confirmed: ["已确认", "Confirmed"], requested: ["待审核", "Requested"], declined: ["已拒绝", "Declined"],
    cancelled: ["已取消", "Cancelled"], completed: ["已完成", "Completed"], no_show: ["未到店", "No show"]
  };
  const label = labels[status];
  return label ? t(locale, label[0], label[1]) : status;
}

function fulfilmentStatus(status, locale) {
  const labels = {
    new: ["新订单", "New"], preparing: ["制作中", "Preparing"], ready: ["已备妥", "Ready"],
    collected: ["已完成", "Completed"], cancelled: ["已取消", "Cancelled"]
  };
  const label = labels[status];
  return label ? t(locale, label[0], label[1]) : status;
}

function nextFulfilmentStatus(status) {
  return { new: "preparing", preparing: "ready", ready: "collected" }[status] || null;
}

const FULFILMENT_STEPS = [
  { status: "preparing", rank: 1, zh: "确认", en: "Confirm" },
  { status: "ready", rank: 2, zh: "Ready", en: "Ready" },
  { status: "collected", rank: 3, zh: "Collected", en: "Collected" }
];

function FulfilmentButtons({ status, busy, locale, onAdvance }) {
  const rank = { new: 0, preparing: 1, ready: 2, collected: 3 }[status] ?? -1;
  return <div className="online-order-fulfilment-buttons" aria-label={t(locale, "订单履约步骤", "Order fulfilment steps")}>
    {FULFILMENT_STEPS.map((step) => {
      const complete = rank >= step.rank;
      const next = rank + 1 === step.rank;
      return <button
        type="button"
        key={step.status}
        className={complete ? "is-complete" : next ? "primary is-next" : "is-pending"}
        disabled={busy || !next}
        onClick={() => onAdvance(step.status)}
        aria-label={`${t(locale, step.zh, step.en)}${complete ? t(locale, "，已完成", ", completed") : ""}`}
      >
        {complete && <Check size={14} />}
        {busy && next ? t(locale, "同步中…", "Syncing…") : t(locale, step.zh, step.en)}
      </button>;
    })}
  </div>;
}

export default function WebsiteView({ locale, currency, onNotify, requestedReservationId, onRequestedReservationOpened }) {
  const [section, setSection] = useState("reservations");
  const [orders, setOrders] = useState({ items: [], total: 0 });
  const [reservations, setReservations] = useState({ items: [], total: 0 });
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [selectedReservation, setSelectedReservation] = useState(null);
  const [reservationFilter, setReservationFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  const [statusBusyId, setStatusBusyId] = useState(null);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const reservationQuery = reservationFilter === "today"
        ? `?limit=100&from=${today}&to=${today}`
        : `?limit=100${reservationFilter === "all" ? "" : `&status=${reservationFilter}`}`;
      const [nextOrders, nextReservations] = await Promise.all([
        api("/ops/online-orders?limit=100"), api(`/ops/reservations${reservationQuery}`)
      ]);
      setOrders(nextOrders);
      setReservations(nextReservations);
    } catch (error) { onNotify(error.message); } finally { setBusy(false); }
  }, [onNotify, reservationFilter]);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const onWebsiteEvent = () => {
      refresh();
      if (selectedOrder?.id) api(`/ops/online-orders/${encodeURIComponent(selectedOrder.id)}`).then(setSelectedOrder).catch(() => {});
    };
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener("qypos:online-order-received", onWebsiteEvent);
    window.addEventListener("qypos:reservation-received", onWebsiteEvent);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("qypos:online-order-received", onWebsiteEvent);
      window.removeEventListener("qypos:reservation-received", onWebsiteEvent);
    };
  }, [refresh, selectedOrder?.id]);

  async function showOrder(order) {
    try { setSelectedReservation(null); setSelectedOrder(await api(`/ops/online-orders/${order.id}`)); }
    catch (error) { onNotify(error.message); }
  }
  async function showReservation(reservation) {
    try { setSelectedOrder(null); setSelectedReservation(await api(`/ops/reservations/${reservation.id}`)); }
    catch (error) { onNotify(error.message); }
  }
  async function advanceOrder(order, targetStatus) {
    if (nextFulfilmentStatus(order.fulfilment_status || "new") !== targetStatus) return;
    setStatusBusyId(order.id);
    try {
      const updated = await api(`/ops/online-orders/${encodeURIComponent(order.id)}/fulfilment-status`, {
        method: "PATCH",
        body: JSON.stringify({ fulfilmentStatus: targetStatus })
      });
      setOrders((current) => ({ ...current, items: current.items.map((item) => item.id === order.id ? { ...item, ...updated } : item) }));
      setSelectedOrder((current) => current?.id === order.id ? { ...current, ...updated } : current);
      onNotify(t(locale, `订单已更新为${fulfilmentStatus(targetStatus, locale)}`, `Order updated to ${fulfilmentStatus(targetStatus, locale)}`));
    } catch (error) {
      onNotify(error.message);
    } finally {
      setStatusBusyId(null);
    }
  }

  useEffect(() => {
    if (!requestedReservationId) return;
    let cancelled = false;
    setSection("reservations");
    api(`/ops/reservations/${encodeURIComponent(requestedReservationId)}`)
      .then((detail) => {
        if (cancelled) return;
        setSelectedOrder(null);
        setSelectedReservation(detail);
        onRequestedReservationOpened?.();
        window.requestAnimationFrame(() => document.getElementById("reservation-detail")?.scrollIntoView({ behavior: "smooth", block: "start" }));
      })
      .catch((error) => {
        if (!cancelled) {
          onNotify(error.message);
          onRequestedReservationOpened?.();
        }
      });
    return () => { cancelled = true; };
  }, [requestedReservationId, onNotify, onRequestedReservationOpened]);

  return <div className="settings-top online-orders-page">
    <section className="delivery-page-intro">
      <div><span className="delivery-page-kicker">{t(locale, "网站", "Website")}</span><h2>{t(locale, "网站预约与订单", "Website reservations and orders")}</h2>
        <p className="muted">{t(locale, "预约和已付款网站订单在同一页面管理。预约时间按伦敦当地墙上时间显示，不做时区换算。", "Manage reservations and captured website orders together. Reservation times are shown as London wall time without timezone conversion.")}</p></div>
      <button type="button" className="link-button" onClick={refresh} disabled={busy}><RefreshCw size={16} />{t(locale, "刷新", "Refresh")}</button>
    </section>

    <div className="reports-preset-group website-section-tabs">
      <button type="button" className={section === "reservations" ? "selected" : ""} onClick={() => setSection("reservations")}><CalendarDays size={16} />{t(locale, `预约 (${reservations.total})`, `Reservations (${reservations.total})`)}</button>
      <button type="button" className={section === "orders" ? "selected" : ""} onClick={() => setSection("orders")}><ShoppingBag size={16} />{t(locale, `网络订单 (${orders.total})`, `Online orders (${orders.total})`)}</button>
    </div>

    {section === "reservations" && <section className="panel settings-section">
      <div className="panel-title split"><h2>{t(locale, "网站预约", "Website reservations")}</h2><div className="reports-preset-group reservation-filter-tabs">
        {[["all", t(locale, "全部", "All")], ["today", t(locale, "今日", "Today")], ["requested", t(locale, "待审核", "Requested")], ["confirmed", t(locale, "已确认", "Confirmed")], ["cancelled", t(locale, "已取消", "Cancelled")]].map(([value, label]) => <button type="button" key={value} className={reservationFilter === value ? "selected" : ""} onClick={() => setReservationFilter(value)}>{label}</button>)}
      </div></div>
      <div className="table-scroll"><table className="data-table"><thead><tr><th>{t(locale, "预约号", "Reference")}</th><th>{t(locale, "日期", "Date")}</th><th>{t(locale, "时间", "Time")}</th><th>{t(locale, "人数", "Party")}</th><th>{t(locale, "顾客", "Customer")}</th><th>{t(locale, "状态", "Status")}</th><th /></tr></thead><tbody>
        {reservations.items.map((reservation) => <tr key={reservation.id}><td>{reservation.website_reference}</td><td>{wallDate(reservation.reservation_date)}</td><td>{wallTime(reservation.reservation_time)}</td><td>{reservation.party_size}</td><td>{reservation.customer_name}</td><td><span className={`reservation-status is-${reservation.status}`}>{reservationStatus(reservation.status, locale)}</span></td><td><button type="button" className="icon-button" onClick={() => showReservation(reservation)} title={t(locale, "查看预约", "View reservation")}><Eye size={16} /></button></td></tr>)}
        {!reservations.items.length && <tr><td colSpan="7" className="muted">{t(locale, "当前筛选下暂无预约", "No reservations for this filter")}</td></tr>}
      </tbody></table></div>
    </section>}

    {section === "orders" && <section className="panel settings-section">
      <div className="panel-title"><h2>{t(locale, "已接收网络订单", "Received online orders")}</h2><span className="muted">{orders.total}</span></div>
      <div className="table-scroll"><table className="data-table"><thead><tr><th>{t(locale, "订单号", "Reference")}</th><th>UUID</th><th>{t(locale, "顾客", "Customer")}</th><th>{t(locale, "付款", "Payment")}</th><th>{t(locale, "履约状态", "Fulfilment")}</th><th>{t(locale, "总额", "Total")}</th><th>{t(locale, "接收时间", "Received")}</th><th /></tr></thead><tbody>
        {orders.items.map((order) => <tr key={order.id}><td>{order.external_reference}</td><td><code>{order.external_order_id}</code></td><td>{customerValue(order.customer, "name")}</td><td>{order.payment_status}</td><td><span className={`reservation-status is-${order.fulfilment_status || "new"}`}>{fulfilmentStatus(order.fulfilment_status || "new", locale)}</span></td><td>{money(Number(order.total_minor) / 100, order.currency || currency, locale)}</td><td>{new Date(order.received_at).toLocaleString(locale)}</td><td><div className="online-order-row-actions"><FulfilmentButtons status={order.fulfilment_status || "new"} busy={statusBusyId === order.id} locale={locale} onAdvance={(targetStatus) => advanceOrder(order, targetStatus)} /><button type="button" className="icon-button" onClick={() => showOrder(order)} title={t(locale, "查看原始订单", "View raw order")}><Eye size={16} /></button></div></td></tr>)}
        {!orders.items.length && <tr><td colSpan="8" className="muted">{t(locale, "暂无网络订单", "No online orders received")}</td></tr>}
      </tbody></table></div>
    </section>}

    {selectedReservation && <section id="reservation-detail" className="panel settings-section online-order-detail">
      <div className="panel-title"><h2>{selectedReservation.website_reference}</h2><button type="button" onClick={() => setSelectedReservation(null)}>×</button></div>
      <div className="online-order-meta"><span><b>{t(locale, "状态", "Status")}</b><span className={`reservation-status is-${selectedReservation.status}`}>{reservationStatus(selectedReservation.status, locale)}</span></span><span><b>{t(locale, "预约时间", "Reservation time")}</b>{wallDate(selectedReservation.reservation_date)} {wallTime(selectedReservation.reservation_time)}</span><span><b>{t(locale, "人数", "Party size")}</b>{selectedReservation.party_size}</span><span><b>{t(locale, "顾客", "Customer")}</b>{selectedReservation.customer_name}</span><span><b>{t(locale, "电话", "Phone")}</b>{selectedReservation.customer_phone}</span><span><b>Email</b>{selectedReservation.customer_email}</span><span><b>{t(locale, "备注", "Note")}</b>{selectedReservation.customer_note || "—"}</span><span><b>{t(locale, "同步时间", "Synced")}</b>{new Date(selectedReservation.last_synced_at).toLocaleString(locale)}</span></div>
      {selectedReservation.status === "requested" && <div className="notice-inline">{t(locale, "11 人及以上预约需人工审核；网站当前未提供确认或拒绝回写接口，请通过现有业务流程联系顾客。", "Reservations for 11 or more guests require staff review. The website does not yet provide approve/decline writeback, so contact the guest through the current business process.")}</div>}
    </section>}

    {selectedOrder && <section className="panel settings-section online-order-detail">
      <div className="panel-title"><h2>{selectedOrder.external_reference}</h2><div className="online-order-detail-actions"><FulfilmentButtons status={selectedOrder.fulfilment_status || "new"} busy={statusBusyId === selectedOrder.id} locale={locale} onAdvance={(targetStatus) => advanceOrder(selectedOrder, targetStatus)} /><button type="button" onClick={() => setSelectedOrder(null)}>×</button></div></div>
      <div className="online-order-meta"><span><b>{t(locale, "履约状态", "Fulfilment")}</b><span className={`reservation-status is-${selectedOrder.fulfilment_status || "new"}`}>{fulfilmentStatus(selectedOrder.fulfilment_status || "new", locale)}</span></span><span><b>UUID</b><code>{selectedOrder.external_order_id}</code></span><span><b>{t(locale, "顾客", "Customer")}</b>{customerValue(selectedOrder.customer, "name")}</span><span><b>{t(locale, "电话", "Phone")}</b>{customerValue(selectedOrder.customer, "phone")}</span><span><b>Email</b>{customerValue(selectedOrder.customer, "email")}</span><span><b>{t(locale, "备注", "Note")}</b>{customerValue(selectedOrder.customer, "note")}</span><span><b>{t(locale, "总额", "Total")}</b>{money(Number(selectedOrder.total_minor) / 100, selectedOrder.currency || currency, locale)}</span></div>
      <div className="table-scroll"><table className="data-table"><thead><tr><th>sourceItemId</th><th>{t(locale, "英文名称", "English name")}</th><th>{t(locale, "中文名称", "Chinese name")}</th><th>{t(locale, "选项", "Option")}</th><th>{t(locale, "数量", "Qty")}</th><th>{t(locale, "单价", "Unit")}</th><th>{t(locale, "小计", "Line total")}</th></tr></thead><tbody>
        {selectedOrder.items.map((item) => <tr key={item.id}><td><code>{item.source_item_id}</code></td><td>{item.name_en}</td><td>{item.name_zh}</td><td>{item.option_label_en || item.option_label_zh || "—"}</td><td>{item.quantity}</td><td>{money(item.unit_price_minor / 100, selectedOrder.currency, locale)}</td><td>{money(item.line_total_minor / 100, selectedOrder.currency, locale)}</td></tr>)}
      </tbody></table></div><details><summary>{t(locale, "查看原始订单 JSON", "View raw order JSON")}</summary><pre className="online-order-raw">{JSON.stringify(selectedOrder.raw_payload, null, 2)}</pre></details>
    </section>}
  </div>;
}
