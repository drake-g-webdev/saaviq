import { parse } from "csv-parse/sync";

/**
 * Toast exports come in a few shapes (Sales Summary by day, Order Details with
 * one row per order, Payments...). We detect columns by header name and sum
 * rows per business date, so both daily summaries and per-order exports work.
 */
const COLS = {
  date: ["business date", "date", "order date", "opened", "day", "sales date", "paid date"],
  gross: ["gross sales", "gross amount", "gross", "item sales", "subtotal"],
  discounts: ["discounts", "discount amount", "discount", "total discounts"],
  net: ["net sales", "net amount", "net", "amount"],
  tax: ["tax", "tax amount", "taxes", "sales tax"],
  tips: ["tips", "tip", "tip amount", "gratuity"],
  orders: ["orders", "order count", "# of orders", "checks", "check count", "total orders"],
  guests: ["guests", "guest count", "# of guests", "covers", "total guests"],
} as const;
type Field = keyof typeof COLS;

export interface SalesDay {
  business_date: string; gross_sales: number; discounts: number; net_sales: number;
  tax: number; tips: number; orders: number; guests: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9#]+/g, " ").trim();
const money = (v: unknown) => {
  if (v === undefined || v === null || v === "") return 0;
  let s = String(v).trim();
  const neg = /^\(.*\)$/.test(s) || s.startsWith("-");
  s = s.replace(/[^0-9.]/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : 0;
};

function parseDate(v: string): string | null {
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/); // Toast sometimes uses yyyymmdd
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

export function parseToastCsv(text: string) {
  const rows: Record<string, string>[] = parse(text.replace(/^﻿/, ""), {
    columns: true, skip_empty_lines: true, relax_column_count: true, trim: true,
  });
  if (!rows.length) throw new Error("The file has no rows");
  const headers = Object.keys(rows[0]);
  const mapping: Partial<Record<Field, string>> = {};
  for (const f of Object.keys(COLS) as Field[]) {
    for (const cand of COLS[f]) {
      const hit = headers.find((h) => norm(h) === cand);
      if (hit && !Object.values(mapping).includes(hit)) { mapping[f] = hit; break; }
    }
  }
  if (!mapping.date) throw new Error(`Couldn't find a date column. Columns found: ${headers.join(", ")}`);
  if (!mapping.net && !mapping.gross) throw new Error(`Couldn't find a sales column (Net Sales / Gross Sales). Columns found: ${headers.join(", ")}`);

  // Per-order exports have no explicit order count: count rows instead.
  const countRows = !mapping.orders;
  const days = new Map<string, SalesDay>();
  let skipped = 0;
  for (const row of rows) {
    const d = parseDate(row[mapping.date]);
    if (!d) { skipped++; continue; } // totals rows etc.
    const day = days.get(d) ?? { business_date: d, gross_sales: 0, discounts: 0, net_sales: 0, tax: 0, tips: 0, orders: 0, guests: 0 };
    const gross = mapping.gross ? money(row[mapping.gross]) : 0;
    const disc = mapping.discounts ? Math.abs(money(row[mapping.discounts])) : 0;
    const net = mapping.net ? money(row[mapping.net]) : gross - disc;
    day.gross_sales += mapping.gross ? gross : net + disc;
    day.discounts += disc;
    day.net_sales += net;
    day.tax += mapping.tax ? money(row[mapping.tax]) : 0;
    day.tips += mapping.tips ? money(row[mapping.tips]) : 0;
    day.orders += countRows ? 1 : Math.round(money(row[mapping.orders!]));
    day.guests += mapping.guests ? Math.round(money(row[mapping.guests])) : 0;
    days.set(d, day);
  }
  const out = [...days.values()].sort((a, b) => a.business_date.localeCompare(b.business_date))
    .map((d) => ({ ...d, gross_sales: +d.gross_sales.toFixed(2), discounts: +d.discounts.toFixed(2), net_sales: +d.net_sales.toFixed(2), tax: +d.tax.toFixed(2), tips: +d.tips.toFixed(2) }));
  return { days: out, mapping, rowCount: rows.length, skipped, perOrder: countRows };
}
