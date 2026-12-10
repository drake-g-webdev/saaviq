import { Router } from "express";
import { z } from "zod";
import { q, one, today as todayStr } from "../db.js";
import { h } from "../util.js";
import { loadCostContext } from "../services/costing.js";

const r = Router();
const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const COGS_KINDS = ["ingredient", "packaging", "unassigned"];

/** Purchases (applied receipts + received orders) in a date range, split by item kind. */
async function purchasesByKind(from: string, to: string) {
  const rows = await q<{ kind: string; amount: number }>(`
    SELECT kind, sum(amount)::float AS amount FROM (
      SELECT COALESCE(i.kind,'unassigned') AS kind, l.line_total + COALESCE(l.shipping,0) AS amount
      FROM receipts r JOIN receipt_lines l ON l.receipt_id=r.id LEFT JOIN items i ON i.id=l.item_id
      WHERE r.status='applied' AND NOT l.ignore AND r.purchased_at BETWEEN $1 AND $2
      UNION ALL
      SELECT i.kind, COALESCE(ol.received_qty, ol.qty) * COALESCE(ol.unit_price,0) + COALESCE(ol.shipping,0)
      FROM orders o JOIN order_lines ol ON ol.order_id=o.id JOIN items i ON i.id=ol.item_id
      WHERE o.status='received' AND o.received_at BETWEEN $1 AND $2
    ) x GROUP BY kind`, [from, to]);
  const out: Record<string, number> = { ingredient: 0, packaging: 0, supply: 0, unassigned: 0 };
  for (const row of rows) out[row.kind] = Number(row.amount) || 0;
  return out;
}

async function laborCost(from: string, to: string) {
  const row = await one<{ labor: number; hours: number }>(`
    SELECT COALESCE(sum((gross_wages+employer_taxes+benefits+other)
             * (LEAST(period_end,$2::date) - GREATEST(period_start,$1::date) + 1)::numeric
             / (period_end - period_start + 1)),0)::float AS labor,
           COALESCE(sum(COALESCE(hours,0)
             * (LEAST(period_end,$2::date) - GREATEST(period_start,$1::date) + 1)::numeric
             / (period_end - period_start + 1)),0)::float AS hours
    FROM payroll_entries WHERE period_start <= $2 AND period_end >= $1`, [from, to]);
  return { labor: row?.labor ?? 0, hours: row?.hours ?? 0 };
}

async function salesTotals(from: string, to: string) {
  return (await one(`SELECT COALESCE(sum(net_sales),0)::float AS net_sales, COALESCE(sum(gross_sales),0)::float AS gross_sales,
      COALESCE(sum(discounts),0)::float AS discounts, COALESCE(sum(orders),0)::int AS orders, COALESCE(sum(guests),0)::int AS guests,
      count(*)::int AS days_with_sales
    FROM sales_days WHERE business_date BETWEEN $1 AND $2`, [from, to]))!;
}

async function countValue(countId: number) {
  const row = await one<{ v: number }>(`SELECT COALESCE(sum(l.value),0)::float AS v FROM inventory_count_lines l
    JOIN items i ON i.id=l.item_id WHERE l.count_id=$1 AND i.kind IN ('ingredient','packaging')`, [countId]);
  return row?.v ?? 0;
}

/**
 * Prime cost for a period. COGS uses inventory counts when there's a count on or
 * before the start and another inside the period (begin + purchases - end);
 * otherwise it falls back to purchases in the period.
 */
