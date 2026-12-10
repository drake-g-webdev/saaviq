import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, useAct, useGet } from "../api";
import { PageHead, Loading, Empty, ErrorNote, KindBadge } from "../components/ui";
import Icon from "../components/Icon";
import { DAYS, money, qty, todayISO, date } from "../fmt";

/** Order quantity that tops an item back up to par, rounded up to whole order units. */
function suggest(l: any, onHand: number) {
  if (l.par_level === null) return 0;
  const need = Math.max(0, l.par_level - onHand);
  const inUnit = l.per_order_unit ? need * l.per_order_unit : need;
  return need > 0 ? Math.ceil(inUnit - 1e-9) : 0;
}

export default function OrderList() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, isLoading } = useGet<any>(`/suppliers/${id}/order-list`);
  const [q, setQ] = useState<Record<number, string>>({});
  const [counted, setCounted] = useState<Record<number, string>>({}); // on-hand counts typed on this screen
  const [touched, setTouched] = useState<Set<number>>(new Set()); // order qtys typed by hand
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    if (data) setQ(Object.fromEntries(data.lines.map((l: any) => [l.item_id, String(l.suggested_qty)])));
  }, [data]);

  const create = useAct(async () => {
    const counts = Object.entries(counted).filter(([, v]) => v !== "").map(([k, v]) => ({ item_id: Number(k), qty_base: Number(v) }));
    if (counts.length) await api("/items/on-hand", { body: { lines: counts } });
    return api<any>("/orders", {
      body: {
        supplier_id: Number(id), status: "draft",
        lines: data.lines.filter((l: any) => Number(q[l.item_id]) > 0)
          .map((l: any) => ({ item_id: l.item_id, qty: Number(q[l.item_id]), unit: l.order_unit, unit_price: l.est_unit_price })),
      },
    });
  }, (o) => nav(`/orders/${o.id}`));

  if (isLoading || !data) return <Loading />;
  const s = data.supplier;
  const lines = data.lines.filter((l: any) => showAll || l.suggested_qty > 0 || Number(q[l.item_id]) > 0 || counted[l.item_id] !== undefined);
  const total = data.lines.reduce((sum: number, l: any) => sum + (l.est_unit_price ?? 0) * (Number(q[l.item_id]) || 0), 0);
  const count = data.lines.filter((l: any) => Number(q[l.item_id]) > 0).length;
  const nCounted = Object.values(counted).filter((v) => v !== "").length;

  function setCount(l: any, v: string) {
    setCounted({ ...counted, [l.item_id]: v });
    if (!touched.has(l.item_id)) setQ((p) => ({ ...p, [l.item_id]: String(suggest(l, v === "" ? l.on_hand : Number(v))) }));
  }

  return (
    <div className="stack">
      <div>
        <Link className="crumb no-print" to="/suppliers"><Icon name="back" size={14} /> Weekly order lists</Link>
        <PageHead title={`${s.name} order`} sub={<>Week of {date(todayISO())}{s.order_days.length ? ` · orders go in ${s.order_days.map((d: number) => DAYS[d]).join(" & ")}` : ""}.
          Walk the shelf and type what's there in <b>On hand now</b> — the order amount tops each item back up to par, rounded up to its order unit.</>}>
          <button className="btn secondary" onClick={() => window.print()}><Icon name="print" size={16} /> Print</button>
          <button className="btn" disabled={!count || create.isPending} onClick={() => create.mutate(undefined)}>{create.isPending ? "Creating…" : `Create order (${count})`}</button>
        </PageHead>
      </div>
      <div className="card">
        <div className="spread no-print" style={{ marginBottom: 10 }}>
          <label className="field inline"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show every item from this supplier</label>
          <div className="row">
            {nCounted > 0 && <span className="badge info">{nCounted} counted — on-hand updates when you create the order</span>}
            {s.min_order && <span className={`badge ${total >= s.min_order ? "good" : "warn"}`}>{total >= s.min_order ? "✓" : "Below"} {money(s.min_order)} minimum</span>}
          </div>
        </div>
        {lines.length === 0 ? <Empty action={<button className="btn secondary sm" onClick={() => setShowAll(true)}>Show every item</button>}>Nothing is below par for {s.name}.</Empty> : (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Item</th><th>Type</th><th>SKU</th><th className="right">Last on hand</th><th style={{ width: 120 }}>On hand now</th><th className="right">Par</th><th style={{ width: 100 }}>Order</th><th>Unit</th><th className="right">Est. each</th><th className="right">Est. total</th></tr></thead>
            <tbody>{lines.map((l: any) => (
              <tr key={l.item_id}>
                <td>{l.name}</td><td><KindBadge kind={l.kind} /></td><td className="muted small">{l.supplier_sku ?? ""}</td>
                <td className="right num muted nowrap">{qty(l.on_hand)} {l.base_unit}</td>
                <td><div className="row" style={{ flexWrap: "nowrap", gap: 4 }}>
                  <input type="number" min="0" step="any" value={counted[l.item_id] ?? ""} placeholder="count" aria-label={`${l.name} on hand`} onChange={(e) => setCount(l, e.target.value)} />
                  <span className="small muted">{l.base_unit}</span></div></td>
                <td className="right num muted nowrap">{l.par_level === null ? <span className="badge warn">no par</span> : `${qty(l.par_level)} ${l.base_unit}`}</td>
                <td><input type="number" min="0" step="any" value={q[l.item_id] ?? ""} aria-label={`${l.name} order quantity`}
                  onChange={(e) => { setQ({ ...q, [l.item_id]: e.target.value }); setTouched(new Set(touched).add(l.item_id)); }} /></td>
                <td>{l.order_unit}</td>
                <td className="right num">{money(l.est_unit_price)}</td>
                <td className="right num">{l.est_unit_price === null ? "—" : money(l.est_unit_price * (Number(q[l.item_id]) || 0))}</td>
              </tr>))}</tbody>
            <tfoot><tr><td colSpan={9}>Estimated total</td><td className="right num">{money(total)}</td></tr></tfoot>
          </table></div>
        )}
        <ErrorNote error={create.error} />
      </div>
    </div>
  );
}
