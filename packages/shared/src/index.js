export const tableStatuses = [
  "available",
  "opened",
  "ordered",
  "preparing",
  "ready_to_serve",
  "partially_served",
  "pending_payment",
  "needs_cleaning"
];

export const orderStatuses = ["draft", "submitted", "preparing", "ready", "paid", "cancelled", "split"];

/**
 * Get today's date string (YYYY-MM-DD) in the given timezone.
 * Defaults to Asia/Shanghai. Falls back gracefully in older Node / non-Intl runtimes.
 */
export function localToday(timeZone) {
  const tz = timeZone || process.env.TZ || 'Europe/London';
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    return formatter.format(new Date());
  } catch {
    // fallback: use UTC-based toISOString
    return new Date().toISOString().slice(0, 10);
  }
}

export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function calculateTotals(items, settings, overrides = {}) {
  const taxRate = Number(settings.tax_rate ?? settings.taxRate ?? 0);
  const serviceRate = Number(
    overrides.service_charge_rate ?? settings.service_charge_rate ?? settings.serviceChargeRate ?? 0
  );
  const pricesIncludeTax = Boolean(settings.prices_include_tax ?? settings.pricesIncludeTax);
  const serviceChargeExempt = Boolean(overrides.service_charge_exempt);

  const subtotal = roundMoney(
    items.reduce((sum, item) => {
      const unitPrice = Number(item.unit_price ?? item.unitPrice ?? 0);
      const quantity = Number(item.quantity ?? 1);
      const modifiers = item.modifiers ?? [];
      const modifierTotal = modifiers.reduce((modSum, mod) => modSum + Number(mod.price_delta ?? mod.priceDelta ?? 0), 0);
      return sum + (unitPrice + modifierTotal) * quantity;
    }, 0)
  );

  const promotionDiscount = Math.min(subtotal, roundMoney(items.reduce((sum, item) => {
    const stored = Number(item.promotion_discount);
    if (item.promotion_discount != null && Number.isFinite(stored)) return sum + Math.max(0, stored);
    const rate = Number(item.promotion_discount_rate);
    if (!Number.isFinite(rate) || rate <= 0 || rate >= 10) return sum;
    return sum + roundMoney(Number(item.unit_price ?? item.unitPrice ?? 0) * Number(item.quantity ?? 1) * (1 - rate / 10));
  }, 0)));
  const afterPromotion = Math.max(0, roundMoney(subtotal - promotionDiscount));

  let rateDiscount = 0;
  if (overrides.discount_rate != null) {
    const rate = Number(overrides.discount_rate);
    rateDiscount = roundMoney(afterPromotion * (1 - rate / 10));
  }
  const fixedDiscount = roundMoney(Math.max(0, Number(overrides.discount_fixed ?? overrides.discount_amount ?? overrides.discount ?? 0)));
  const discount = Math.min(subtotal, Math.max(0, roundMoney(promotionDiscount + rateDiscount + fixedDiscount)));
  const discountedSubtotal = Math.max(0, roundMoney(subtotal - discount));
  const netSales = pricesIncludeTax ? roundMoney(discountedSubtotal / (1 + taxRate)) : discountedSubtotal;
  const tax = pricesIncludeTax ? roundMoney(discountedSubtotal - netSales) : roundMoney(discountedSubtotal * taxRate);
  const serviceChargeBase = pricesIncludeTax ? discountedSubtotal : roundMoney(discountedSubtotal + tax);
  const serviceCharge = serviceChargeExempt ? 0 : roundMoney(serviceChargeBase * serviceRate);
  const total = pricesIncludeTax ? roundMoney(discountedSubtotal + serviceCharge) : roundMoney(discountedSubtotal + tax + serviceCharge);

  return {
    subtotal,
    promotionDiscount,
    discount,
    netSales,
    tax,
    serviceCharge,
    total
  };
}

export function formatMoney(amount, currency = "CNY", locale = "zh-CN") {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(Number(amount || 0));
}
