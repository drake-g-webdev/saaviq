import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, useAct, useGet, type Supplier } from "../api";
import { PageHead, Loading, Field, ErrorNote, KindBadge, confirmDelete } from "../components/ui";
import ItemForm, { UnitSelect } from "../components/ItemForm";
import PriceChart from "../components/PriceChart";
import Icon from "../components/Icon";
import { compatibleUnits, fromBase, toBase } from "../../../shared/units";
import { date, money, qty, todayISO, unitMoney } from "../fmt";

const SOURCE_LINK: Record<string, (id: number) => string> = { receipt: (id) => `/receipts/${id}`, order: (id) => `/orders/${id}` };

export default function ItemDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: item, isLoading } = useGet<any>(`/items/${id}`);
  const suppliers = useGet<Supplier[]>("/suppliers");
  const [editing, setEditing] = useState(false);
  const [p, setP] = useState({ qty: "1", unit: "", total: "", shipping: "", supplier_id: "", observed_at: todayISO() });
  const addPrice = useAct(() => api(`/items/${id}/prices`, { body: { ...p, unit: p.unit || item.order_unit || item.base_unit } }), () => setP((x) => ({ ...x, total: "", shipping: "" })));
  const delPrice = useAct((pid: number) => api(`/items/${id}/prices/${pid}`, { method: "DELETE" }));
  const del = useAct(() => api(`/items/${id}`, { method: "DELETE" }), () => nav("/inventory"));
  if (isLoading || !item) return <Loading />;

  const units = compatibleUnits(item.base_unit, item.custom_units);
  const perOrderUnit = item.order_unit && item.price_per_base !== null ? item.price_per_base / (fromBase(1, item.order_unit, item.base_unit, item.custom_units) ?? 1) : null;
  // Shipping folded into the current price (price_per_base already includes it)
  const shipPerBase = item.price_per_base !== null && item.product_per_base !== null ? Math.max(0, item.price_per_base - item.product_per_base) : 0;
  const showUnit = item.order_unit || item.base_unit;
  const inShowUnit = (perBase: number) => perBase * (toBase(1, showUnit, item.base_unit, item.custom_units) ?? 1);
  // Usual shipping, for the "record a price" preview
  const usualPerBase = item.ship_cost !== null && item.ship_unit ? Number(item.ship_cost) / (toBase(1, item.ship_unit, item.base_unit, item.custom_units) ?? Infinity) : null;
  const pQtyBase = Number(p.qty) > 0 ? toBase(Number(p.qty), p.unit || item.order_unit || item.base_unit, item.base_unit, item.custom_units) : null;
  const pShip = p.shipping !== "" ? Number(p.shipping) : usualPerBase !== null && pQtyBase ? usualPerBase * pQtyBase : 0;
  const preview = p.total && Number(p.qty) > 0 ? (Number(p.total) + pShip) / Number(p.qty) : null;

  return (
    <div className="stack">
      <PageHead title={item.name} sub={<><KindBadge kind={item.kind} /> &nbsp;{item.category} · {item.supplier_name ?? "no supplier"}{item.supplier_sku ? ` · SKU ${item.supplier_sku}` : ""}</>}>
        <Link className="btn secondary" to="/inventory"><Icon name="back" size={16} /> Inventory</Link>
        <button className="btn" onClick={() => setEditing(true)}>Edit</button>
      </PageHead>

      <div className="grid g4">
        <div className="card stat hero"><div className="label">{shipPerBase > 0 ? "True cost (with shipping)" : "Current price"}</div>
          <div className="value num">{unitMoney(item.price_per_base)}<span style={{ fontSize: 16 }}> /{item.base_unit}</span></div>
          <div className="delta">{shipPerBase > 0
            ? `${money(inShowUnit(item.product_per_base))} + ${money(inShowUnit(shipPerBase))} ${item.shipping_estimated ? "est. " : ""}shipping per ${showUnit.replace(/_/g, " ")}`
            : perOrderUnit !== null ? `${money(perOrderUnit)} per ${item.order_unit}` : item.price_date ? `since ${date(item.price_date)}` : "No price recorded"}</div>
          {item.usable_pct !== null && Number(item.usable_pct) < 100 && item.price_per_base !== null && <div className="delta">
            {unitMoney(item.price_per_base / (Number(item.usable_pct) / 100))}/{item.base_unit} usable · {qty(Number(item.usable_pct))}% usable</div>}</div>
        <div className="card stat"><div className="label">On hand</div><div className="value num">{qty(item.on_hand)} <span style={{ fontSize: 16 }}>{item.base_unit}</span></div>
          <div className="delta">Par {item.par_level === null ? "not set" : `${qty(item.par_level)} ${item.base_unit}`}</div></div>
        <div className="card stat"><div className="label">Value on hand</div><div className="value num">{money((item.price_per_base ?? 0) * item.on_hand)}</div></div>
        <div className="card stat"><div className="label">Custom units</div>
          <div className="delta" style={{ fontSize: 14, color: "var(--ink)" }}>{item.custom_units.length ? item.custom_units.map((c: any) => `1 ${c.name} = ${qty(c.qty_in_base, 4)} ${item.base_unit}`).join(" · ") : "None"}</div></div>
      </div>

      <div className="grid g2">
        <div className="card">
          <h3>Record a price</h3>
          <p className="muted small" style={{ marginTop: 0 }}>Receipts and received orders do this automatically. Use this for quotes or invoices. Shipping is added to the unit cost.</p>
          <div className="form-grid">
            <Field label="Paid"><input type="number" step="0.01" placeholder="$" value={p.total} onChange={(e) => setP({ ...p, total: e.target.value })} /></Field>
            <Field label="Shipping paid" hint={p.shipping === "" && usualPerBase !== null ? `Blank uses the usual ${money(Number(item.ship_cost))} per ${String(item.ship_unit).replace(/_/g, " ")}` : "Leave blank if none"}>
              <input type="number" step="0.01" min="0" placeholder="$" value={p.shipping} onChange={(e) => setP({ ...p, shipping: e.target.value })} /></Field>
            <Field label="For"><input type="number" step="any" value={p.qty} onChange={(e) => setP({ ...p, qty: e.target.value })} /></Field>
            <Field label="Unit"><UnitSelect value={p.unit || item.order_unit || item.base_unit} onChange={(u) => setP({ ...p, unit: u })} units={units} /></Field>
            <Field label="Supplier"><select value={p.supplier_id} onChange={(e) => setP({ ...p, supplier_id: e.target.value })}>
              <option value="">{item.supplier_name ?? "—"}</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Field label="Date"><input type="date" value={p.observed_at} onChange={(e) => setP({ ...p, observed_at: e.target.value })} /></Field>
          </div>
          <div className="spread" style={{ marginTop: 12 }}>
            <span className="muted small">{preview !== null ? `${money(preview)} per ${(p.unit || item.order_unit || item.base_unit).replace(/_/g, " ")}${pShip > 0 ? " with shipping" : ""}` : ""}</span>
            <button className="btn" disabled={!p.total || addPrice.isPending} onClick={() => addPrice.mutate(undefined)}>Save price</button>
          </div>
          <ErrorNote error={addPrice.error} />
        </div>

        <div className="card">
          <h3>Used in</h3>
          {item.used_in_recipes.length === 0 ? <p className="muted">Not used in any recipe yet.</p> : (
            <div className="chips">{item.used_in_recipes.map((r: any) => <Link key={r.id} className="chip done" to={`/recipes/${r.id}`}>{r.name}</Link>)}</div>
          )}
          {item.notes && <><hr className="divider" /><p style={{ whiteSpace: "pre-wrap" }}>{item.notes}</p></>}
        </div>
      </div>

      <div className="card">
        <h3>Price history</h3>
        {item.prices.length >= 2 && (
          <PriceChart ariaLabel={`Price per ${item.base_unit} of ${item.name} over time`}
            points={item.prices.map((x: any) => ({ date: String(x.observed_at).slice(0, 10), value: x.price_per_base, tip: x.supplier_name ?? x.source }))}
            format={(n) => `${unitMoney(n)}/${item.base_unit}`} />
        )}
        {item.prices.length === 0 ? <p className="muted">No prices yet.</p> : (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Date</th><th>Source</th><th>Supplier</th><th className="right">Bought</th><th className="right">Paid</th><th className="right">Shipping</th><th className="right">True cost per {item.base_unit}</th><th></th></tr></thead>
            <tbody>{item.prices.map((x: any) => (
              <tr key={x.id}>
                <td className="nowrap">{date(x.observed_at)}</td>
                <td>{x.source_id && SOURCE_LINK[x.source] ? <Link to={SOURCE_LINK[x.source](x.source_id)}>{x.source} #{x.source_id}</Link> : x.source}</td>
                <td>{x.supplier_name ?? "—"}</td>
                <td className="right num">{x.qty !== null ? `${qty(x.qty, 3)} ${x.unit}` : "—"}</td>
                <td className="right num">{money(x.total)}</td>
                <td className="right num">{x.shipping === null ? <span className="muted">—</span> : <>{money(x.shipping)}{x.shipping_estimated && <span className="muted small"> est.</span>}</>}</td>
                <td className="right num"><b>{unitMoney(x.price_per_base)}</b></td>
                <td className="right">{x.source === "manual" && <button className="icon-btn" aria-label="Delete price" onClick={() => confirmDelete("this price") && delPrice.mutate(x.id)}><Icon name="x" size={16} /></button>}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>

      <div className="no-print"><button className="btn danger sm" onClick={() => confirmDelete(item.name) && del.mutate(undefined)}>Delete item</button>
        <ErrorNote error={del.error} /></div>
      {editing && <ItemForm item={item} onClose={() => setEditing(false)} />}
    </div>
  );
}
