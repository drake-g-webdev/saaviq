import { Router } from "express";
import { z } from "zod";
import { q, one, tx } from "../db.js";
import { h, id, HttpError, optNum, optStr, optDate } from "../util.js";
import { landedPrice, allocate } from "../services/shipping.js";
import { toBase } from "../../shared/units.js";
import { buildOrderList } from "./suppliers.js";

const r = Router();

const LineBody = z.object({
  item_id: z.number().int(),
  qty: z.coerce.number().positive(),
  unit: z.string().min(1),
  unit_price: optNum,
});
const Body = z.object({
  supplier_id: optNum,
  status: z.enum(["draft", "placed", "received", "cancelled"]).default("draft"),
  order_date: optDate,
  expected_date: optDate,
  notes: optStr,
  shipping: optNum,
  lines: z.array(LineBody).default([]),
});

const totalSql = `((SELECT COALESCE(sum(COALESCE(ol.received_qty, ol.qty) * ol.unit_price),0) FROM order_lines ol WHERE ol.order_id=o.id) + COALESCE(o.shipping,0))`;

r.get("/", h(async (req, res) => {
  const status = req.query.status as string | undefined;
  res.json(await q(`
    SELECT o.*, s.name AS supplier_name, ${totalSql} AS total,
      (SELECT count(*)::int FROM order_lines ol WHERE ol.order_id=o.id) AS line_count,
      (SELECT count(*)::int FROM packages p WHERE p.order_id=o.id) AS package_count
    FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
    ${status ? "WHERE o.status=$1" : ""}
    ORDER BY o.order_date DESC, o.id DESC LIMIT 300`, status ? [status] : []));
}));

async function getOrder(orderId: number) {
  const o = await one(`SELECT o.*, s.name AS supplier_name, ${totalSql} AS total FROM orders o
                       LEFT JOIN suppliers s ON s.id=o.supplier_id WHERE o.id=$1`, [orderId]);
  if (!o) throw new HttpError(404, "Not found");
  const lines = await q(`SELECT ol.*, i.name, i.base_unit, i.custom_units, i.kind, i.supplier_sku FROM order_lines ol
                         JOIN items i ON i.id=ol.item_id WHERE order_id=$1 ORDER BY i.category, i.name`, [orderId]);
  const packages = await q("SELECT * FROM packages WHERE order_id=$1 ORDER BY id", [orderId]);
  return { ...o, lines, packages };
}

r.get("/:id", h(async (req, res) => res.json(await getOrder(id(req)))));

async function writeLines(c: any, orderId: number, lines: z.infer<typeof LineBody>[]) {
  await c.query("DELETE FROM order_lines WHERE order_id=$1", [orderId]);
  for (const l of lines) {
    const { rows: [it] } = await c.query("SELECT * FROM items WHERE id=$1", [l.item_id]);
    if (!it) throw new HttpError(400, "Unknown item");
    if (toBase(1, l.unit, it.base_unit, it.custom_units) === null) {
      throw new HttpError(400, `${it.name}: can't convert ${l.unit} to ${it.base_unit}`);
    }
    await c.query("INSERT INTO order_lines(order_id,item_id,qty,unit,unit_price) VALUES ($1,$2,$3,$4,$5)",
      [orderId, l.item_id, l.qty, l.unit, l.unit_price]);
  }
}

r.post("/", h(async (req, res) => {
  const b = Body.parse(req.body);
  if (b.status === "received") throw new HttpError(400, "Use the receive action to receive an order");
  const o = await tx(async (c) => {
    const { rows: [o] } = await c.query(
      `INSERT INTO orders(supplier_id,status,order_date,expected_date,notes,created_by,shipping)
       VALUES ($1,$2,COALESCE($3::date,CURRENT_DATE),$4,$5,$6,$7) RETURNING *`,
      [b.supplier_id, b.status, b.order_date, b.expected_date, b.notes, req.user!.id, b.shipping]);
    await writeLines(c, o.id, b.lines);
    return o;
  });
  res.status(201).json(await getOrder(o.id));
}));

// Start a draft order from the supplier's order list (items below par)
r.post("/from-order-list/:id", h(async (req, res) => {
  const supplierId = id(req);
  const list = (await buildOrderList(supplierId)).filter((l) => l.suggested_qty > 0);
  if (!list.length) throw new HttpError(400, "Nothing is below par for this supplier");
  const o = await tx(async (c) => {
    const { rows: [o] } = await c.query(
      "INSERT INTO orders(supplier_id,status,created_by) VALUES ($1,'draft',$2) RETURNING *", [supplierId, req.user!.id]);
    await writeLines(c, o.id, list.map((l) => ({ item_id: l.item_id, qty: l.suggested_qty, unit: l.order_unit, unit_price: l.est_unit_price })));
    return o;
  });
  res.status(201).json(await getOrder(o.id));
}));

