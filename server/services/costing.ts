import { q } from "../db.js";
import { toBase, toRecipeYield, UNITS, type CustomUnit } from "../../shared/units.js";

export interface CostItem {
  id: number; name: string; kind: "ingredient" | "packaging" | "supply"; base_unit: string;
  custom_units: CustomUnit[]; supplier_id: number | null; supplier_name: string | null;
  price_per_base: number | null; price_source: string | null; price_source_id: number | null;
  price_date: string | null; price_supplier_name: string | null; product_per_base: number | null;
  usable_pct: number | null;
}
export interface RecipeRow {
  id: number; name: string; kind: "menu" | "prep"; menu_section: string | null; menu_price: number | null;
  yield_qty: number; yield_unit: string;
  piece_name?: string | null; piece_qty?: number | null; piece_unit?: string | null;
}
export interface LineRow {
  id?: number; recipe_id?: number; item_id: number | null; sub_recipe_id: number | null;
  qty: number; unit: string; note?: string | null; sort_order?: number;
}
interface ServingRow {
  id: number; menu_section: string; name: string; portion_qty: number | null; portion_unit: string | null;
  price: number | null; sort_order: number;
}

export interface Leaf { item_id: number; qty_base: number; cost: number }
interface Totals { total: number; food: number; packaging: number; supply: number; issues: string[]; leaves: Map<number, Leaf> }

export interface CostedLine extends LineRow {
  name: string; kind: string; cost: number | null; food: number; packaging: number; supply: number; issue: string | null;
  base_unit?: string; qty_base?: number | null; price_per_base?: number | null; supplier_name?: string | null;
  price_source?: string | null; price_source_id?: number | null; price_date?: string | null;
  fraction_of_batch?: number | null;
  usable_pct?: number | null; bought_qty_base?: number | null;
}

const emptyTotals = (): Totals => ({ total: 0, food: 0, packaging: 0, supply: 0, issues: [], leaves: new Map() });

function addLeaves(into: Map<number, Leaf>, from: Map<number, Leaf>, scale = 1) {
  for (const lf of from.values()) {
    const prev = into.get(lf.item_id);
    into.set(lf.item_id, {
      item_id: lf.item_id,
      qty_base: (prev?.qty_base ?? 0) + lf.qty_base * scale,
      cost: (prev?.cost ?? 0) + lf.cost * scale,
    });
  }
}

/** Convert qty/unit into a fraction of a recipe's batch (null when the units don't line up). */
function fractionOf(r: RecipeRow, qty: number, unit: string): number | null {
  if (unit === "batch") return qty;
  const inYield = toRecipeYield(qty, unit, r.yield_unit, r);
  if (inYield === null || !Number(r.yield_qty)) return null;
  return inYield / Number(r.yield_qty);
}

export interface CostOverride { recipeId: number; recipe: Partial<RecipeRow>; lines: LineRow[] }

