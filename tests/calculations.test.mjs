import test from "node:test";
import assert from "node:assert/strict";
import { calculateTotals, resolveVatRate } from "../packages/shared/src/index.js";

function withoutBreakdown({ taxBreakdown, ...totals }) {
  assert.equal(taxBreakdown.length, 1, "single-rate orders keep exactly one VAT bucket");
  return totals;
}

test("calculates tax on top of untaxed menu prices", () => {
  const totals = calculateTotals(
    [{ unit_price: 100, quantity: 2, modifiers: [{ price_delta: 10 }] }],
    { tax_rate: 0.2, prices_include_tax: false, service_charge_rate: 0.1 }
  );

  assert.deepEqual(withoutBreakdown(totals), {
    subtotal: 220,
    promotionDiscount: 0,
    discount: 0,
    netSales: 220,
    tax: 44,
    serviceCharge: 26.4,
    total: 290.4
  });
});

test("splits tax out of tax-inclusive menu prices", () => {
  const totals = calculateTotals(
    [{ unit_price: 120, quantity: 1, modifiers: [] }],
    { tax_rate: 0.2, prices_include_tax: true, service_charge_rate: 0.1 }
  );

  assert.deepEqual(withoutBreakdown(totals), {
    subtotal: 120,
    promotionDiscount: 0,
    discount: 0,
    netSales: 100,
    tax: 20,
    serviceCharge: 12,
    total: 132
  });
});

test("applies discount before tax and service charge", () => {
  const totals = calculateTotals(
    [{ unit_price: 50, quantity: 2, modifiers: [] }],
    { tax_rate: 0.2, prices_include_tax: false, service_charge_rate: 0.1 },
    { discount: 10 }
  );

  assert.deepEqual(withoutBreakdown(totals), {
    subtotal: 100,
    promotionDiscount: 0,
    discount: 10,
    netSales: 90,
    tax: 18,
    serviceCharge: 10.8,
    total: 118.8
  });
});

test("caps discount at the order subtotal", () => {
  const totals = calculateTotals(
    [{ unit_price: 10, quantity: 1, modifiers: [] }],
    { tax_rate: 0.2, prices_include_tax: false, service_charge_rate: 0.15 },
    { discount: 99 }
  );
  assert.equal(totals.discount, 10);
  assert.equal(totals.total, 0);
});

test("allows service charge exemption", () => {
  const totals = calculateTotals(
    [{ unit_price: 80, quantity: 1, modifiers: [] }],
    { tax_rate: 0.1, prices_include_tax: false, service_charge_rate: 0.1 },
    { service_charge_exempt: true }
  );

  assert.equal(totals.serviceCharge, 0);
  assert.equal(totals.total, 88);
});

test("charges repeated add-ons once per selected portion", () => {
  const totals = calculateTotals(
    [{ unit_price: 10, quantity: 1, modifiers: [{ price_delta: 1.5 }, { price_delta: 1.5 }, { price_delta: 2 }] }],
    { tax_rate: 0, prices_include_tax: true, service_charge_rate: 0 }
  );

  assert.equal(totals.subtotal, 15);
  assert.equal(totals.total, 15);
});

test("applies a menu promotion to the base item before an order discount", () => {
  const totals = calculateTotals(
    [{ unit_price: 10, quantity: 2, promotion_discount_rate: 8, promotion_discount: 4, modifiers: [{ price_delta: 2 }] }],
    { tax_rate: 0.2, prices_include_tax: false, service_charge_rate: 0 },
    { discount_rate: 9, discount_fixed: 1 }
  );
  assert.deepEqual(withoutBreakdown(totals), {
    subtotal: 24,
    promotionDiscount: 4,
    discount: 7,
    netSales: 17,
    tax: 3.4,
    serviceCharge: 0,
    total: 20.4
  });
});