r.put("/:id", h(async (req, res) => {
  const b = Body.parse(req.body);
  const orderId = id(req);
  const existing = await one("SELECT status FROM orders WHERE id=$1", [orderId]);
  if (!existing) throw new HttpError(404, "Not found");
  if (existing.status === "received") throw new HttpError(400, "Received orders are locked");
  if (b.status === "received") throw new HttpError(400, "Use the receive action to receive an order");
  await tx(async (c) => {
    await c.query("UPDATE orders SET supplier_id=$2,status=$3,order_date=COALESCE($4::date,order_date),expected_date=$5,notes=$6,shipping=$7 WHERE id=$1",
      [orderId, b.supplier_id, b.status, b.order_date, b.expected_date, b.notes, b.shipping]);
    await writeLines(c, orderId, b.lines);
  });
  res.json(await getOrder(orderId));
}));

/** Receive an order: add to stock and record prices for every line with a unit price. */
const ReceiveBody = z.object({
  received_at: optDate,
  /** Shipping actually charged for the whole order; split across the lines by cost. Omit to keep what's on the order. */
  shipping: optNum.optional(),
  lines: z.array(z.object({ id: z.number().int(), received_qty: z.coerce.number().nonnegative(), unit_price: optNum })).default([]),
});
r.post("/:id/receive", h(async (req, res) => {
  const orderId = id(req);
  const b = ReceiveBody.parse(req.body);
  await tx(async (c) => {
    const { rows: [o] } = await c.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [orderId]);
    if (!o) throw new HttpError(404, "Not found");
    if (o.status === "received") throw new HttpError(400, "Already received");
    const { rows: [{ d }] } = await c.query("SELECT COALESCE($1::date, CURRENT_DATE)::text AS d", [b.received_at]);
    const { rows: lines } = await c.query(
      "SELECT ol.*, i.base_unit, i.custom_units, i.ship_cost, i.ship_unit FROM order_lines ol JOIN items i ON i.id=ol.item_id WHERE order_id=$1", [orderId]);
    const orderShipping = b.shipping !== undefined ? b.shipping : (o.shipping === null ? null : Number(o.shipping));
    if (b.shipping !== undefined) await c.query("UPDATE orders SET shipping=$2 WHERE id=$1", [orderId, b.shipping]);
    const got = lines.map((l: any) => {
      const upd = b.lines.find((x) => x.id === l.id);
      const qty = upd ? upd.received_qty : Number(l.qty);
      const price = upd && upd.unit_price !== null ? upd.unit_price : l.unit_price;
      return { l, qty, price: price === null || price === undefined ? null : Number(price) };
    });
    // Shipping on the order is split across what arrived, by cost; with none entered, each item's usual shipping is used.
    const shares = orderShipping === null ? null
      : allocate(orderShipping, got.map((g) => (g.qty > 0 ? g.qty * (g.price ?? 0) : 0)));
    for (const [i, { l, qty, price }] of got.entries()) {
      const perUnitBase = toBase(1, l.unit, l.base_unit, l.custom_units);
      const share = shares ? (qty > 0 ? shares[i] : 0) : null;
      const lp = perUnitBase && qty > 0 && price !== null ? landedPrice(l, qty * price, qty * perUnitBase, share) : null;
      await c.query("UPDATE order_lines SET received_qty=$2, unit_price=$3, shipping=$4 WHERE id=$1", [l.id, qty, price, lp ? lp.shipping : share]);
      if (!perUnitBase || qty <= 0) continue;
      await c.query("UPDATE items SET on_hand = on_hand + $2 WHERE id=$1", [l.item_id, qty * perUnitBase]);
      if (lp) {
        await c.query(`INSERT INTO item_prices(item_id,price_per_base,qty,unit,total,supplier_id,source,source_id,observed_at,
                         product_per_base,qty_base,shipping,shipping_estimated)
                       VALUES ($1,$2,$3,$4,$5,$6,'order',$7,$8,$9,$10,$11,$12)`,
          [l.item_id, lp.price_per_base, qty, l.unit, qty * price!, o.supplier_id, orderId, d,
           lp.product_per_base, lp.qty_base, lp.shipping, lp.shipping_estimated]);
      }
    }
    await c.query("UPDATE orders SET status='received', received_at=$2 WHERE id=$1", [orderId, d]);
    await c.query("UPDATE packages SET status='delivered', delivered_at=COALESCE(delivered_at,$2) WHERE order_id=$1 AND status<>'delivered'", [orderId, d]);
  });
  res.json(await getOrder(orderId));
}));

r.delete("/:id", h(async (req, res) => {
  const o = await one("SELECT status FROM orders WHERE id=$1", [id(req)]);
  if (o?.status === "received") throw new HttpError(400, "Received orders can't be deleted (they feed COGS and prices)");
  await q("DELETE FROM orders WHERE id=$1", [id(req)]);
  res.json({ ok: true });
}));

export default r;
