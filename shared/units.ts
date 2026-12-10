// Standard units used across SaavIQ. Every inventory item stores its price
// "per base unit" (e.g. $/lb, $/each, $/gal). Recipes may use any unit in the
// same dimension, or an item-specific custom unit (e.g. "case" = 24 each,
// "cup" of flour = 0.28 lb).

export type Dimension = "mass" | "volume" | "count";

// Factor = how many of the dimension's canonical unit (g, ml, each) are in one of this unit.
export const UNITS: Record<string, { dim: Dimension; factor: number; label: string }> = {
  g: { dim: "mass", factor: 1, label: "gram" },
  kg: { dim: "mass", factor: 1000, label: "kilogram" },
  oz: { dim: "mass", factor: 28.349523125, label: "ounce (weight)" },
  lb: { dim: "mass", factor: 453.59237, label: "pound" },

  ml: { dim: "volume", factor: 1, label: "milliliter" },
  l: { dim: "volume", factor: 1000, label: "liter" },
  tsp: { dim: "volume", factor: 4.92892159375, label: "teaspoon" },
  tbsp: { dim: "volume", factor: 14.78676478125, label: "tablespoon" },
  fl_oz: { dim: "volume", factor: 29.5735295625, label: "fluid ounce" },
  cup: { dim: "volume", factor: 236.5882365, label: "cup" },
  pt: { dim: "volume", factor: 473.176473, label: "pint" },
  qt: { dim: "volume", factor: 946.352946, label: "quart" },
  gal: { dim: "volume", factor: 3785.411784, label: "gallon" },

  each: { dim: "count", factor: 1, label: "each" },
  dozen: { dim: "count", factor: 12, label: "dozen" },
};

export const UNIT_CODES = Object.keys(UNITS);

export interface CustomUnit {
  name: string;
  qty_in_base: number; // how many of the item's base unit are in one of this unit
}

/**
 * Convert a quantity from one unit to an item's base unit.
 * Returns null when no conversion exists (different dimensions, no custom unit).
 */
export function toBase(
  qty: number,
  unit: string,
  baseUnit: string,
  customUnits: CustomUnit[] = [],
): number | null {
  if (unit === baseUnit) return qty;
  const custom = customUnits.find((c) => c.name.toLowerCase() === unit.toLowerCase());
  if (custom) return qty * custom.qty_in_base;
  const from = UNITS[unit];
  const to = UNITS[baseUnit];
  if (from && to && from.dim === to.dim) return (qty * from.factor) / to.factor;
  // Custom unit expressed in another standard unit of the same dimension (e.g. base lb, custom "cup" stored in lb)
  return null;
}

/** Convert a quantity in the base unit to some other unit (inverse of toBase). */
export function fromBase(
  qtyBase: number,
  unit: string,
  baseUnit: string,
  customUnits: CustomUnit[] = [],
): number | null {
  const one = toBase(1, unit, baseUnit, customUnits);
  if (one === null || one === 0) return null;
  return qtyBase / one;
}

/** Units a recipe/order line may use for an item with this base unit. */
export function compatibleUnits(baseUnit: string, customUnits: CustomUnit[] = []): string[] {
  const dim = UNITS[baseUnit]?.dim;
  const std = dim ? UNIT_CODES.filter((u) => UNITS[u].dim === dim) : [baseUnit];
  return [...std, ...customUnits.map((c) => c.name)];
}

export const ITEM_KINDS = ["ingredient", "packaging", "supply"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
