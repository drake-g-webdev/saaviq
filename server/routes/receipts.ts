import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { q, one, tx } from "../db.js";
import { h, id, HttpError, optNum, optStr, optDate } from "../util.js";
import { landedPrice, allocate } from "../services/shipping.js";
import { toBase } from "../../shared/units.js";
import { scanReceipt } from "../services/receiptAi.js";

const r = Router();
const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, f, cb) => cb(null, ALLOWED.includes(f.mimetype)),
});

r.get("/", h(async (_req, res) => {
  res.json(await q(`SELECT r.id, r.store_name, r.purchased_at, r.total, r.status, r.error, r.file_name, r.created_at, r.applied_at,
      s.name AS supplier_name,
      (SELECT count(*)::int FROM receipt_lines l WHERE l.receipt_id=r.id) AS line_count,
      (SELECT count(*)::int FROM receipt_lines l WHERE l.receipt_id=r.id AND l.item_id IS NULL AND NOT l.ignore) AS unmatched
    FROM receipts r LEFT JOIN suppliers s ON s.id=r.supplier_id ORDER BY r.created_at DESC LIMIT 300`));
}));

r.post("/", upload.single("file"), h(async (req, res) => {
  if (!req.file) throw new HttpError(400, "Upload a JPEG, PNG, WebP or PDF");
  const row = await one(`INSERT INTO receipts(file_name,mime_type,file_data,created_by,supplier_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [req.file.originalname, req.file.mimetype, req.file.buffer, req.user!.id, req.body.supplier_id ? Number(req.body.supplier_id) : null]);
  void scanReceipt(row.id); // runs in the background; the client polls
  res.status(201).json({ id: row.id });
}));

r.get("/:id", h(async (req, res) => {
  const rec = await one(`SELECT r.id, r.supplier_id, r.store_name, r.purchased_at, r.subtotal, r.tax, r.total, r.status, r.error,
      r.file_name, r.mime_type, r.created_at, r.applied_at, s.name AS supplier_name
    FROM receipts r LEFT JOIN suppliers s ON s.id=r.supplier_id WHERE r.id=$1`, [id(req)]);
  if (!rec) throw new HttpError(404, "Not found");
  const lines = await q(`SELECT l.*, i.name AS item_name, i.base_unit, i.custom_units, i.kind AS item_kind,
      p.price_per_base AS current_price_per_base
    FROM receipt_lines l LEFT JOIN items i ON i.id=l.item_id LEFT JOIN item_current_price p ON p.item_id=l.item_id
    WHERE receipt_id=$1 ORDER BY sort_order, id`, [rec.id]);
  res.json({ ...rec, lines });
}));

r.get("/:id/file", h(async (req, res) => {
  const rec = await one("SELECT mime_type, file_data, file_name FROM receipts WHERE id=$1", [id(req)]);
  if (!rec) throw new HttpError(404, "Not found");
  res.setHeader("Content-Type", rec.mime_type);
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.send(rec.file_data);
}));

r.post("/:id/rescan", h(async (req, res) => {
  const rec = await one("UPDATE receipts SET status='scanning', error=NULL WHERE id=$1 AND status<>'applied' RETURNING id", [id(req)]);
  if (!rec) throw new HttpError(400, "Applied receipts can't be rescanned");
  void scanReceipt(rec.id);
  res.json({ ok: true });
}));

const SaveBody = z.object({
  supplier_id: optNum,
  store_name: optStr,
  purchased_at: optDate,
  subtotal: optNum, tax: optNum, total: optNum, shipping: optNum,
  lines: z.array(z.object({
    id: z.number().int().optional(),
    description: z.string().min(1),
    qty: optNum, unit: optStr, line_total: optNum, item_id: optNum,
    add_to_stock: z.boolean().default(true),
    ignore: z.boolean().default(false),
  })),
});

async function saveReview(c: any, receiptId: number, b: z.infer<typeof SaveBody>) {
  await c.query(`UPDATE receipts SET supplier_id=$2, store_name=$3, purchased_at=$4, subtotal=$5, tax=$6, total=$7, shipping=$8 WHERE id=$1`,
    [receiptId, b.supplier_id, b.store_name, b.purchased_at, b.subtotal, b.tax, b.total, b.shipping]);
  const { rows: old } = await c.query("SELECT * FROM receipt_lines WHERE receipt_id=$1", [receiptId]);
  const prev = new Map<number, any>(old.map((o: any) => [o.id, o]));
  await c.query("DELETE FROM receipt_lines WHERE receipt_id=$1", [receiptId]);
  let i = 0;
  for (const l of b.lines) {
    const p = l.id ? prev.get(l.id) : null;
    await c.query(`INSERT INTO receipt_lines(receipt_id,description,qty,unit,line_total,item_id,ai_confidence,add_to_stock,ignore,sort_order,
                     suggested_name,suggested_kind,suggested_category,suggested_base_unit)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [receiptId, l.description, l.qty, l.unit, l.line_total, l.item_id, p?.ai_confidence ?? null, l.add_to_stock, l.ignore, i++,
       p?.suggested_name ?? null, p?.suggested_kind ?? null, p?.suggested_category ?? null, p?.suggested_base_unit ?? null]);
  }
}

r.put("/:id", h(async (req, res) => {
  const b = SaveBody.parse(req.body);
  await tx(async (c) => {
    const { rows: [rec] } = await c.query("SELECT status FROM receipts WHERE id=$1 FOR UPDATE", [id(req)]);
    if (!rec) throw new HttpError(404, "Not found");
    if (rec.status === "applied") throw new HttpError(400, "Already applied");
    await saveReview(c, id(req), b);
  });
  res.json({ ok: true });
}));

/** Save the review and push prices (and optionally stock) to inventory. */
r.post("/:id/apply", h(async (req, res) => {
  const b = SaveBody.parse(req.body);
  const receiptId = id(req);
  const result = await tx(async (c) => {
    const { rows: [rec] } = await c.query("SELECT status FROM receipts WHERE id=$1 FOR UPDATE", [receiptId]);
    if (!rec) throw new HttpError(404, "Not found");
    if (rec.status === "applied") throw new HttpError(400, "Already applied");
    await saveReview(c, receiptId, b);
    const { rows: [r2] } = await c.query("SELECT supplier_id, COALESCE(purchased_at, CURRENT_DATE)::text AS d, shipping FROM receipts WHERE id=$1", [receiptId]);
    const { rows: lines } = await c.query(`SELECT l.*, i.name, i.base_unit, i.custom_units FROM receipt_lines l
      JOIN items i ON i.id=l.item_id WHERE l.receipt_id=$1 AND NOT l.ignore`, [receiptId]);
    const problems: string[] = [];
    let priced = 0;
    // A receipt is the full record of what was paid: its shipping (often none) is split across the lines by cost.
    const shares = allocate(Number(r2.shipping ?? 0), lines.map((l: any) => Number(l.line_total ?? 0)));
    for (const [idx, l] of lines.entries()) {
      if (l.qty === null || !l.unit || l.line_total === null) { problems.push(`${l.name}: needs qty, unit and price`); continue; }
      const qtyBase = toBase(Number(l.qty), l.unit, l.base_unit, l.custom_units);
      if (!qtyBase) { problems.push(`${l.name}: can't convert ${l.unit} to ${l.base_unit}`); continue; }
      const lp = landedPrice(l, Number(l.line_total), qtyBase, shares[idx] ?? 0);
      await c.query("UPDATE receipt_lines SET shipping=$2 WHERE id=$1", [l.id, lp.shipping]);
      await c.query(`INSERT INTO item_prices(item_id,price_per_base,qty,unit,total,supplier_id,source,source_id,observed_at,
                       product_per_base,qty_base,shipping,shipping_estimated)
                     VALUES ($1,$2,$3,$4,$5,$6,'receipt',$7,$8,$9,$10,$11,false)`,
        [l.item_id, lp.price_per_base, l.qty, l.unit, l.line_total, r2.supplier_id, receiptId, r2.d,
         lp.product_per_base, lp.qty_base, lp.shipping]);
      if (l.add_to_stock) await c.query("UPDATE items SET on_hand=on_hand+$2 WHERE id=$1", [l.item_id, qtyBase]);
      priced++;
    }
    if (problems.length) throw new HttpError(400, problems.join("; "));
    await c.query("UPDATE receipts SET status='applied', applied_at=now() WHERE id=$1", [receiptId]);
    return { priced };
  });
  res.json(result);
}));

/** Create inventory items for every unmatched line Claude suggested one for, and link them. */
r.post("/:id/create-suggested", h(async (req, res) => {
  const receiptId = id(req);
  const created = await tx(async (c) => {
    const { rows: [rec] } = await c.query("SELECT supplier_id, status FROM receipts WHERE id=$1", [receiptId]);
    if (!rec) throw new HttpError(404, "Not found");
    if (rec.status === "applied") throw new HttpError(400, "Already applied");
    const { rows } = await c.query(`SELECT * FROM receipt_lines WHERE receipt_id=$1 AND item_id IS NULL AND NOT ignore AND suggested_name IS NOT NULL`, [receiptId]);
    let n = 0;
    for (const l of rows) {
      // Reuse an existing item with the same name rather than duplicating it.
      const { rows: [existing] } = await c.query("SELECT id FROM items WHERE lower(name)=lower($1) LIMIT 1", [l.suggested_name]);
      let itemId = existing?.id;
      if (!itemId) {
        const { rows: [it] } = await c.query(`INSERT INTO items(name,kind,category,base_unit,supplier_id) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (name, kind) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
          [l.suggested_name, l.suggested_kind ?? "ingredient", l.suggested_category ?? "Uncategorized", l.suggested_base_unit ?? "each", rec.supplier_id]);
        itemId = it.id;
        n++;
      }
      await c.query("UPDATE receipt_lines SET item_id=$2 WHERE id=$1", [l.id, itemId]);
    }
    return n;
  });
  res.json({ created });
}));

r.delete("/:id", h(async (req, res) => {
  const rec = await one("SELECT status FROM receipts WHERE id=$1", [id(req)]);
  if (rec?.status === "applied") {
    // Remove the prices it created too, so costs fall back to the previous price.
    await tx(async (c) => {
      await c.query("DELETE FROM item_prices WHERE source='receipt' AND source_id=$1", [id(req)]);
      await c.query("DELETE FROM receipts WHERE id=$1", [id(req)]);
    });
  } else {
    await q("DELETE FROM receipts WHERE id=$1", [id(req)]);
  }
  res.json({ ok: true });
}));

export default r;
