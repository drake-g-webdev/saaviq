import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { q, one, tx } from "../db.js";
import { h, id, HttpError, optNum, optStr } from "../util.js";
import { parseToastCsv } from "../services/toastImport.js";

// ---------------- Sales ----------------
export const sales = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

sales.get("/", h(async (req, res) => {
  const from = (req.query.from as string) || "1900-01-01";
  const to = (req.query.to as string) || "2999-12-31";
  res.json(await q("SELECT * FROM sales_days WHERE business_date BETWEEN $1 AND $2 ORDER BY business_date DESC", [from, to]));
}));

/** Preview: parse the CSV and show what would be imported (nothing saved). */
sales.post("/toast/preview", upload.single("file"), h(async (req, res) => {
  if (!req.file) throw new HttpError(400, "Upload a Toast CSV export");
  try {
    const parsed = parseToastCsv(req.file.buffer.toString("utf8"));
    const existing = await q<{ business_date: string }>("SELECT business_date FROM sales_days WHERE business_date = ANY($1::date[])",
      [parsed.days.map((d) => d.business_date)]);
    res.json({ ...parsed, existing: existing.map((e) => e.business_date) });
  } catch (e: any) {
    throw new HttpError(400, e.message);
  }
}));

const DayBody = z.object({
  business_date: DateStr,
  gross_sales: z.coerce.number().default(0), discounts: z.coerce.number().default(0), net_sales: z.coerce.number(),
  tax: z.coerce.number().default(0), tips: z.coerce.number().default(0),
  orders: z.coerce.number().int().default(0), guests: z.coerce.number().int().default(0),
});

async function upsertDays(days: z.infer<typeof DayBody>[], source: string) {
  await tx(async (c) => {
    for (const d of days) {
      await c.query(`INSERT INTO sales_days(business_date,gross_sales,discounts,net_sales,tax,tips,orders,guests,source,imported_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
        ON CONFLICT (business_date) DO UPDATE SET gross_sales=EXCLUDED.gross_sales, discounts=EXCLUDED.discounts,
          net_sales=EXCLUDED.net_sales, tax=EXCLUDED.tax, tips=EXCLUDED.tips, orders=EXCLUDED.orders, guests=EXCLUDED.guests,
          source=EXCLUDED.source, imported_at=now()`,
        [d.business_date, d.gross_sales, d.discounts, d.net_sales, d.tax, d.tips, d.orders, d.guests, source]);
    }
  });
}

sales.post("/toast/commit", h(async (req, res) => {
  const { days } = z.object({ days: z.array(DayBody).min(1) }).parse(req.body);
  await upsertDays(days, "toast_csv");
  res.json({ imported: days.length });
}));

sales.put("/:date", h(async (req, res) => {
  const d = DayBody.parse({ ...req.body, business_date: req.params.date });
  await upsertDays([d], "manual");
  res.json({ ok: true });
}));

sales.delete("/:date", h(async (req, res) => {
  await q("DELETE FROM sales_days WHERE business_date=$1", [DateStr.parse(req.params.date)]);
  res.json({ ok: true });
}));

// ---------------- Payroll ----------------
export const payroll = Router();
const PayBody = z.object({
  period_start: DateStr, period_end: DateStr,
  gross_wages: z.coerce.number().default(0), employer_taxes: z.coerce.number().default(0),
  benefits: z.coerce.number().default(0), other: z.coerce.number().default(0),
  hours: optNum, notes: optStr,
}).refine((p) => p.period_end >= p.period_start, "Period end must be on or after the start");
const payCols = ["period_start", "period_end", "gross_wages", "employer_taxes", "benefits", "other", "hours", "notes"] as const;

payroll.get("/", h(async (_req, res) => {
  res.json(await q(`SELECT *, gross_wages+employer_taxes+benefits+other AS total FROM payroll_entries ORDER BY period_start DESC`));
}));
payroll.post("/", h(async (req, res) => {
  const b = PayBody.parse(req.body);
  res.status(201).json(await one(`INSERT INTO payroll_entries(${payCols.join(",")}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, payCols.map((c) => b[c])));
}));
payroll.put("/:id", h(async (req, res) => {
  const b = PayBody.parse(req.body);
  const row = await one(`UPDATE payroll_entries SET ${payCols.map((c, i) => `${c}=$${i + 2}`).join(",")} WHERE id=$1 RETURNING *`, [id(req), ...payCols.map((c) => b[c])]);
  if (!row) throw new HttpError(404, "Not found");
  res.json(row);
}));
payroll.delete("/:id", h(async (req, res) => {
  await q("DELETE FROM payroll_entries WHERE id=$1", [id(req)]);
  res.json({ ok: true });
}));
