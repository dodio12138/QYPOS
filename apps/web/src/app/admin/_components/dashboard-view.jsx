"use client";

import { useState } from "react";
import { Banknote, Calculator, CreditCard, DollarSign, Globe2, Percent, Receipt, ShoppingBag, Wallet } from "lucide-react";
import { labelOf } from "../../../lib/api";
import MetricCard from "./metric-card";

function t(locale, zh, en) { return locale === "en-GB" ? en : zh; }
function money(value, currency = "CNY", locale = "zh-CN") {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(Number(value || 0));
}
function pctDelta(curr, prev) {
  const c = Number(curr||0), p = Number(prev||0);
  if (!p) return null;
  return Math.round(((c-p)/p)*1000)/10;
}
function signedMoney(value, currency, locale) {
  const number = Number(value || 0);
  const formatted = money(Math.abs(number), currency, locale);
  return `${number >= 0 ? "+" : "-"}${formatted}`;
}

export default function Dashboard({ dashboard, auditLogs, locale, currency }) {
  const summary = dashboard?.summary || {};
  const yesterdaySummary = dashboard?.yesterdaySummary || null;
  const deliverySales = dashboard?.deliverySales || null;
  const deliverySalesYesterday = dashboard?.deliverySalesYesterday || null;
  const websiteSales = dashboard?.websiteSales || null;
  const websiteSalesYesterday = dashboard?.websiteSalesYesterday || null;
  const deliveryPlatforms = [
    ["deliveroo", t(locale, "Deliveroo", "Deliveroo")],
    ["ubereats", t(locale, "Uber Eats", "Uber Eats")]
  ];
  const [auditCollapsed, setAuditCollapsed] = useState(true);
  const [auditTimeFilter, setAuditTimeFilter] = useState("all");
  const [auditUserFilter, setAuditUserFilter] = useState("all");
  const [auditActionFilter, setAuditActionFilter] = useState("all");
  const [auditFrom, setAuditFrom] = useState(() => {
    const date = new Date(); date.setHours(0,0,0,0);
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}T00:00`;
  });
  const [auditTo, setAuditTo] = useState(() => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}T${String(date.getHours()).padStart(2,"0")}:${String(date.getMinutes()).padStart(2,"0")}`;
  });

  const auditUsers = [...new Map((auditLogs || []).map((log) => [log.actor_id || "system", log.actor_name || "System"])).entries()].sort((a, b) => a[1].localeCompare(b[1], locale));
  const auditActions = [...new Set((auditLogs || []).map((log) => log.action).filter(Boolean))].sort((a, b) => a.localeCompare(b));

  const filteredAuditLogs = (auditLogs || []).filter((log) => {
    const actorKey = log.actor_id || "system";
    if (auditUserFilter !== "all" && actorKey !== auditUserFilter) return false;
    if (auditActionFilter !== "all" && log.action !== auditActionFilter) return false;
    if (auditTimeFilter === "all") return true;
    const createdAt = new Date(log.created_at);
    if (auditTimeFilter === "custom") {
      const from = auditFrom ? new Date(auditFrom) : null;
      const to = auditTo ? new Date(auditTo) : null;
      if (from && createdAt < from) return false;
      if (to && createdAt > to) return false;
      return true;
    }
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const tomorrowStart = new Date(todayStart); tomorrowStart.setDate(tomorrowStart.getDate()+1);
    if (auditTimeFilter === "today") return createdAt >= todayStart && createdAt < tomorrowStart;
    if (auditTimeFilter === "yesterday") {
      const yesterdayStart = new Date(todayStart); yesterdayStart.setDate(yesterdayStart.getDate()-1);
      return createdAt >= yesterdayStart && createdAt < todayStart;
    }
    const days = auditTimeFilter === "7d" ? 7 : 30;
    return createdAt >= new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  });

  return (
    <div className="dashboard">
      {[
        [t(locale,"营业额","Revenue"),"revenue", DollarSign],
        [t(locale,"实收入账","Recorded income"),"recorded_income", Banknote],
        [t(locale,"折扣","Discount"),"discount", Percent],
        [t(locale,"净销售额","Net sales"),"net_sales", Wallet],
        ["Tax","tax", Calculator],
        [t(locale,"服务费","Service charge"),"service_charge", Receipt],
        [t(locale,"客单价","Average ticket"),"average_ticket", CreditCard]
      ].map(([label, key, Icon]) => {
        const value = summary[key];
        const currNum = Number(value || 0);
        const prevNum = yesterdaySummary ? Number(yesterdaySummary[key] || 0) : null;
        const delta = yesterdaySummary ? pctDelta(value, yesterdaySummary[key]) : null;
        const actualChange = yesterdaySummary ? currNum - prevNum : 0;
        const normalizedDelta = delta ?? (prevNum === 0 && currNum > 0 ? 100 : null);
        return (
          <MetricCard
            key={label}
            title={label}
            icon={Icon}
            value={money(value, currency, locale)}
            deltaPercent={normalizedDelta}
            changeText={yesterdaySummary ? signedMoney(actualChange, currency, locale) : ""}
            compareText={yesterdaySummary ? t(locale, "较昨日", "vs yesterday") : ""}
          />
        );
      })}
      <section className="wide-list dashboard-list" style={{ marginTop: 0 }}>
        <div className="panel-title split delivery-sales-heading">
          <h2>{t(locale, "今日网站销售", "Today’s website sales")}</h2>
          <small className="muted">{t(locale, "已付款网站订单独立统计，避免与店内 POS 重复记账", "Captured website orders are tracked separately to avoid double counting with POS sales")}</small>
        </div>
        <div className="dashboard delivery-dashboard-cards" style={{ marginTop: 10 }}>
          {[
            [t(locale, "网站营业额", "Website gross sales"), "gross_sales", Globe2, "money"],
            [t(locale, "网站订单", "Website orders"), "orders", Receipt, "number"],
            [t(locale, "网站菜品份数", "Website items sold"), "items_sold", ShoppingBag, "number"],
            [t(locale, "网站客单价", "Website average order"), "average_order", CreditCard, "money"]
          ].map(([label, key, Icon, kind]) => {
            const current = Number(websiteSales?.[key] || 0);
            const previous = Number(websiteSalesYesterday?.[key] || 0);
            const delta = websiteSalesYesterday ? pctDelta(current, previous) : null;
            const normalizedDelta = delta ?? (websiteSalesYesterday && previous === 0 && current > 0 ? 100 : null);
            return <MetricCard key={key} title={label} icon={Icon} value={kind === "money" ? money(current, websiteSales?.currency || currency, locale) : new Intl.NumberFormat(locale).format(current)} deltaPercent={normalizedDelta} changeText={websiteSalesYesterday ? (kind === "money" ? signedMoney(current - previous, websiteSales?.currency || currency, locale) : `${current - previous >= 0 ? "+" : ""}${current - previous}`) : ""} compareText={websiteSalesYesterday ? t(locale, "较昨日", "vs yesterday") : ""} />;
          })}
        </div>
      </section>
      <section className="wide-list dashboard-list" style={{ marginTop: 0 }}>
        <div className="panel-title split delivery-sales-heading">
          <h2>{t(locale, "今日外卖平台", "Today’s delivery platforms")}</h2>
          <small className="muted">{t(locale, "单独统计，不混入店内 POS 营业额", "Tracked separately from in-store POS revenue")}</small>
        </div>
        <div className="dashboard delivery-dashboard-cards" style={{ marginTop: 10 }}>
          {deliveryPlatforms.flatMap(([platform, platformLabel]) => [
            [platform, `${platformLabel} ${t(locale, "营业额", "gross sales")}`, "gross_amount", DollarSign, "money"],
            [platform, `${platformLabel} ${t(locale, "已送达订单", "delivered orders")}`, "delivered_orders", Receipt, "number"],
            [platform, `${platformLabel} ${t(locale, "取消单（不计营业额）", "cancelled orders (excluded)")}`, "cancelled_orders", Receipt, "number"],
            [platform, `${platformLabel} ${t(locale, "外卖现金", "delivery cash")}`, "paid_in_cash", Banknote, "money"]
          ]).map(([platform, label, key, Icon, kind]) => {
            const current = Number((deliverySales?.platforms || []).find((item) => item.platform === platform)?.[key] || 0);
            const previous = Number((deliverySalesYesterday?.platforms || []).find((item) => item.platform === platform)?.[key] || 0);
            const delta = deliverySalesYesterday ? pctDelta(current, previous) : null;
            const normalizedDelta = delta ?? (deliverySalesYesterday && previous === 0 && current > 0 ? 100 : null);
            return <MetricCard key={`${platform}-${key}`} title={label} icon={Icon} value={kind === "money" ? money(current, "GBP", locale) : new Intl.NumberFormat(locale).format(current)} deltaPercent={normalizedDelta} changeText={deliverySalesYesterday ? (kind === "money" ? signedMoney(current - previous, "GBP", locale) : `${current - previous >= 0 ? "+" : ""}${current - previous}`) : ""} compareText={deliverySalesYesterday ? t(locale, "较昨日", "vs yesterday") : ""} />;
          })}
        </div>
      </section>
      <section className="wide-list dashboard-list report-hot-items">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0 }}>{t(locale, "热销菜品", "Top items")}</h2>
          <small className="muted">{t(locale, "顶部为今日热销", "Top items for today")}</small>
        </div>
        <div className="hot-items-grid" style={{ marginTop: 10 }}>
          {(dashboard?.hotItems || []).map((item) => (
            <div className="hot-item-card" key={labelOf(item.name_i18n, locale)}>
              <strong style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: '#000' }}>{labelOf(item.name_i18n, locale)}</strong>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                <span className="muted">{t(locale, "销量", "Qty")} {item.quantity}</span>
                <strong style={{ fontSize: 14, color: '#000' }}>{money(item.sales, currency, locale)}</strong>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="wide-list dashboard-list">
        <div className="audit-log-head">
          <div><h2>{t(locale, "审计日志", "Audit log")}</h2><span>{filteredAuditLogs.length} {t(locale, "条", "entries")}</span></div>
          <div className="audit-log-filters">
            <label>{t(locale, "时间", "Time")}<select value={auditTimeFilter} onChange={(e) => { setAuditTimeFilter(e.target.value); setAuditCollapsed(true); }}>
              <option value="all">{t(locale, "全部时间", "All time")}</option>
              <option value="today">{t(locale, "今天", "Today")}</option>
              <option value="yesterday">{t(locale, "昨天", "Yesterday")}</option>
              <option value="7d">{t(locale, "近 7 天", "Last 7 days")}</option>
              <option value="30d">{t(locale, "近 30 天", "Last 30 days")}</option>
              <option value="custom">{t(locale, "自定义范围", "Custom range")}</option>
            </select></label>
            {auditTimeFilter === "custom" && <>
              <label>{t(locale, "开始时间", "From")}<input type="datetime-local" value={auditFrom} max={auditTo || undefined} onChange={(e) => { setAuditFrom(e.target.value); setAuditCollapsed(true); }} /></label>
              <label>{t(locale, "结束时间", "To")}<input type="datetime-local" value={auditTo} min={auditFrom || undefined} onChange={(e) => { setAuditTo(e.target.value); setAuditCollapsed(true); }} /></label>
            </>}
            <label>{t(locale, "用户", "User")}<select value={auditUserFilter} onChange={(e) => { setAuditUserFilter(e.target.value); setAuditCollapsed(true); }}>
              <option value="all">{t(locale, "全部用户", "All users")}</option>
              {auditUsers.map(([id, name]) => <option value={id} key={id}>{name}</option>)}
            </select></label>
            <label>{t(locale, "具体操作", "Action")}<select className="audit-action-select" value={auditActionFilter} onChange={(e) => { setAuditActionFilter(e.target.value); setAuditCollapsed(true); }}>
              <option value="all">{t(locale, "全部操作", "All actions")}</option>
              {auditActions.map((action) => <option value={action} key={action}>{action}</option>)}
            </select></label>
            {filteredAuditLogs.length > 6 && <button className="link-button" onClick={() => setAuditCollapsed((s) => !s)}>{auditCollapsed ? t(locale, "显示更多", "Show more") : t(locale, "收起", "Collapse")}</button>}
          </div>
        </div>
        {filteredAuditLogs.slice(0, auditCollapsed ? 6 : 100).map((log) => (
          <div className="list-row audit-row" key={log.id}>
            <span>{log.action}</span><span>{log.actor_name || "System"}</span><span>{log.entity_type}</span>
            <small>{new Date(log.created_at).toLocaleString(locale)}</small>
          </div>
        ))}
        {!filteredAuditLogs.length && <div className="empty">{t(locale, "当前筛选条件下暂无审计记录", "No audit logs for the current filters")}</div>}
      </section>
    </div>
  );
}