r.get("/prime-cost", h(async (req, res) => {
  const from = DateStr.parse(req.query.from);
  const to = DateStr.parse(req.query.to);
  const [salesT, purchases, labor] = await Promise.all([salesTotals(from, to), purchasesByKind(from, to), laborCost(from, to)]);
  const purchasesCogs = COGS_KINDS.reduce((s, k) => s + (purchases[k] ?? 0), 0);

  const begin = await one("SELECT id, counted_at FROM inventory_counts WHERE counted_at <= $1 ORDER BY counted_at DESC, id DESC LIMIT 1", [from]);
  const end = begin ? await one("SELECT id, counted_at FROM inventory_counts WHERE counted_at > $1 AND counted_at <= $2 ORDER BY counted_at DESC, id DESC LIMIT 1", [begin.counted_at, to]) : null;

  let cogs = purchasesCogs;
  let method: "inventory" | "purchases" = "purchases";
  let inventory = null;
  if (begin && end) {
    // Purchases strictly after the opening count through the closing count date
    const p2 = await purchasesByKind(addDays(begin.counted_at, 1), end.counted_at);
    const pc = COGS_KINDS.reduce((s, k) => s + (p2[k] ?? 0), 0);
    const bv = await countValue(begin.id);
    const ev = await countValue(end.id);
    cogs = bv + pc - ev;
    method = "inventory";
    inventory = { begin_date: begin.counted_at, begin_value: bv, end_date: end.counted_at, end_value: ev, purchases: pc };
  }
  const net = salesT.net_sales;
  const prime = cogs + labor.labor;
  res.json({
    from, to, sales: salesT, purchases, purchases_cogs: purchasesCogs,
    cogs, cogs_method: method, inventory,
    labor: labor.labor, labor_hours: labor.hours,
    prime_cost: prime,
    cogs_pct: net ? cogs / net : null, labor_pct: net ? labor.labor / net : null, prime_pct: net ? prime / net : null,
    sales_per_labor_hour: labor.hours ? net / labor.hours : null,
  });
}));

function addDays(d: string, n: number) {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
/** Monday (YYYY-MM-DD) of the week containing the given business date. */
function mondayOf(d: string) {
  const t = new Date(d + "T00:00:00Z");
  const dow = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dow);
  return t.toISOString().slice(0, 10);
}

/** Weekly trend (Mon–Sun), purchases-based COGS. */
r.get("/weekly", h(async (req, res) => {
  const weeks = Math.min(52, Math.max(1, Number(req.query.weeks) || 12));
  const thisMonday = mondayOf(todayStr());
  const out = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const from = addDays(thisMonday, -7 * i);
    const to = addDays(from, 6);
    const [s, p, l] = await Promise.all([salesTotals(from, to), purchasesByKind(from, to), laborCost(from, to)]);
    const cogs = COGS_KINDS.reduce((sum, k) => sum + (p[k] ?? 0), 0);
    out.push({
      week_start: from, week_end: to, net_sales: s.net_sales, orders: s.orders, cogs, labor: l.labor,
      prime_cost: cogs + l.labor, prime_pct: s.net_sales ? (cogs + l.labor) / s.net_sales : null,
    });
  }
  res.json(out);
}));

