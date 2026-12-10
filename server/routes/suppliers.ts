import { Router } from "express";
import { z } from "zod";
import { q, one } from "../db.js";
import { h, id, HttpError, optNum, optStr } from "../util.js";
import { fromBase } from "../../shared/units.js";

const r = Router();

const Body = z.object({
  name: z.string().trim().min(1),
  kind: z.string().default("distributor"),
  contact_name: optStr, phone: optStr, email: optStr, website: optStr, account_no: optStr,
  order_days: z.array(z.number().int().min(0).max(6)).default([]),
  lead_days: optNum, min_order: optNum, notes: optStr,
  active: z.boolean().default(true),
});

r.get("/", h(async (_req, res) => {
  res.json(await q(`
    SELECT s.*, (SELECT count(*)::int FROM items i WHERE i.supplier_id=s.id AND i.active) AS item_count,
      (SELECT count(*)::int FROM items i WHERE i.supplier_id=s.id AND i.active AND i.par_level IS NOT NULL AND i.on_hand < i.par_level) AS below_par
    FROM suppliers s ORDER BY s.active DESC, s.name`));
}));

r.get("/:id", h(async (req, res) => {
  const s = await one("SELECT * FROM suppliers WHERE id=$1", [id(req)]);
  if (!s) throw new HttpError(404, "Not found");
  res.json(s);
}));

const cols = ["name", "kind", "contact_name", "phone", "email", "website", "account_no", "order_days", "lead_days", "min_order", "notes", "active"] as const;

r.post("/", h(async (req, res) => {
  const b = Body.parse(req.body);
  const row = await one(`INSERT INTO suppliers(${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`,
    cols.map((c) => b[c]));
  res.status(201).json(row);
}));

r.put("/:id", h(async (req, res) => {
  const b = Body.parse(req.body);
  const row = await one(`UPDATE suppliers SET ${cols.map((c, i) => `${c}=$${i + 2}`).join(",")} WHERE id=$1 RETURNING *`,
    [id(req), ...cols.map((c) => b[c])]);
  if (!row) throw new HttpError(404, "Not found");
  res.json(row);
}));

r.delete("/:id", h(async (req, res) => {
  await q("DELETE FROM suppliers WHERE id=$1", [id(req)]);
  res.json({ ok: true });
}));

/**
 * Weekly order list: every active item from this supplier, suggesting enough
 * to bring it back up to par (rounded up to the item's order unit).
 */
export async function buildOrderList(supplierId: number) {
  const items = await q(`
    SELECT i.*, p.price_per_base FROM items i LEFT JOIN item_current_price p ON p.item_id=i.id
    WHERE i.supplier_id=$1 AND i.active ORDER BY i.kind, i.category, i.name`, [supplierId]);
  return items.map((i: any) => {
    const par = i.par_level === null ? null : Number(i.par_level);
    const need = par === null ? 0 : Math.max(0, par - Number(i.on_hand));
    const unit: string = i.order_unit || i.base_unit;
    const perUnit = fromBase(1, unit, i.base_unit, i.custom_units); // order units per 1 base unit
    const inUnit = perUnit === null ? need : need * perUnit;
    const suggested = need > 0 ? Math.ceil(inUnit - 1e-9) : 0;
    const unitPrice = i.price_per_base === null || !perUnit ? null : Number(i.price_per_base) / perUnit;
    return {
      item_id: i.id, name: i.name, kind: i.kind, category: i.category, supplier_sku: i.supplier_sku,
      base_unit: i.base_unit, on_hand: Number(i.on_hand), par_level: par, need_base: need,
      order_unit: unit, per_order_unit: perUnit, suggested_qty: suggested, est_unit_price: unitPrice,
      est_total: unitPrice === null ? null : unitPrice * suggested,
    };
  });
}

r.get("/:id/order-list", h(async (req, res) => {
  const s = await one("SELECT * FROM suppliers WHERE id=$1", [id(req)]);
  if (!s) throw new HttpError(404, "Not found");
  res.json({ supplier: s, lines: await buildOrderList(s.id) });
}));

export default r;
