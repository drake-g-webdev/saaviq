import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useGet, type Item } from "../api";
import Icon from "../components/Icon";
import { PageHead, Loading, Empty, KindBadge } from "../components/ui";
import ItemForm from "../components/ItemForm";
import { money, qty, unitMoney, date, pct } from "../fmt";

const TABS = [["all", "Everything"], ["ingredient", "Ingredients"], ["packaging", "Packaging"], ["supply", "Supplies"], ["low", "Below par"]] as const;

export default function Inventory() {
  const { data, isLoading } = useGet<Item[]>("/items");
  const [tab, setTab] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const nav = useNavigate();

  const rows = useMemo(() => (data ?? []).filter((i) => {
    if (tab === "low") { if (i.par_level === null || i.on_hand >= i.par_level) return false; }
    else if (tab !== "all" && i.kind !== tab) return false;
    return !search || `${i.name} ${i.category} ${i.supplier_name ?? ""}`.toLowerCase().includes(search.toLowerCase());
  }), [data, tab, search]);

  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const r of rows) {
      const k = `${r.kind[0].toUpperCase()}${r.kind.slice(1)} · ${r.category}`;
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return [...m.entries()];
  }, [rows]);

  const stockValue = (data ?? []).reduce((s, i) => s + (i.price_per_base ?? 0) * Math.max(0, i.on_hand), 0);

  return (
    <div>
      <PageHead title="Inventory" sub={<>Ingredients, packaging and supplies — each priced per a standard unit so recipes always use the latest cost. Stock on hand is worth about <b>{money(stockValue, { whole: true })}</b>.</>}>
        <Link className="btn secondary" to="/inventory/count">Take a count</Link>
        <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" size={16} /> New item</button>
      </PageHead>

      <div className="spread" style={{ marginBottom: 12 }}>
        <div className="tabs" style={{ margin: 0 }}>
          {TABS.map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        <input type="search" placeholder="Search items, categories, suppliers…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ maxWidth: 320 }} />
      </div>

      <div className="card">
        {isLoading ? <Loading /> : rows.length === 0 ? (
          <Empty action={<button className="btn" onClick={() => setAdding(true)}>Add your first item</button>}>
            {data?.length ? "Nothing matches." : "No inventory items yet. Add ingredients and packaging, or scan a receipt to create them."}
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="t">
              <thead><tr>
                <th>Item</th><th>Type</th><th>Supplier</th><th className="right">Price / unit</th><th className="right">Change</th>
                <th className="right">On hand</th><th className="right">Par</th><th>Last priced</th>
              </tr></thead>
              <tbody>
                {groups.map(([g, items]) => [
                  <tr key={g} className="group"><td colSpan={8}>{g}</td></tr>,
                  ...items.map((i) => {
                    const ch = i.price_per_base && i.prev_price_per_base ? (i.price_per_base - i.prev_price_per_base) / i.prev_price_per_base : null;
                    const low = i.par_level !== null && i.on_hand < i.par_level;
                    return (
                      <tr key={i.id} className="click" onClick={() => nav(`/inventory/${i.id}`)}>
                        <td>{i.name}{!i.active && <span className="badge" style={{ marginLeft: 6 }}>inactive</span>}
                          {i.used_in > 0 && <div className="muted small">in {i.used_in} recipe line{i.used_in > 1 ? "s" : ""}</div>}</td>
                        <td><KindBadge kind={i.kind} /></td>
                        <td>{i.supplier_name ?? <span className="muted">—</span>}</td>
                        <td className="right num nowrap">{i.price_per_base === null ? <span className="badge warn">no price</span> : <>{unitMoney(i.price_per_base)}<span className="muted"> /{i.base_unit}</span>
                          {i.product_per_base !== null && i.price_per_base - i.product_per_base > 0.0000001 && <div className="muted small">incl. shipping</div>}
                          {i.usable_pct !== null && Number(i.usable_pct) < 100 && <div className="muted small">{+Number(i.usable_pct)}% usable</div>}</>}</td>
                        <td className="right">{ch === null || Math.abs(ch) < 0.005 ? <span className="muted">—</span> :
                          <span className={`badge ${ch > 0 ? "bad" : "good"}`}>{ch > 0 ? "▲" : "▼"} {pct(Math.abs(ch))}</span>}</td>
                        <td className="right num nowrap">{low && <span className="badge bad" style={{ marginRight: 6 }}>low</span>}{qty(i.on_hand)} {i.base_unit}</td>
                        <td className="right num muted nowrap">{i.par_level === null ? "—" : `${qty(i.par_level)} ${i.base_unit}`}</td>
                        <td className="muted small nowrap">{i.price_date ? `${date(i.price_date)} · ${i.price_source}` : "—"}</td>
                      </tr>
                    );
                  }),
                ])}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {adding && <ItemForm onClose={() => setAdding(false)} onSaved={(it) => nav(`/inventory/${it.id}`)} />}
    </div>
  );
}
