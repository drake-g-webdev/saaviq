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

/** A prep recipe's piece size, e.g. "1 patty = 4 oz", so it can be used by the piece or by weight. */
export interface PieceSize { piece_name?: string | null; piece_qty?: number | string | null; piece_unit?: string | null }

/** Convert between two standard units of the same kind (null if they don't convert). */
export function convertUnits(qty: number, from: string, to: string): number | null {
  if (from === to) return qty;
  const a = UNITS[from], b = UNITS[to];
  return a && b && a.dim === b.dim ? (qty * a.factor) / b.factor : null;
}

/**
 * How much of a recipe's yield unit `qty unit` is. Uses the recipe's piece size when the units
 * don't line up directly: "1 patty" from a batch made by the pound, or "4 oz" of a recipe that makes patties.
 */
export function toRecipeYield(qty: number, unit: string, yieldUnit: string, piece?: PieceSize | null): number | null {
  const direct = convertUnits(qty, unit, yieldUnit);
  if (direct !== null) return direct;
  const pq = Number(piece?.piece_qty);
  const pu = piece?.piece_unit ?? "";
  if (!piece || !(pq > 0) || !pu) return null;
  const name = (piece.piece_name || "piece").toLowerCase();
  let pieces: number | null = null;
  if (unit.toLowerCase() === name || unit === "piece") pieces = qty;
  else {
    const inPieceUnit = convertUnits(qty, unit, pu);
    if (inPieceUnit !== null) pieces = inPieceUnit / pq;
  }
  if (pieces === null) return null;
  const viaSize = convertUnits(pieces * pq, pu, yieldUnit);
  if (viaSize !== null) return viaSize;
  // A recipe counted in "each" makes one piece per each
  return UNITS[yieldUnit]?.dim === "count" ? convertUnits(pieces, "each", yieldUnit) : null;
}

/** Units a recipe can be used in: its yield unit's kind, its piece name and the piece's unit kind. */
export function recipeUnits(yieldUnit: string, piece?: PieceSize | null): string[] {
  const kinds = new Set<string>();
  if (UNITS[yieldUnit]) kinds.add(UNITS[yieldUnit].dim);
  const hasPiece = !!piece && Number(piece.piece_qty) > 0 && !!piece.piece_unit;
  if (hasPiece && UNITS[piece!.piece_unit!]) kinds.add(UNITS[piece!.piece_unit!].dim);
  const std = UNIT_CODES.filter((u) => kinds.has(UNITS[u].dim));
  const out = std.length ? std : [yieldUnit];
  if (hasPiece) out.unshift(piece!.piece_name || "piece");
  return [...out, "batch"];
}
