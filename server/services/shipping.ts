import { toBase, type CustomUnit } from "../../shared/units.js";

type ShipItem = { base_unit: string; custom_units?: CustomUnit[] | null; ship_cost?: number | string | null; ship_unit?: string | null };

/** The item's usual shipping, per base unit (e.g. $90 per case of 1000 cups = $0.09 per cup). */
export function shipPerBase(item: ShipItem): number | null {
  if (item.ship_cost === null || item.ship_cost === undefined || item.ship_cost === "" || !item.ship_unit) return null;
  const per = toBase(1, item.ship_unit, item.base_unit, item.custom_units ?? []);
  return per ? Number(item.ship_cost) / per : null;
}

/**
 * Work out the numbers for one price record.
 * `shipping` is what was actually paid for this purchase; leave it null to use the item's usual shipping instead.
 */
export function landedPrice(item: ShipItem, productTotal: number, qtyBase: number, shipping: number | null | undefined) {
  let ship = shipping ?? null;
  let estimated = false;
  if (ship === null) {
    const spb = shipPerBase(item);
    if (spb !== null) { ship = Math.round(spb * qtyBase * 100) / 100; estimated = true; }
  }
  return {
    product_per_base: productTotal / qtyBase,
    shipping: ship,
    shipping_estimated: estimated,
    price_per_base: (productTotal + (ship ?? 0)) / qtyBase,
    qty_base: qtyBase,
  };
}

/** Split a shipping charge across lines in proportion to their cost (to the cent; remainder on the biggest line). */
export function allocate(total: number, weights: number[]): number[] {
  const cents = Math.round(total * 100);
  const sum = weights.reduce((s, w) => s + Math.max(0, w), 0);
  const w = sum > 0 ? weights.map((x) => Math.max(0, x)) : weights.map(() => 1);
  const wSum = sum > 0 ? sum : w.length;
  if (!w.length) return [];
  const out = w.map((x) => Math.floor((cents * x) / wSum));
  const big = w.indexOf(Math.max(...w));
  out[big] += cents - out.reduce((s, x) => s + x, 0);
  return out.map((c) => c / 100);
}