r.get("/dashboard", h(async (_req, res) => {
  const today = todayStr();
  const last7From = addDays(today, -6);
  const prev7From = addDays(today, -13);
  const prev7To = addDays(today, -7);
  const wkFrom = mondayOf(todayStr());
  const [last7, prev7, wkSales, wkPurch, wkLabor] = await Promise.all([
    salesTotals(last7From, today), salesTotals(prev7From, prev7To),
    salesTotals(wkFrom, today), purchasesByKind(wkFrom, today), laborCost(wkFrom, today),
  ]);
  const wkCogs = COGS_KINDS.reduce((s, k) => s + (wkPurch[k] ?? 0), 0);

  const belowPar = await q(`SELECT i.id, i.name, i.on_hand, i.par_level, i.base_unit, s.name AS supplier_name
    FROM items i LEFT JOIN suppliers s ON s.id=i.supplier_id
    WHERE i.active AND i.par_level IS NOT NULL AND i.on_hand < i.par_level ORDER BY (i.on_hand / NULLIF(i.par_level,0)) LIMIT 12`);
  const packages = await q(`SELECT id, description, vendor, carrier, status, expected_date, last_event FROM packages
    WHERE status <> 'delivered' ORDER BY (status='exception') DESC, expected_date NULLS LAST, id DESC LIMIT 10`);
  const incomingOrders = await q(`SELECT o.id, o.expected_date, s.name AS supplier_name,
      (SELECT count(*)::int FROM packages p WHERE p.order_id=o.id) AS package_count
    FROM orders o LEFT JOIN suppliers s ON s.id=o.supplier_id
    WHERE o.status='placed' ORDER BY o.expected_date NULLS LAST, o.id LIMIT 10`);
  const receipts = await q(`SELECT id, store_name, status, created_at FROM receipts WHERE status IN ('scanning','review','failed') ORDER BY created_at DESC LIMIT 10`);
  const priceMoves = await q(`
    WITH ranked AS (
      SELECT ip.item_id, ip.price_per_base, ip.observed_at, row_number() OVER (PARTITION BY ip.item_id ORDER BY ip.observed_at DESC, ip.id DESC) AS rn
      FROM item_prices ip WHERE ip.observed_at >= CURRENT_DATE - 45
    )
    SELECT i.id, i.name, i.base_unit, a.price_per_base AS now, b.price_per_base AS before, a.observed_at,
           (a.price_per_base - b.price_per_base) / NULLIF(b.price_per_base,0) AS change
    FROM ranked a JOIN ranked b ON b.item_id=a.item_id AND b.rn=2 JOIN items i ON i.id=a.item_id
    WHERE a.rn=1 AND abs(a.price_per_base - b.price_per_base) / NULLIF(b.price_per_base,0) >= 0.05
    ORDER BY abs((a.price_per_base - b.price_per_base) / NULLIF(b.price_per_base,0)) DESC LIMIT 8`);

  const setup = await one(`SELECT
      (SELECT count(*)::int FROM suppliers) AS suppliers,
      (SELECT count(*)::int FROM items) AS items,
      (SELECT count(*)::int FROM items i WHERE EXISTS (SELECT 1 FROM item_prices p WHERE p.item_id=i.id)) AS priced_items,
      (SELECT count(*)::int FROM items WHERE par_level IS NOT NULL) AS items_with_par,
      (SELECT count(*)::int FROM receipts) AS receipts,
      (SELECT count(*)::int FROM recipes r WHERE r.kind='menu' AND EXISTS (SELECT 1 FROM recipe_lines l WHERE l.recipe_id=r.id)) AS menu_built,
      (SELECT count(*)::int FROM recipes WHERE kind='menu') AS menu_total,
      (SELECT count(*)::int FROM menu_serving_lines) AS serving_lines,
      (SELECT max(business_date)::text FROM sales_days) AS last_sales_date,
      (SELECT max(period_end)::text FROM payroll_entries) AS last_payroll_end,
      (SELECT max(counted_at)::text FROM inventory_counts) AS last_count_date`);
  const ctx = await loadCostContext();
  const menu = ctx.recipes.filter((x) => x.kind === "menu").map((x) => ({ id: x.id, name: x.name, menu_price: x.menu_price, ...ctx.summary(x) }));
  const costed = menu.filter((m) => m.cost_pct !== null && m.line_count > 0).sort((a, b) => (b.cost_pct ?? 0) - (a.cost_pct ?? 0));

  res.json({
    last7, prev7,
    week: { from: wkFrom, to: today, net_sales: wkSales.net_sales, cogs: wkCogs, labor: wkLabor.labor,
      prime_pct: wkSales.net_sales ? (wkCogs + wkLabor.labor) / wkSales.net_sales : null },
    today, setup,
    below_par: belowPar, packages, incoming_orders: incomingOrders, receipts, price_moves: priceMoves,
    menu_costing: { total: menu.length, costed: costed.length, highest: costed.slice(0, 6) },
  });
}));

export default r;
