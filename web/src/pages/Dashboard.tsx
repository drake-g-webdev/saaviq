import { Link, useNavigate } from "react-router-dom";
import { useGet } from "../api";
import { PageHead, Stat, Loading, CostPct, Empty } from "../components/ui";
import ColumnChart from "../components/ColumnChart";
import Icon from "../components/Icon";
import { addDaysISO, date, money, pct, qty, shortDate, unitMoney } from "../fmt";

function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

export default function Dashboard() {
  const { data, isLoading } = useGet<any>("/reports/dashboard");
  const weekly = useGet<any[]>("/reports/weekly?weeks=12");
  const nav = useNavigate();
  if (isLoading || !data) return <Loading />;
  const d7 = data.last7.net_sales, p7 = data.prev7.net_sales;
  const change = p7 ? (d7 - p7) / p7 : null;
  const s = data.setup;
  const today: string = data.today;

  const steps = [
    { done: s.suppliers > 0, to: "/suppliers", t: "Add your suppliers", d: "Costco, Sysco, the dairy… and the days you order." },
    { done: s.items > 0 && s.priced_items >= s.items * 0.8, to: "/inventory", t: "Add items & prices", d: s.items ? `${s.priced_items} of ${s.items} items have a price` : "Ingredients, packaging and supplies." },
    { done: s.menu_built >= s.menu_total && s.menu_total > 0, to: "/recipes", t: "Build menu recipes", d: `${s.menu_built} of ${s.menu_total} menu items have a recipe` },
    { done: s.serving_lines > 0, to: "/recipes?sizes=1", t: "Add packaging to sizes", d: "Chips, cups, cones, pint lids, wrap…" },
    { done: s.items_with_par > 0, to: "/inventory", t: "Set par levels", d: "So weekly order lists know what to buy." },
    { done: s.receipts > 0, to: "/receipts", t: "Scan a receipt", d: "Snap a photo; prices update themselves." },
    { done: !!s.last_sales_date, to: "/sales", t: "Import Toast sales", d: "Upload a Toast sales CSV." },
    { done: !!s.last_payroll_end, to: "/payroll", t: "Enter payroll", d: "Gross wages + taxes per pay period." },
  ];
  const stepsLeft = steps.filter((x) => !x.done).length;

  const reminders: { to: string; text: string; tone: "warn" | "info" }[] = [];
  if (s.last_sales_date && daysBetween(s.last_sales_date, today) > 1)
    reminders.push({ to: "/sales", tone: "warn", text: `Toast sales are imported through ${date(s.last_sales_date)}. Import the days since then to keep prime cost accurate.` });
  if (s.last_payroll_end && daysBetween(s.last_payroll_end, today) > 16)
    reminders.push({ to: "/payroll", tone: "warn", text: `Payroll is entered through ${date(s.last_payroll_end)}. Add the latest pay period.` });
  if (s.items_with_par > 0 && (!s.last_count_date || daysBetween(s.last_count_date.slice(0, 10), today) > 7))
    reminders.push({ to: "/inventory/count", tone: "info", text: s.last_count_date ? `Last inventory count was ${date(s.last_count_date)}. A fresh count makes this week's order lists right.` : "No inventory count yet. Counting once a week keeps order lists and COGS accurate." });
  const review = data.receipts.filter((r: any) => r.status === "review" || r.status === "failed").length;
  if (review) reminders.push({ to: "/receipts", tone: "info", text: `${review} scanned receipt${review === 1 ? " is" : "s are"} waiting for a quick review before prices update.` });
  for (const p of data.packages.filter((p: any) => p.status === "exception"))
    reminders.push({ to: "/deliveries", tone: "warn", text: `${p.description}: ${p.last_event ?? "the carrier reported a problem"}.` });

  const incoming = [
    ...data.packages.map((p: any) => ({ key: `p${p.id}`, icon: "package", title: p.description, sub: [p.vendor, p.carrier].filter(Boolean).join(" · "), when: p.expected_date })),
    ...data.incoming_orders.map((o: any) => ({ key: `o${o.id}`, icon: "clipboard", title: `${o.supplier_name ?? "Supplier"} order #${o.id}`, sub: o.package_count ? `${o.package_count} tracked` : "supplier order", when: o.expected_date })),
  ].sort((a, b) => (a.when ?? "9999").localeCompare(b.when ?? "9999")).slice(0, 7);

  return (
    <div className="stack">
      <PageHead title="Today" sub={new Date(today + "T12:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })} />

      <div className="quick">
        <Link to="/receipts"><Icon name="camera" size={20} /> Scan a receipt</Link>
        <Link to="/inventory/count"><Icon name="count" size={20} /> Take a count</Link>
        <Link to="/deliveries?add=1"><Icon name="truck" size={20} /> Track a package</Link>
        <Link to="/sales"><Icon name="upload" size={20} /> Import sales</Link>
      </div>

      {reminders.length > 0 && (
        <div className="stack" style={{ marginTop: 14 }}>
          {reminders.map((r) => (
            <Link key={r.to} to={r.to} className={`alert ${r.tone}`} style={{ textDecoration: "none" }}>
              <Icon name={r.tone === "warn" ? "alert" : "arrow"} /> <span>{r.text}</span>
            </Link>
          ))}
        </div>
      )}

      {stepsLeft > 0 && (
        <div className="card">
          <div className="card-head"><h3>Getting set up</h3><span className="muted small">{steps.length - stepsLeft} of {steps.length} done</span></div>
          <div className="steps">
            {steps.map((x, i) => (
              <Link key={x.t} to={x.to} className={`step ${x.done ? "done" : ""}`}>
                <span className="n">{x.done ? <Icon name="check" size={14} /> : i + 1}</span>
                <div><b>{x.t}</b><span>{x.d}</span></div>
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="grid g4">
        <Stat hero label="Net sales · last 7 days" value={money(d7, { whole: true })}
          delta={change === null ? "No prior week to compare" : `${change >= 0 ? "▲" : "▼"} ${pct(Math.abs(change))} vs the 7 days before`} />
        <Stat label="Prime cost · this week" value={pct(data.week.prime_pct)}
          delta={data.week.net_sales ? `${money(data.week.cogs, { whole: true })} COGS + ${money(data.week.labor, { whole: true })} labor` : "Needs this week's sales"} />
        <Stat label="Items below par" value={data.below_par.length} delta={<Link to="/suppliers">Build order lists →</Link>} />
        <Stat label="On the way" value={incoming.length} delta={<Link to="/deliveries">See deliveries →</Link>} />
      </div>

      <div className="grid g2">
        <div className="card">
          <div className="card-head"><h3>Weekly net sales</h3><Link className="small" to="/sales">Sales →</Link></div>
          {weekly.data && weekly.data.some((w) => w.net_sales > 0)
            ? <ColumnChart ariaLabel="Weekly net sales, last 12 weeks"
                data={weekly.data.map((w) => ({ label: shortDate(w.week_start), value: w.net_sales, tip: `Week of ${shortDate(w.week_start)}` }))}
                format={(n) => money(n, { whole: true })} tickFormat={(n) => n >= 1000 ? `$${n / 1000}K` : `$${n}`} />
            : <Empty action={<Link className="btn sm" to="/sales">Import Toast sales</Link>}>No sales yet.</Empty>}
        </div>
        <div className="card">
          <div className="card-head"><h3>Weekly prime cost %</h3><Link className="small" to="/prime-cost">Details →</Link></div>
          {weekly.data && weekly.data.some((w) => w.prime_pct !== null)
            ? <ColumnChart ariaLabel="Weekly prime cost as a percent of net sales, last 12 weeks, with a 60% target line"
                data={weekly.data.map((w) => ({ label: shortDate(w.week_start), value: w.prime_pct, tip: `Week of ${shortDate(w.week_start)}` }))}
                format={(n) => pct(n, 0)} target={0.6} targetLabel="60% target" />
            : <Empty>Prime cost shows up once there are sales, purchases and payroll.</Empty>}
        </div>
      </div>

      <div className="grid g3">
        <div className="card">
          <div className="card-head"><h3>Running low</h3><Link className="small" to="/suppliers">Order lists →</Link></div>
          {data.below_par.length === 0 ? <p className="muted">{s.items_with_par ? "Everything with a par level is stocked." : "Set par levels on items to see what's running low."}</p> : (
            <table className="t"><tbody>
              {data.below_par.map((i: any) => (
                <tr key={i.id} className="click" onClick={() => nav(`/inventory/${i.id}`)}>
                  <td>{i.name}<div className="muted small">{i.supplier_name ?? "No supplier"}</div></td>
                  <td className="right num nowrap">{qty(i.on_hand)} / {qty(i.par_level)} {i.base_unit}</td>
                </tr>))}
            </tbody></table>)}
        </div>
        <div className="card">
          <div className="card-head"><h3>On the way</h3><Link className="small" to="/deliveries">Deliveries →</Link></div>
          {incoming.length === 0 ? <p className="muted">Nothing on the way.</p> : (
            <table className="t"><tbody>
              {incoming.map((x) => {
                const late = x.when && x.when < today;
                return (
                  <tr key={x.key} className="click" onClick={() => nav("/deliveries")}>
                    <td><span className="row" style={{ gap: 8, flexWrap: "nowrap" }}><Icon name={x.icon} /> <span>{x.title}<div className="muted small">{x.sub}</div></span></span></td>
                    <td className="right nowrap small">{!x.when ? <span className="muted">no date</span> : late ? <span className="badge bad">late</span>
                      : x.when === today ? <span className="badge orange">today</span> : x.when === addDaysISO(today, 1) ? "tomorrow" : shortDate(x.when)}</td>
                  </tr>
                );
              })}
            </tbody></table>)}
        </div>
        <div className="card">
          <div className="card-head"><h3>Price changes</h3><span className="muted small">last 45 days</span></div>
          {data.price_moves.length === 0 ? <p className="muted">No price changes over 5% lately.</p> : (
            <table className="t"><tbody>
              {data.price_moves.map((m: any) => (
                <tr key={m.id} className="click" onClick={() => nav(`/inventory/${m.id}`)}>
                  <td>{m.name}<div className="muted small">{unitMoney(m.before)} → {unitMoney(m.now)} / {m.base_unit}</div></td>
                  <td className="right"><span className={`badge ${m.change > 0 ? "bad" : "good"}`}>{m.change > 0 ? "▲ up" : "▼ down"} {pct(Math.abs(m.change))}</span></td>
                </tr>))}
            </tbody></table>)}
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>Menu cost check</h3><Link className="small" to="/recipes">Menu & recipe costs →</Link></div>
        <p className="muted small" style={{ marginTop: 0 }}>{data.menu_costing.costed} of {data.menu_costing.total} menu items are fully costed. Highest cost % first — these are the ones to watch when prices move.</p>
        {data.menu_costing.highest.length > 0 && (
          <div className="table-wrap"><table className="t"><thead><tr><th>Item</th><th>Size</th><th className="right">Cost</th><th className="right">Price</th><th className="right">Cost %</th></tr></thead><tbody>
            {data.menu_costing.highest.map((m: any) => (
              <tr key={m.id} className="click" onClick={() => nav(`/recipes/${m.id}`)}>
                <td>{m.name}</td><td className="muted">{m.headline_serving ?? "—"}</td><td className="right num">{money(m.cost_per_portion)}</td>
                <td className="right num">{money(m.headline_price ?? m.menu_price)}</td><td className="right"><CostPct value={m.cost_pct} /></td>
              </tr>))}
          </tbody></table></div>)}
      </div>
    </div>
  );
}
