import { Router } from "express";
import { z } from "zod";
import { q, one, tx } from "../db.js";
import { h, id, HttpError, optNum, optStr, optDate } from "../util.js";
import { toBase, UNITS, ITEM_KINDS } from "../../shared/units.js";
import { landedPrice, shipPerBase } from "../services/shipping.js";

const r = Router();

const ItemBody = z.object({
  name: z.string().trim().min(1),
  kind: z.enum(ITEM_KINDS).default("ingredient"),
  category: z.string().trim().default("Uncategorized"),
  base_unit: z.string().refine((u) => !!UNITS[u], "Unknown unit"),
  custom_units: z.array(z.object({ name: z.string().trim().min(1), qty_in_base: z.coerce.number().positive() })).default([]),
  supplier_id: optNum,
  supplier_sku: optStr,
  order_unit: optStr,
  par_level: optNum,
  on_hand: z.coerce.number().default(0),
  storage: optStr,
  notes: optStr,
  active: z.boolean().default(true),
  ship_cost: optNum,
  ship_unit: optStr,
  usable_pct: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.coerce.number().gt(0, "Usable % must be above 0").max(100, "Usable % can't be over 100").nullable()).default(null),
});

const LIST_SQL = `
  SELECT i.*, s.name AS supplier_name, p.price_per_base, p.observed_at AS price_date, p.source AS price_source,
         p.product_per_base, p.qty_base AS price_qty_base, p.shipping AS price_shipping, p.shipping_estimated,
         prev.price_per_base AS prev_price_per_base,
         (SELECT count(*)::int FROM recipe_lines rl WHERE rl.item_id = i.id) AS used_in
  FROM items i
  LEFT JOIN suppliers s ON s.id = i.supplier_id
  LEFT JOIN item_current_price p ON p.item_id = i.id
  LEFT JOIN LATERAL (
    SELECT price_per_base FROM item_prices ip WHERE ip.item_id = i.id AND ip.id <> p.price_id
    ORDER BY observed_at DESC, id DESC LIMIT 1
  ) prev ON true`;

r.get("/", h(async (req, res) => {
  const kind = req.query.kind as string | undefined;
  const rows = await q(`${LIST_SQL} ${kind ? "WHERE i.kind = $1" : ""} ORDER BY i.kind, i.category, i.name`, kind ? [kind] : []);
  res.json(rows);
}));

/** Quick on-hand update (e.g. counting a shelf while building an order list). Doesn't create a full inventory count. */
r.post("/on-hand", h(async (req, res) => {
  const b = z.object({ lines: z.array(z.object({ item_id: z.number().int(), qty_base: z.coerce.number().nonnegative() })).min(1) }).parse(req.body);
  await tx(async (c) => {
    for (const l of b.lines) await c.query("UPDATE items SET on_hand=$2 WHERE id=$1", [l.item_id, l.qty_base]);
  });
  res.json({ ok: true, updated: b.lines.length });
}));

r.get("/:id", h(async (req, res) => {
  const item = await one(`${LIST_SQL} WHERE i.id = $1`, [id(req)]);
  if (!item) throw new HttpError(404, "Not found");
  const prices = await q(`
    SELECT ip.*, s.name AS supplier_name FROM item_prices ip LEFT JOIN suppliers s ON s.id = ip.supplier_id
    WHERE ip.item_id = $1 ORDER BY observed_at DESC, id DESC LIMIT 100`, [item.id]);
  const usedIn = await q(`
    SELECT DISTINCT r.id, r.name, r.kind FROM recipe_lines rl JOIN recipes r ON r.id = rl.recipe_id
    WHERE rl.item_id = $1 ORDER BY r.name`, [item.id]);
  res.json({ ...item, prices, used_in_recipes: usedIn });
}));

