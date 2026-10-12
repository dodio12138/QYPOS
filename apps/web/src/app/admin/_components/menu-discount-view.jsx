"use client";

import { Copy, Pencil, Plus, Power, Search, Tag, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, labelOf } from "../../../lib/api";

const LONDON_TIME_ZONE = "Europe/London";

function t(locale, zh, en) {
  return locale === "en-GB" ? en : zh;
}

function londonParts(value) {
  return Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON_TIME_ZONE,
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(value)).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}

function toLondonInput(value) {
  if (!value) return "";
  const parts = londonParts(value);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// datetime-local carries no zone. Resolve its wall-clock fields against London
// so browser locale and daylight saving time do not change the saved instant.
function londonInputToIso(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value || "");
  if (!match) return "";
  const wanted = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
  for (const offsetHours of [1, 0]) {
    const instant = wanted - offsetHours * 60 * 60 * 1000;
    const parts = londonParts(instant);
    if (`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}` === value) {
      return new Date(instant).toISOString();
    }
  }
  return "";
}

function dateRange() {
  const now = new Date();
  const end = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  return { starts_at: toLondonInput(now), ends_at: toLondonInput(end) };
}

function blankForm() {
  return {
    name_i18n: { "zh-CN": "", "en-GB": "" },
    discount_rate: "8",
    ...dateRange(),
    enabled: true,
    item_ids: []
  };
}

function campaignStatus(campaign, locale) {
  if (!campaign.enabled) return { key: "paused", label: t(locale, "已暂停", "Paused") };
  const now = Date.now();
  if (new Date(campaign.starts_at).getTime() > now) return { key: "upcoming", label: t(locale, "待开始", "Upcoming") };
  if (new Date(campaign.ends_at).getTime() <= now) return { key: "ended", label: t(locale, "已结束", "Ended") };
  return { key: "running", label: t(locale, "进行中", "Running") };
}

function itemPricePreview(item, currency, locale, rate) {
  const variants = Array.isArray(item.variants) ? item.variants : [];
  if (!variants.length) return "";
  return variants.map((variant) => {
    const price = Number(variant.price || 0);
    const discounted = price * (Number(rate || 10) / 10);
    const variantName = labelOf(variant.name_i18n, locale);
    const format = (amount) => new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount);
    return `${variantName ? `${variantName} ` : ""}${format(price)} → ${format(discounted)}`;
  }).join(" · ");
}

function formFromCampaign(campaign) {
  return {
    name_i18n: {
      "zh-CN": campaign.name_i18n?.["zh-CN"] || "",
      "en-GB": campaign.name_i18n?.["en-GB"] || ""
    },
    discount_rate: String(campaign.discount_rate ?? 8),
    starts_at: toLondonInput(campaign.starts_at),
    ends_at: toLondonInput(campaign.ends_at),
    enabled: campaign.enabled !== false,
    item_ids: Array.isArray(campaign.item_ids) ? campaign.item_ids : []
  };
}