test("caps combined promotion and manual discounts at the original subtotal", () => {
  const totals = calculateTotals(
    [{ unit_price: 10, quantity: 1, promotion_discount_rate: 5, modifiers: [] }],
    { tax_rate: 0, prices_include_tax: true, service_charge_rate: 0 },
    { discount_fixed: 20 }
  );
  assert.equal(totals.promotionDiscount, 5);
  assert.equal(totals.discount, 10);
  assert.equal(totals.total, 0);
});

test("zero-rated cold takeaway lines split VAT by rate with VAT-inclusive prices", () => {
  const totals = calculateTotals([
    { unit_price: 12, quantity: 1, modifiers: [] },                  // hot noodles, standard
    { unit_price: 6, quantity: 1, modifiers: [], vat_rate: 0 }        // cold dish, takeaway
  ], { tax_rate: 0.2, prices_include_tax: true, service_charge_rate: 0 });

  assert.equal(totals.total, 18);
  assert.equal(totals.tax, 2);
  assert.equal(totals.netSales, 16);
  assert.deepEqual(totals.taxBreakdown, [
    { rate: 0.2, gross: 12, net: 10, tax: 2 },
    { rate: 0, gross: 6, net: 6, tax: 0 }
  ]);
});

test("order-level discounts are shared pro rata across VAT rates", () => {
  const totals = calculateTotals([
    { unit_price: 12, quantity: 1, modifiers: [] },
    { unit_price: 6, quantity: 1, modifiers: [], vat_rate: 0 }
  ], { tax_rate: 0.2, prices_include_tax: true }, { discount_fixed: 3, service_charge_exempt: true });

  assert.equal(totals.total, 15);
  assert.deepEqual(totals.taxBreakdown, [
    { rate: 0.2, gross: 10, net: 8.33, tax: 1.67 },
    { rate: 0, gross: 5, net: 5, tax: 0 }
  ]);
  assert.equal(totals.taxBreakdown.reduce((sum, bucket) => sum + bucket.gross, 0), 15);
});

test("a line's own promotion only reduces its own VAT bucket weight", () => {
  const totals = calculateTotals([
    { unit_price: 10, quantity: 1, modifiers: [], promotion_discount: 5 },
    { unit_price: 5, quantity: 1, modifiers: [], vat_rate: 0 }
  ], { tax_rate: 0.2, prices_include_tax: true });

  assert.deepEqual(totals.taxBreakdown.map((bucket) => bucket.gross), [5, 5]);
});

test("VAT-exclusive pricing adds VAT only on standard-rated lines", () => {
  const totals = calculateTotals([
    { unit_price: 10, quantity: 1, modifiers: [] },
    { unit_price: 10, quantity: 1, modifiers: [], vat_rate: 0 }
  ], { tax_rate: 0.2, prices_include_tax: false }, { service_charge_exempt: true });

  assert.equal(totals.tax, 2);
  assert.equal(totals.total, 22);
});

test("cold food is zero-rated only for takeaway; eat-in and hot food stay standard", () => {
  assert.deepEqual(resolveVatRate({ categoryClass: "cold_food", serviceType: "takeaway" }), { vatClass: "cold_food", vatRate: 0 });
  assert.deepEqual(resolveVatRate({ categoryClass: "cold_food", serviceType: "delivery" }), { vatClass: "cold_food", vatRate: 0 });
  assert.deepEqual(resolveVatRate({ categoryClass: "cold_food", serviceType: "dine_in" }), { vatClass: "cold_food", vatRate: null });
  assert.deepEqual(resolveVatRate({ categoryClass: "standard", serviceType: "takeaway" }), { vatClass: "standard", vatRate: null });
  // An item-level override beats its category in both directions.
  assert.deepEqual(resolveVatRate({ itemClass: "standard", categoryClass: "cold_food", serviceType: "takeaway" }), { vatClass: "standard", vatRate: null });
  assert.deepEqual(resolveVatRate({ itemClass: "cold_food", categoryClass: "standard", serviceType: "takeaway" }), { vatClass: "cold_food", vatRate: 0 });
  // Nothing configured: everything behaves as standard-rated hot food.
  assert.deepEqual(resolveVatRate({ serviceType: "takeaway" }), { vatClass: "standard", vatRate: null });
});