function validateUnits(b: z.infer<typeof ItemBody>) {
  if (b.order_unit && toBase(1, b.order_unit, b.base_unit, b.custom_units) === null) {
    throw new HttpError(400, `Order unit "${b.order_unit}" can't be converted to ${b.base_unit}. Add it as a custom unit.`);
  }
  if (b.ship_cost !== null && !b.ship_unit) b.ship_unit = b.order_unit || b.base_unit;
  if (b.ship_cost === null) b.ship_unit = null;
  if (b.ship_unit && toBase(1, b.ship_unit, b.base_unit, b.custom_units) === null) {
    throw new HttpError(400, `Shipping unit "${b.ship_unit}" can't be converted to ${b.base_unit}. Add it as a custom unit.`);
  }
}

/**
 * When the usual shipping changes, re-cost every price that relied on it (or had no shipping info at all),
 * so recipe costs pick it up straight away. Prices with actual shipping from an order or receipt are left alone.
 */
async function applyUsualShipping(item: any) {
  const spb = shipPerBase(item);
  await q(`UPDATE item_prices SET
      shipping = CASE WHEN $2::float8 IS NULL OR qty_base IS NULL THEN NULL ELSE round(($2::float8 * qty_base)::numeric, 2) END,
      shipping_estimated = ($2::float8 IS NOT NULL),
      price_per_base = product_per_base + COALESCE($2::float8, 0)
    WHERE item_id=$1 AND product_per_base IS NOT NULL AND (shipping_estimated OR shipping IS NULL)`, [item.id, spb]);
}