export default function MenuDiscountView({ menu, locale, currency, onNotify }) {
  const [campaigns, setCampaigns] = useState([]);
  const [form, setForm] = useState(blankForm);
  const [editingId, setEditingId] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api("/menu/discount-campaigns");
      setCampaigns(Array.isArray(result) ? result : result?.items || []);
    } catch (error) {
      onNotify?.(error.message);
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => { load(); }, [load]);

  const filteredItems = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return (menu.items || []).filter((item) => !normalized
      || labelOf(item.name_i18n, "zh-CN").toLowerCase().includes(normalized)
      || labelOf(item.name_i18n, "en-GB").toLowerCase().includes(normalized));
  }, [menu.items, query]);

  const overlappingCampaigns = useMemo(() => {
    if (!form.enabled || !form.item_ids.length) return [];
    const start = Date.parse(londonInputToIso(form.starts_at));
    const end = Date.parse(londonInputToIso(form.ends_at));
    if (!Number.isFinite(start) || !Number.isFinite(end)) return [];
    return campaigns.filter((campaign) => campaign.id !== editingId && campaign.enabled
      && Date.parse(campaign.starts_at) < end && Date.parse(campaign.ends_at) > start
      && campaign.item_ids?.some((id) => form.item_ids.includes(id)));
  }, [campaigns, editingId, form.enabled, form.ends_at, form.item_ids, form.starts_at]);

  function startNew() {
    setEditingId(null);
    setForm(blankForm());
    setQuery("");
    setFormOpen(true);
  }

  function cancelEdit() {
    setEditingId(null);
    setForm(blankForm());
    setFormOpen(false);
    setQuery("");
  }

  function editCampaign(campaign) {
    setEditingId(campaign.id);
    setForm(formFromCampaign(campaign));
    setQuery("");
    setFormOpen(true);
  }

  function copyCampaign(campaign) {
    const next = formFromCampaign(campaign);
    next.name_i18n = {
      "zh-CN": `${next.name_i18n["zh-CN"]}${next.name_i18n["zh-CN"] ? "（副本）" : ""}`,
      "en-GB": `${next.name_i18n["en-GB"]}${next.name_i18n["en-GB"] ? " (copy)" : ""}`
    };
    Object.assign(next, dateRange());
    setEditingId(null);
    setForm(next);
    setQuery("");
    setFormOpen(true);
  }

  function toggleItem(id) {
    setForm((current) => ({
      ...current,
      item_ids: current.item_ids.includes(id) ? current.item_ids.filter((itemId) => itemId !== id) : [...current.item_ids, id]
    }));
  }

  async function save(event) {
    event.preventDefault();
    const discountRate = Number(form.discount_rate);
    const startsAt = londonInputToIso(form.starts_at);
    const endsAt = londonInputToIso(form.ends_at);
    if (!form.name_i18n["zh-CN"].trim() && !form.name_i18n["en-GB"].trim()) {
      onNotify?.(t(locale, "请至少填写一个活动名称。", "Enter at least one campaign name."));
      return;
    }
    if (!(discountRate > 0 && discountRate < 10)) {
      onNotify?.(t(locale, "折扣率必须大于 0 且小于 10，例如 8 表示八折。", "Discount rate must be greater than 0 and less than 10; 8 means 20% off."));
      return;
    }
    if (!startsAt || !endsAt || new Date(endsAt) <= new Date(startsAt)) {
      onNotify?.(t(locale, "请检查时间：英国夏令时跳过的时刻不可用，且结束时间必须晚于开始时间。", "Check the times: a skipped London daylight-saving time is invalid, and the end must be after the start."));
      return;
    }
    if (!form.item_ids.length) {
      onNotify?.(t(locale, "请至少选择一个菜品。", "Select at least one menu item."));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name_i18n: {
          "zh-CN": form.name_i18n["zh-CN"].trim(),
          "en-GB": form.name_i18n["en-GB"].trim() || form.name_i18n["zh-CN"].trim()
        },
        discount_rate: discountRate,
        starts_at: startsAt,
        ends_at: endsAt,
        enabled: form.enabled,
        item_ids: form.item_ids
      };
      await api(editingId ? `/menu/discount-campaigns/${encodeURIComponent(editingId)}` : "/menu/discount-campaigns", {
        method: editingId ? "PATCH" : "POST",
        body: JSON.stringify(payload)
      });
      await load();
      const wasEditing = Boolean(editingId);
      cancelEdit();
      onNotify?.(wasEditing ? t(locale, "菜品折扣活动已更新。", "Menu discount campaign updated.") : t(locale, "菜品折扣活动已创建。", "Menu discount campaign created."));
    } catch (error) {
      onNotify?.(error.message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleCampaign(campaign) {
    try {
      await api(`/menu/discount-campaigns/${encodeURIComponent(campaign.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !campaign.enabled })
      });
      await load();
      onNotify?.(campaign.enabled ? t(locale, "活动已暂停。", "Campaign paused.") : t(locale, "活动已恢复。", "Campaign resumed."));
    } catch (error) {
      onNotify?.(error.message);
    }
  }

  return <div className="menu-discount-view">
    {formOpen && <section className="panel menu-discount-form-panel">
      <div className="panel-title split">
        <div className="inline-title"><Tag size={18} /><h2>{editingId ? t(locale, "编辑菜品折扣", "Edit menu discount") : t(locale, "新建菜品折扣", "New menu discount")}</h2></div>
        <button type="button" className="menu-discount-cancel" onClick={cancelEdit}><X size={15} />{t(locale, "取消", "Cancel")}</button>
      </div>
      <form onSubmit={save} className="menu-discount-form">
        <div className="settings-fields menu-discount-fields">
          <label>{t(locale, "活动名称（中文）", "Campaign name (Chinese)")}<input value={form.name_i18n["zh-CN"]} onChange={(event) => setForm((current) => ({ ...current, name_i18n: { ...current.name_i18n, "zh-CN": event.target.value } }))} /></label>
          <label>{t(locale, "活动名称（英文）", "Campaign name (English)")}<input value={form.name_i18n["en-GB"]} onChange={(event) => setForm((current) => ({ ...current, name_i18n: { ...current.name_i18n, "en-GB": event.target.value } }))} /></label>
          <label>{t(locale, "折扣率", "Discount rate")}<input type="number" min="0.01" max="9.99" step="0.01" value={form.discount_rate} onChange={(event) => setForm((current) => ({ ...current, discount_rate: event.target.value }))} required /><small>{t(locale, "8 表示八折，菜品原价的 80%", "8 means 80% of the original item price")}</small></label>
          <label>{t(locale, "状态", "Status")}<button type="button" className={`menu-discount-enabled${form.enabled ? " is-enabled" : ""}`} aria-pressed={form.enabled} onClick={() => setForm((current) => ({ ...current, enabled: !current.enabled }))}><Power size={15} />{form.enabled ? t(locale, "启用中", "Enabled") : t(locale, "暂停", "Paused")}</button><small>{t(locale, "暂停后只影响之后新加入的菜品", "Only items added after a pause are affected")}</small></label>
        </div>
        <div className="menu-discount-schedule">
          <div><strong>{t(locale, "活动有效期", "Campaign validity")}</strong><span>{t(locale, "按英国时间输入和显示", "Entered and displayed in Europe/London")}</span></div>
          <div className="settings-fields menu-discount-fields"><label>{t(locale, "开始", "Starts")}<input type="datetime-local" value={form.starts_at} onChange={(event) => setForm((current) => ({ ...current, starts_at: event.target.value }))} required /></label><label>{t(locale, "结束", "Ends")}<input type="datetime-local" min={form.starts_at} value={form.ends_at} onChange={(event) => setForm((current) => ({ ...current, ends_at: event.target.value }))} required /></label></div>
        </div>
        <section className="menu-discount-items">
          <div className="panel-title"><div><h3>{t(locale, "适用菜品", "Eligible menu items")}</h3><span>{t(locale, `已选择 ${form.item_ids.length} 个`, `${form.item_ids.length} selected`)}</span></div><label className="menu-discount-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t(locale, "搜索菜品", "Search menu items")} /></label></div>
          <div className="menu-discount-item-list">
            {filteredItems.map((item) => <label key={item.id} className={`menu-discount-item${form.item_ids.includes(item.id) ? " selected" : ""}`}>
              <input type="checkbox" checked={form.item_ids.includes(item.id)} onChange={() => toggleItem(item.id)} />
              <span><strong>{labelOf(item.name_i18n, locale)}</strong><small>{itemPricePreview(item, currency, locale, form.discount_rate)}</small></span>
            </label>)}
            {!filteredItems.length && <p className="empty">{t(locale, "没有匹配的菜品。", "No matching menu items.")}</p>}
          </div>
        </section>
        {overlappingCampaigns.length > 0 && <p className="menu-discount-overlap">{t(locale,
          `与 ${overlappingCampaigns.length} 个活动的菜品和时段重叠；同时生效时自动采用折后价最低的活动。`,
          `Overlaps ${overlappingCampaigns.length} campaign(s) for selected items and times; the lowest final item price wins.`
        )}</p>}
        <div className="settings-actions"><button className="primary" type="submit" disabled={saving}>{saving ? t(locale, "保存中…", "Saving…") : t(locale, "保存活动", "Save campaign")}</button><button type="button" onClick={cancelEdit}>{t(locale, "取消", "Cancel")}</button></div>
      </form>
    </section>}

    <section className="panel">
      <div className="panel-title split"><div className="inline-title"><Tag size={18} /><h2>{t(locale, "菜品折扣活动", "Menu discount campaigns")}</h2></div><button type="button" className="menu-discount-new primary" onClick={startNew}><Plus size={15} />{t(locale, "新建活动", "New campaign")}</button></div>
      <p className="menu-discount-hint">{t(locale, "活动会在有效期内自动用于之后新加入订单的菜品；已有订单价格不会回溯变化。", "Campaigns apply automatically to menu items added to orders during their validity period; existing order prices are not changed.")}</p>
      <div className="menu-discount-campaign-list">
        {campaigns.map((campaign) => {
          const status = campaignStatus(campaign, locale);
          const itemNames = (campaign.item_ids || []).map((id) => menu.items?.find((item) => item.id === id)).filter(Boolean).map((item) => labelOf(item.name_i18n, locale));
          return <article className={`menu-discount-campaign ${status.key}`} key={campaign.id}>
            <div className="menu-discount-campaign-summary"><div><strong>{labelOf(campaign.name_i18n, locale)}</strong><em className={`menu-discount-status ${status.key}`}>{status.label}</em></div><span>{t(locale, "折扣率", "Rate")}: {campaign.discount_rate}</span><small>{toLondonInput(campaign.starts_at).replace("T", " ")} — {toLondonInput(campaign.ends_at).replace("T", " ")} ({LONDON_TIME_ZONE})</small><small>{itemNames.length ? itemNames.join(" · ") : t(locale, "未找到关联菜品", "No linked items found")}</small></div>
            <div className="settings-actions"><button type="button" onClick={() => editCampaign(campaign)}><Pencil size={14} />{t(locale, "编辑", "Edit")}</button><button type="button" onClick={() => copyCampaign(campaign)}><Copy size={14} />{t(locale, "复制", "Copy")}</button><button type="button" onClick={() => toggleCampaign(campaign)}><Power size={14} />{campaign.enabled ? t(locale, "暂停", "Pause") : t(locale, "恢复", "Resume")}</button></div>
          </article>;
        })}
        {!loading && !campaigns.length && <div className="empty">{t(locale, "还没有菜品折扣活动。", "No menu discount campaigns yet.")}</div>}
        {loading && <div className="empty">{t(locale, "正在加载活动…", "Loading campaigns…")}</div>}
      </div>
    </section>
  </div>;
}
