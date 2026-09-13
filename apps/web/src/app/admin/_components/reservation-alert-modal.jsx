"use client";

import { BellRing, CalendarDays, Clock3, Eye, UserRound, UsersRound, X } from "lucide-react";
import { useEffect } from "react";
import { t } from "./helpers";

function wallDate(value) { return String(value || "").slice(0, 10) || "—"; }
function wallTime(value) { return String(value || "").slice(0, 5) || "—"; }

function statusLabel(status, locale) {
  const labels = {
    confirmed: ["已确认", "Confirmed"], requested: ["待审核", "Requested"], declined: ["已拒绝", "Declined"],
    cancelled: ["已取消", "Cancelled"], completed: ["已完成", "Completed"], no_show: ["未到店", "No show"]
  };
  const label = labels[status];
  return label ? t(locale, label[0], label[1]) : status || "—";
}

export default function ReservationAlertModal({ reservation, locale, onView, onDismiss, actionLabel }) {
  const alertActive = Boolean(reservation);
  const alertKey = reservation?.alertKey;
  const reservationId = reservation?.id;
  const reservationStatus = reservation?.status;
  useEffect(() => {
    if (!alertActive || typeof window === "undefined") return undefined;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return undefined;
    const context = new AudioContextClass();
    context.resume().catch(() => {});
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.connect(context.destination);
    [[740, 0, 0.14], [932, 0.17, 0.14], [1175, 0.34, 0.28]].forEach(([frequency, offset, duration]) => {
      const oscillator = context.createOscillator();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      oscillator.connect(gain);
      const start = context.currentTime + offset;
      oscillator.start(start);
      oscillator.stop(start + duration);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.2, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    });
    if (navigator.vibrate) navigator.vibrate(reservationStatus === "requested" ? [160, 80, 160, 80, 220] : [140, 80, 140]);
    const closeTimer = window.setTimeout(() => context.close().catch(() => {}), 1200);
    return () => {
      window.clearTimeout(closeTimer);
      context.close().catch(() => {});
    };
  }, [alertActive, alertKey, reservationId, reservationStatus]);

  if (!reservation) return null;
  const requested = reservation.status === "requested";
  const loading = !reservation.test && !reservation.customer_phone && !reservation.customer_email;
  return (
    <div className="online-order-alert-backdrop" role="presentation" aria-live="assertive">
      <section className={`online-order-alert-modal reservation-alert-modal ${requested ? "is-requested" : ""}`} role="alertdialog" aria-modal="true" aria-labelledby="reservation-alert-title" aria-describedby="reservation-alert-description">
        <div className="online-order-alert-ribbon">{reservation.test ? t(locale, "预约弹窗测试", "Reservation alert test") : requested ? t(locale, "待人工审核", "Review required") : t(locale, "新网站预约", "New website reservation")}</div>
        <button type="button" className="online-order-alert-close" onClick={onDismiss} title={t(locale, "稍后处理", "Handle later")}><X size={22} /></button>
        <div className="online-order-alert-heading">
          <div className="online-order-alert-icon"><BellRing size={34} strokeWidth={2.4} /></div>
          <div>
            <p className="online-order-alert-kicker">{requested ? t(locale, "需要处理", "Action required") : t(locale, "预约已同步", "Reservation synced")}</p>
            <h2 id="reservation-alert-title">{requested ? t(locale, "收到待审核预约", "Reservation needs review") : t(locale, "收到网站预约", "Website reservation received")}</h2>
            <p id="reservation-alert-description">{requested
              ? t(locale, "请查看人数与联系方式，并按现有流程联系顾客。", "Review the party size and contact details, then contact the guest through the current process.")
              : t(locale, "预约已保存到网站预约列表。", "The reservation has been saved to the Website reservations list.")}</p>
          </div>
        </div>

        <div className="online-order-alert-reference reservation-alert-reference">
          <div><span>{t(locale, "预约号", "Reference")}</span><strong>{reservation.website_reference || "—"}</strong></div>
          <div><span>{t(locale, "状态", "Status")}</span><strong className={`reservation-status is-${reservation.status}`}>{statusLabel(reservation.status, locale)}</strong></div>
        </div>

        <div className="reservation-alert-facts">
          <div><CalendarDays size={18} /><span>{t(locale, "日期", "Date")}</span><strong>{wallDate(reservation.reservation_date)}</strong></div>
          <div><Clock3 size={18} /><span>{t(locale, "时间", "Time")}</span><strong>{wallTime(reservation.reservation_time)}</strong></div>
          <div><UsersRound size={18} /><span>{t(locale, "人数", "Party")}</span><strong>{reservation.party_size || (loading ? "…" : "—")}</strong></div>
        </div>

        <div className="online-order-alert-customer reservation-alert-customer">
          <b><UserRound size={16} />{t(locale, "顾客信息", "Guest details")}</b>
          <span>{reservation.customer_name || (loading ? t(locale, "正在加载预约详情…", "Loading reservation details…") : "—")}</span>
          {reservation.customer_phone && <span>{reservation.customer_phone}</span>}
          {reservation.customer_email && <span>{reservation.customer_email}</span>}
          {reservation.customer_note && <span>{t(locale, "备注：", "Note: ")}{reservation.customer_note}</span>}
        </div>

        {requested && <div className="online-order-alert-notice reservation-review-notice"><UsersRound size={18} />{t(locale, "该预约处于待审核状态。网站尚未提供确认或拒绝回写，请先人工核对并联系顾客。", "This reservation requires review. The website does not yet support approve or decline writeback, so verify it and contact the guest manually.")}</div>}
        <div className="online-order-alert-actions">
          <button type="button" className="online-order-alert-later" onClick={onDismiss}>{t(locale, "稍后处理", "Handle later")}</button>
          <button type="button" className="online-order-alert-accept reservation-alert-view" onClick={onView}><Eye size={21} />{actionLabel || t(locale, "查看预约", "View reservation")}</button>
        </div>
      </section>
    </div>
  );
}