r.post("/", h(async (req, res) => {
  const b = ItemBody.parse(req.body);
  validateUnits(b);
  const row = await one(`
    INSERT INTO items(name,kind,category,base_unit,custom_units,supplier_id,supplier_sku,order_unit,par_level,on_hand,storage,notes,active,ship_cost,ship_unit,usable_pct)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [b.name, b.kind, b.category, b.base_unit, JSON.stringify(b.custom_units), b.supplier_id, b.supplier_sku,
     b.order_unit, b.par_level, b.on_hand, b.storage, b.notes, b.active, b.ship_cost, b.ship_unit, b.usable_pct === 100 ? null : b.usable_pct]);
  res.status(201).json(row);
}));

r.put("/:id", h(async (req, res) => {
  const b = ItemBody.parse(req.body);
  validateUnits(b);
  const row = await one(`
    UPDATE items SET name=$2,kind=$3,category=$4,base_unit=$5,custom_units=$6,supplier_id=$7,supplier_sku=$8,
      order_unit=$9,par_level=$10,on_hand=$11,storage=$12,notes=$13,active=$14,ship_cost=$15,ship_unit=$16,usable_pct=$17
    WHERE id=$1 RETURNING *`,
    [id(req), b.name, b.kind, b.category, b.base_unit, JSON.stringify(b.custom_units), b.supplier_id, b.supplier_sku,
     b.order_unit, b.par_level, b.on_hand, b.storage, b.notes, b.active, b.ship_cost, b.ship_unit, b.usable_pct === 100 ? null : b.usable_pct]);
  if (!row) throw new HttpError(404, "Not found");
  await applyUsualShipping(row);
  res.json(row);
}));

r.delete("/:id", h(async (req, res) => {
  await q("DELETE FROM items WHERE id=$1", [id(req)]);
  res.json({ ok: true });
}));

// Record a price manually: "paid $total for qty unit"
const PriceBody = z.object({
  qty: z.coerce.number().positive(),
  unit: z.string(),
  total: z.coerce.number().nonnegative(),
  supplier_id: optNum,
  observed_at: optDate,
  shipping: optNum,
});
r.post("/:id/prices", h(async (req, res) => {
  const b = PriceBody.parse(req.body);
  const item = await one("SELECT * FROM items WHERE id=$1", [id(req)]);
  if (!item) throw new HttpError(404, "Not found");
  const qtyBase = toBase(b.qty, b.unit, item.base_unit, item.custom_units);
  if (!qtyBase) throw new HttpError(400, `Can't convert ${b.unit} to ${item.base_unit}`);
  const lp = landedPrice(item, b.total, qtyBase, b.shipping);
  const row = await one(`
    INSERT INTO item_prices(item_id,price_per_base,qty,unit,total,supplier_id,source,observed_at,product_per_base,qty_base,shipping,shipping_estimated)
    VALUES ($1,$2,$3,$4,$5,$6,'manual',COALESCE($7::date,CURRENT_DATE),$8,$9,$10,$11) RETURNING *`,
    [item.id, lp.price_per_base, b.qty, b.unit, b.total, b.supplier_id ?? item.supplier_id, b.observed_at,
     lp.product_per_base, lp.qty_base, lp.shipping, lp.shipping_estimated]);
  res.status(201).json(row);
}));

r.delete("/:id/prices/:priceId", h(async (req, res) => {
  await q("DELETE FROM item_prices WHERE id=$1 AND item_id=$2", [Number(req.params.priceId), id(req)]);
  res.json({ ok: true });
}));

// Inventory counts --------------------------------------------------------
export const counts = Router();

counts.get("/", h(async (_req, res) => {
  res.json(await q(`SELECT c.*, u.name AS counted_by, (SELECT count(*)::int FROM inventory_count_lines l WHERE l.count_id=c.id) AS line_count
                    FROM inventory_counts c LEFT JOIN users u ON u.id=c.created_by ORDER BY counted_at DESC, id DESC`));
}));

counts.get("/:id", h(async (req, res) => {
  const c = await one("SELECT * FROM inventory_counts WHERE id=$1", [id(req)]);
  if (!c) throw new HttpError(404, "Not found");
  const lines = await q(`SELECT l.*, i.name, i.base_unit, i.kind, i.category FROM inventory_count_lines l
                         JOIN items i ON i.id=l.item_id WHERE count_id=$1 ORDER BY i.kind, i.category, i.name`, [c.id]);
  res.json({ ...c, lines });
}));

const CountBody = z.object({
  counted_at: optDate,
  notes: optStr,
  update_on_hand: z.boolean().default(true),
  lines: z.array(z.object({ item_id: z.number().int(), qty: z.coerce.number().nonnegative(), unit: z.string() })).min(1),
});
counts.post("/", h(async (req, res) => {
  const b = CountBody.parse(req.body);
  const out = await tx(async (c) => {
    const { rows: [cnt] } = await c.query(
      "INSERT INTO inventory_counts(counted_at,notes,created_by) VALUES (COALESCE($1::date,CURRENT_DATE),$2,$3) RETURNING *",
      [b.counted_at, b.notes, req.user!.id]);
    let total = 0;
    for (const l of b.lines) {
      const { rows: [it] } = await c.query(
        `SELECT i.*, p.price_per_base FROM items i LEFT JOIN item_current_price p ON p.item_id=i.id WHERE i.id=$1`, [l.item_id]);
      if (!it) continue;
      const qtyBase = toBase(l.qty, l.unit, it.base_unit, it.custom_units);
      if (qtyBase === null) throw new HttpError(400, `${it.name}: can't convert ${l.unit} to ${it.base_unit}`);
      const value = it.price_per_base === null ? null : qtyBase * Number(it.price_per_base);
      total += value ?? 0;
      await c.query("INSERT INTO inventory_count_lines(count_id,item_id,qty_base,price_per_base,value) VALUES ($1,$2,$3,$4,$5)",
        [cnt.id, it.id, qtyBase, it.price_per_base, value]);
      if (b.update_on_hand) await c.query("UPDATE items SET on_hand=$2 WHERE id=$1", [it.id, qtyBase]);
    }
    await c.query("UPDATE inventory_counts SET total_value=$2 WHERE id=$1", [cnt.id, total]);
    return { ...cnt, total_value: total };
  });
  res.status(201).json(out);
}));

counts.delete("/:id", h(async (req, res) => {
  await q("DELETE FROM inventory_counts WHERE id=$1", [id(req)]);
  res.json({ ok: true });
}));

export default r;