/** Loads everything needed to cost any recipe in a single pass. An override lets the editor preview unsaved changes. */
export async function loadCostContext(override?: CostOverride) {
  const [items, recipesRaw, linesRaw, servings, servingLines] = await Promise.all([
    q<CostItem>(`
      SELECT i.id, i.name, i.kind, i.base_unit, i.custom_units, i.supplier_id, s.name AS supplier_name,
             p.price_per_base, p.source AS price_source, p.source_id AS price_source_id,
             p.observed_at AS price_date, ps.name AS price_supplier_name, p.product_per_base, i.usable_pct
      FROM items i
      LEFT JOIN suppliers s ON s.id = i.supplier_id
      LEFT JOIN item_current_price p ON p.item_id = i.id
      LEFT JOIN suppliers ps ON ps.id = p.supplier_id`),
    q<RecipeRow>(`SELECT id, name, kind, menu_section, menu_price, yield_qty, yield_unit, piece_name, piece_qty, piece_unit FROM recipes`),
    q<LineRow>(`SELECT * FROM recipe_lines ORDER BY recipe_id, sort_order, id`),
    q<ServingRow>(`SELECT * FROM menu_servings ORDER BY menu_section, sort_order, id`),
    q<LineRow & { serving_id: number }>(`SELECT * FROM menu_serving_lines ORDER BY serving_id, sort_order, id`),
  ]);
  const recipes = recipesRaw.map((r) => (override && r.id === override.recipeId ? { ...r, ...override.recipe, id: r.id } : r));
  const lines = override
    ? [...linesRaw.filter((l) => l.recipe_id !== override.recipeId), ...override.lines.map((l, i) => ({ ...l, recipe_id: override.recipeId, sort_order: i }))]
    : linesRaw;

  const itemMap = new Map(items.map((i) => [i.id, i]));
  const recipeMap = new Map(recipes.map((r) => [r.id, r]));
  const linesBy = new Map<number, LineRow[]>();
  for (const l of lines) {
    if (!linesBy.has(l.recipe_id!)) linesBy.set(l.recipe_id!, []);
    linesBy.get(l.recipe_id!)!.push(l);
  }
  const servingsBySection = new Map<string, ServingRow[]>();
  for (const s of servings) {
    if (!servingsBySection.has(s.menu_section)) servingsBySection.set(s.menu_section, []);
    servingsBySection.get(s.menu_section)!.push(s);
  }
  const servingLinesBy = new Map<number, LineRow[]>();
  for (const l of servingLines) {
    if (!servingLinesBy.has(l.serving_id)) servingLinesBy.set(l.serving_id, []);
    servingLinesBy.get(l.serving_id)!.push(l);
  }
  const memo = new Map<number, Totals>();

  function costLine(l: LineRow, stack: number[]): CostedLine & { leaves: Map<number, Leaf> } {
    const leaves = new Map<number, Leaf>();
    const qty = Number(l.qty) || 0;
    if (l.item_id) {
      const it = itemMap.get(l.item_id);
      if (!it) return { ...l, leaves, name: "?", kind: "ingredient", cost: null, food: 0, packaging: 0, supply: 0, issue: "Item no longer exists" };
      const qtyBase = toBase(qty, l.unit, it.base_unit, it.custom_units);
      let issue: string | null = null;
      let cost: number | null = null;
      if (!qty) issue = "Enter a quantity";
      else if (qtyBase === null) issue = `Can't convert ${l.unit} to ${it.base_unit} — add a custom unit on the item`;
      else if (it.price_per_base === null) issue = "No price yet";
      // Recipe amounts are the usable (trimmed/peeled) amount; you have to buy more than that.
      const usable = it.usable_pct ? Number(it.usable_pct) / 100 : 1;
      const bought = qtyBase === null ? null : qtyBase / usable;
      if (!issue && bought !== null) cost = bought * Number(it.price_per_base);
      if (bought !== null && qty) leaves.set(it.id, { item_id: it.id, qty_base: bought, cost: cost ?? 0 });
      const c = cost ?? 0;
      return {
        ...l, leaves, name: it.name, kind: it.kind, cost, issue,
        food: it.kind === "ingredient" ? c : 0, packaging: it.kind === "packaging" ? c : 0, supply: it.kind === "supply" ? c : 0,
        base_unit: it.base_unit, qty_base: qtyBase, price_per_base: it.price_per_base,
        supplier_name: it.price_supplier_name ?? it.supplier_name, price_source: it.price_source,
        price_source_id: it.price_source_id, price_date: it.price_date,
        usable_pct: it.usable_pct === null ? null : Number(it.usable_pct), bought_qty_base: bought,
      };
    }
    const sub = recipeMap.get(l.sub_recipe_id!);
    if (!sub) return { ...l, leaves, name: "?", kind: "recipe", cost: null, food: 0, packaging: 0, supply: 0, issue: "Recipe no longer exists" };
    if (stack.includes(sub.id)) {
      return { ...l, leaves, name: sub.name, kind: "recipe", cost: null, food: 0, packaging: 0, supply: 0, issue: "Circular recipe reference" };
    }
    if (!qty) return { ...l, leaves, name: sub.name, kind: "recipe", cost: null, food: 0, packaging: 0, supply: 0, issue: "Enter a quantity" };
    const frac = fractionOf(sub, qty, l.unit);
    if (frac === null) {
      return { ...l, leaves, name: sub.name, kind: "recipe", cost: null, food: 0, packaging: 0, supply: 0,
        issue: `Can't convert ${l.unit} to the recipe's yield unit (${sub.yield_unit})`, fraction_of_batch: null };
    }
    const sc = recipeCost(sub.id, stack);
    addLeaves(leaves, sc.leaves, frac);
    return {
      ...l, leaves, name: sub.name, kind: "recipe", cost: sc.total * frac,
      food: sc.food * frac, packaging: sc.packaging * frac, supply: sc.supply * frac,
      issue: sc.issues.length ? `${sub.name} has ${sc.issues.length} uncosted line(s)` : null, fraction_of_batch: frac,
    };
  }

  function costLines(ls: LineRow[], stack: number[]): Totals & { lines: CostedLine[] } {
    const out = { ...emptyTotals(), lines: [] as CostedLine[] };
    for (const l of ls) {
      const { leaves, ...c } = costLine(l, stack);
      out.total += c.cost ?? 0; out.food += c.food; out.packaging += c.packaging; out.supply += c.supply;
      if (c.issue) out.issues.push(`${c.name}: ${c.issue}`);
      addLeaves(out.leaves, leaves);
      out.lines.push(c);
    }
    return out;
  }

  function recipeCost(id: number, stack: number[] = []): Totals {
    if (memo.has(id)) return memo.get(id)!;
    const { lines: _l, ...t } = costLines(linesBy.get(id) ?? [], [...stack, id]);
    if (!stack.length) memo.set(id, t);
    return t;
  }

  function sourcesFrom(leaves: Map<number, Leaf>, scale: number) {
    return [...leaves.values()].map((lf) => {
      const it = itemMap.get(lf.item_id)!;
      return {
        item_id: it.id, name: it.name, kind: it.kind, base_unit: it.base_unit,
        qty_base: lf.qty_base * scale, cost: lf.cost * scale,
        // part of the cost that is shipping (price_per_base already includes it)
        shipping: it.price_per_base !== null && it.product_per_base !== null
          ? lf.qty_base * scale * Math.max(0, Number(it.price_per_base) - Number(it.product_per_base)) : 0,
        price_per_base: it.price_per_base, usable_pct: it.usable_pct === null ? null : Number(it.usable_pct),
        supplier_name: it.price_supplier_name ?? it.supplier_name,
        price_source: it.price_source, price_source_id: it.price_source_id, price_date: it.price_date,
      };
    }).sort((a, b) => b.cost - a.cost);
  }

  /** Cost of one serving (size) of a menu recipe: a portion of the recipe plus the serving's extras. */
  function servingCost(r: RecipeRow, s: ServingRow, withDetail = false) {
    const rc = recipeCost(r.id);
    const issues: string[] = [];
    let frac: number | null;
    if (s.portion_qty === null) {
      const dim = UNITS[r.yield_unit]?.dim;
      if (dim && dim !== "count") {
        frac = null;
        issues.push(`Set how much goes in a ${s.name.toLowerCase()}`);
      } else frac = 1 / (Number(r.yield_qty) || 1);
    } else {
      frac = fractionOf(r, Number(s.portion_qty), s.portion_unit ?? "");
      if (frac === null) issues.push(`${s.name} is measured in ${s.portion_unit}, but this recipe yields ${r.yield_unit}`);
    }
    const extras = costLines(servingLinesBy.get(s.id) ?? [], [r.id]);
    issues.push(...extras.issues);
    const f = frac ?? 0;
    const total = rc.total * f + extras.total;
    const price = s.price ?? (r.menu_price === null ? null : Number(r.menu_price));
    const out: any = {
      serving_id: s.id, name: s.name, portion_qty: s.portion_qty, portion_unit: s.portion_unit,
      recipe_cost: rc.total * f, extras_cost: extras.total,
      total, food: rc.food * f + extras.food, packaging: rc.packaging * f + extras.packaging,
      price, cost_pct: price ? total / price : null, margin: price !== null ? price - total : null,
      issues: [...issues, ...(frac ? rc.issues : [])], uncostable: frac === null,
    };
    if (withDetail) {
      const leaves = new Map<number, Leaf>();
      addLeaves(leaves, rc.leaves, f);
      addLeaves(leaves, extras.leaves);
      out.sources = sourcesFrom(leaves, 1);
      out.extras = extras.lines;
    }
    return out;
  }

  function servingsFor(r: RecipeRow) {
    return r.kind === "menu" && r.menu_section ? servingsBySection.get(r.menu_section) ?? [] : [];
  }

  function summary(r: RecipeRow) {
    const c = recipeCost(r.id);
    const portions = Number(r.yield_qty) || 1;
    const servs = servingsFor(r).map((s) => servingCost(r, s));
    // Headline numbers: first serving that has a price, else the first serving, else one recipe portion.
    const head = servs.find((s) => s.price !== null && !s.uncostable) ?? servs.find((s) => !s.uncostable) ?? null;
    const price = r.menu_price === null ? null : Number(r.menu_price);
    const perPortion = c.total / portions;
    const cost = head ? head.total : perPortion;
    const hp = head ? head.price : price;
    return {
      batch_cost: c.total, total_cost: c.total, food_cost: c.food, packaging_cost: c.packaging, supply_cost: c.supply,
      recipe_cost_per_portion: perPortion,
      cost_per_portion: cost,
      food_cost_per_portion: head ? head.food : c.food / portions,
      packaging_cost_per_portion: head ? head.packaging : c.packaging / portions,
      headline_serving: head?.name ?? null,
      headline_price: hp,
      cost_pct: hp ? cost / hp : null,
      margin: hp !== null && hp !== undefined ? hp - cost : null,
      issue_count: c.issues.length,
      line_count: (linesBy.get(r.id) ?? []).length,
      servings: servs.map(({ serving_id, name, total, price: p, cost_pct, margin, uncostable, issues }) =>
        ({ serving_id, name, total, price: p, cost_pct, margin, uncostable, issue_count: issues.length })),
    };
  }

  function detail(id: number) {
    const r = recipeMap.get(id);
    if (!r) return null;
    const costed = costLines(linesBy.get(id) ?? [], [id]);
    const portions = Number(r.yield_qty) || 1;
    return {
      ...summary(r),
      lines: costed.lines,
      issues: costed.issues,
      sources: sourcesFrom(costed.leaves, 1 / portions),
      servings_detail: servingsFor(r).map((s) => servingCost(r, s, true)),
    };
  }

  /** Cost one serving's extras on their own (for the section editor). */
  function servingExtras(servingId: number) {
    return costLines(servingLinesBy.get(servingId) ?? [], []);
  }

  return { items, recipes, itemMap, recipeMap, recipeCost, summary, detail, servingExtras };
}
