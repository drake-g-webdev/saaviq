import { useState } from "react";
import { Link } from "react-router-dom";
import { useGet } from "../api";
import { PageHead, Loading, Stat, Field } from "../components/ui";
import ColumnChart from "../components/ColumnChart";
import { addDaysISO, date, money, pct, shortDate, todayISO } from "../fmt";

function presets() {
  const t = todayISO();
  const d = new Date();
  const monday = addDaysISO(t, -((d.getDay() + 6) % 7));
  const monthStart = t.slice(0, 8) + "01";
  const lastMonthEnd = addDaysISO(monthStart, -1);
  return {
    "This week": [monday, t], "Last week": [addDaysISO(monday, -7), addDaysISO(monday, -1)],
    "This month": [monthStart, t], "Last month": [lastMonthEnd.slice(0, 8) + "01", lastMonthEnd],
    "Last 30 days": [addDaysISO(t, -29), t],
  } as Record<string, [string, string]>;
}

export default function PrimeCost() {
  const P = presets();
  const [preset, setPreset] = useState("Last week");
  const [from, setFrom] = useState(P["Last week"][0]);
  const [to, setTo] = useState(P["Last week"][1]);
  const { data: r, isLoading } = useGet<any>(`/reports/prime-cost?from=${from}&to=${to}`);
  const weekly = useGet<any[]>("/reports/weekly?weeks=16");

  return (
    <div className="stack">
      <PageHead title="COGS & prime cost" sub="Prime cost = cost of goods sold (food + packaging) + total labor. Most counter-service shops aim for 55–65% of net sales." />

      <div className="card">
        <div className="row" style={{ alignItems: "flex-end" }}>
          <div className="tabs" style={{ margin: 0 }}>
            {Object.keys(P).map((k) => <button key={k} className={preset === k ? "on" : ""} onClick={() => { setPreset(k); setFrom(P[k][0]); setTo(P[k][1]); }}>{k}</button>)}
          </div>
          <Field label="From"><input type="date" value={from} onChange={(e) => { setPreset(""); setFrom(e.target.value); }} /></Field>
          <Field label="To"><input type="date" value={to} onChange={(e) => { setPreset(""); setTo(e.target.value); }} /></Field>
        </div>
      </div>

      {isLoading || !r ? <Loading /> : (<>
        <div className="grid g4">
          <Stat hero label="Prime cost %" value={pct(r.prime_pct)} delta={`${money(r.prime_cost, { whole: true })} of ${money(r.sales.net_sales, { whole: true })} net sales`} />
          <Stat label="COGS %" value={pct(r.cogs_pct)} delta={money(r.cogs)} />
          <Stat label="Labor %" value={pct(r.labor_pct)} delta={`${money(r.labor)}${r.labor_hours ? ` · ${r.labor_hours.toFixed(0)} hrs` : ""}`} />
          <Stat label="Sales per labor hour" value={r.sales_per_labor_hour ? money(r.sales_per_labor_hour) : "—"} delta={`${r.sales.orders} orders · ${r.sales.days_with_sales} days of sales`} />
        </div>

        <div className="grid g2">
          <div className="card">
            <h3>How COGS was calculated</h3>
            {r.cogs_method === "inventory" ? (<>
              <p className="small muted" style={{ marginTop: 0 }}>Inventory method, using your counts on {date(r.inventory.begin_date)} and {date(r.inventory.end_date)}.</p>
              <table className="t"><tbody>
                <tr><td>Opening inventory ({shortDate(r.inventory.begin_date)})</td><td className="right num">{money(r.inventory.begin_value)}</td></tr>
                <tr><td>+ Purchases between counts</td><td className="right num">{money(r.inventory.purchases)}</td></tr>
                <tr><td>− Closing inventory ({shortDate(r.inventory.end_date)})</td><td className="right num">{money(r.inventory.end_value)}</td></tr>
              </tbody><tfoot><tr><td>COGS</td><td className="right num">{money(r.cogs)}</td></tr></tfoot></table>
            </>) : (<>
              <p className="small muted" style={{ marginTop: 0 }}>Purchases method — what you bought in this period. For a truer number, <Link to="/inventory/count">take an inventory count</Link> at the start and end of each period.</p>
              <table className="t"><tbody>
                <tr><td>Ingredients</td><td className="right num">{money(r.purchases.ingredient)}</td></tr>
                <tr><td>Packaging</td><td className="right num">{money(r.purchases.packaging)}</td></tr>
                <tr><td>Unmatched receipt lines</td><td className="right num">{money(r.purchases.unassigned)}</td></tr>
                <tr className="muted"><td>Supplies (not in COGS)</td><td className="right num">{money(r.purchases.supply)}</td></tr>
              </tbody><tfoot><tr><td>COGS</td><td className="right num">{money(r.cogs)}</td></tr></tfoot></table>
            </>)}
          </div>
          <div className="card">
            <h3>Prime cost breakdown</h3>
            <table className="t"><tbody>
              <tr><td>Net sales</td><td className="right num">{money(r.sales.net_sales)}</td><td className="right muted">100%</td></tr>
              <tr><td>Cost of goods sold</td><td className="right num">{money(r.cogs)}</td><td className="right num">{pct(r.cogs_pct)}</td></tr>
              <tr><td>Labor (<Link to="/payroll">payroll</Link>, prorated)</td><td className="right num">{money(r.labor)}</td><td className="right num">{pct(r.labor_pct)}</td></tr>
            </tbody><tfoot>
              <tr><td>Prime cost</td><td className="right num">{money(r.prime_cost)}</td><td className="right num">{pct(r.prime_pct)}</td></tr>
              <tr><td>Left after prime cost</td><td className="right num">{money(r.sales.net_sales - r.prime_cost)}</td><td className="right num">{r.prime_pct === null ? "—" : pct(1 - r.prime_pct)}</td></tr>
            </tfoot></table>
            {r.sales.days_with_sales === 0 && <p className="alert warn">No sales in this range — <Link to="/sales">import from Toast</Link>.</p>}
          </div>
        </div>
      </>)}

      <div className="card">
        <h3>Prime cost % by week</h3>
        <p className="muted small" style={{ marginTop: 0 }}>Purchases-based COGS + prorated payroll, Monday–Sunday weeks.</p>
        {weekly.data && (
          <>
            <ColumnChart ariaLabel="Prime cost percent by week with a 60% target line"
              data={weekly.data.map((w) => ({ label: shortDate(w.week_start), value: w.prime_pct, tip: `Week of ${shortDate(w.week_start)}` }))}
              format={(n) => pct(n, 0)} target={0.6} targetLabel="60% target" />
            <div className="table-wrap" style={{ marginTop: 14 }}><table className="t">
              <thead><tr><th>Week of</th><th className="right">Net sales</th><th className="right">COGS</th><th className="right">Labor</th><th className="right">Prime cost</th><th className="right">Prime %</th></tr></thead>
              <tbody>{[...weekly.data].reverse().map((w) => (
                <tr key={w.week_start}><td>{date(w.week_start)}</td><td className="right num">{money(w.net_sales)}</td><td className="right num">{money(w.cogs)}</td>
                  <td className="right num">{money(w.labor)}</td><td className="right num">{money(w.prime_cost)}</td><td className="right num">{pct(w.prime_pct)}</td></tr>))}</tbody>
            </table></div>
          </>
        )}
      </div>
    </div>
  );
}
