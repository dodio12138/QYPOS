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
  const taxBreakdown = calculateTaxBreakdown(items, discountedSubtotal, taxRate, pricesIncludeTax);
  const netSales = roundMoney(taxBreakdown.reduce((sum, bucket) => sum + bucket.net, 0));
  const tax = roundMoney(taxBreakdown.reduce((sum, bucket) => sum + bucket.tax, 0));
  const serviceChargeBase = pricesIncludeTax ? discountedSubtotal : roundMoney(discountedSubtotal + tax);
  const serviceCharge = serviceChargeExempt ? 0 : roundMoney(serviceChargeBase * serviceRate);
  const total = pricesIncludeTax ? roundMoney(discountedSubtotal + serviceCharge) : roundMoney(discountedSubtotal + tax + serviceCharge);

  return {
    subtotal,
    promotionDiscount,
    discount,
    netSales,
    tax,
    taxBreakdown,
    serviceCharge,
    total
  };
}

function itemVatRate(item, standardRate) {
  const value = item.vat_rate ?? item.vatRate;
  if (value === null || value === undefined || value === "") return standardRate;
  const rate = Number(value);
  return Number.isFinite(rate) && rate >= 0 ? rate : standardRate;
}

function itemNetOfPromotion(item) {
  const unitPrice = Number(item.unit_price ?? item.unitPrice ?? 0);
  const quantity = Number(item.quantity ?? 1);
  const modifiers = item.modifiers ?? [];
  const modifierTotal = modifiers.reduce((sum, mod) => sum + Number(mod.price_delta ?? mod.priceDelta ?? 0), 0);
  const gross = (unitPrice + modifierTotal) * quantity;
  const stored = Number(item.promotion_discount);
  let promotion = 0;
  if (item.promotion_discount != null && Number.isFinite(stored)) promotion = Math.max(0, stored);
  else {
    const rate = Number(item.promotion_discount_rate);
    if (Number.isFinite(rate) && rate > 0 && rate < 10) promotion = roundMoney(unitPrice * quantity * (1 - rate / 10));
  }
  return Math.max(0, gross - promotion);
}

// Splits the order's discounted subtotal into one bucket per VAT rate. Order-level
// discounts are shared pro rata by each line's value after its own promotion, and
// VAT is rounded once per bucket. With a single rate (every historical order) the
// bucket equals the whole discounted subtotal, so results match the old formula.
export function calculateTaxBreakdown(items, discountedSubtotal, standardRate, pricesIncludeTax) {
  const weights = new Map();
  for (const item of items) {
    const rate = itemVatRate(item, standardRate);
    weights.set(rate, (weights.get(rate) ?? 0) + itemNetOfPromotion(item));
  }
  if (!weights.size) weights.set(standardRate, 0);
  const rates = [...weights.keys()].sort((left, right) => right - left);
  const totalWeight = rates.reduce((sum, rate) => sum + weights.get(rate), 0);
  let allocated = 0;
  return rates.map((rate, index) => {
    const gross = index === rates.length - 1
      ? roundMoney(discountedSubtotal - allocated)
      : roundMoney(totalWeight > 0 ? discountedSubtotal * weights.get(rate) / totalWeight : 0);
    allocated = roundMoney(allocated + gross);
    const net = pricesIncludeTax ? roundMoney(gross / (1 + rate)) : gross;
    const tax = pricesIncludeTax ? roundMoney(gross - net) : roundMoney(gross * rate);
    return { rate, gross, net, tax };
  });
}

export const VAT_CLASSES = Object.freeze(["standard", "cold_food", "zero"]);

// UK catering VAT: eat-in is always standard rate; cold takeaway food is
// zero-rated; hot food, drinks and confectionery stay standard. Returns null for
// "use the store's standard rate" so standard lines keep following settings.
export function resolveVatRate({ itemClass, categoryClass, serviceType }) {
  const vatClass = itemClass || categoryClass || "standard";
  if (vatClass === "zero") return { vatClass, vatRate: 0 };
  if (vatClass === "cold_food" && serviceType !== "dine_in") return { vatClass, vatRate: 0 };
  return { vatClass, vatRate: null };
}

export function formatMoney(amount, currency = "CNY", locale = "zh-CN") {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(Number(amount || 0));
}
