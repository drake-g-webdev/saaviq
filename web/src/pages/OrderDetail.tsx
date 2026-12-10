import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, queryClient, useAct, useGet, type Item, type Supplier } from "../api";
import Icon from "../components/Icon";
import { PageHead, Loading, Field, ErrorNote, confirmDelete, Modal } from "../components/ui";
import { UnitSelect } from "../components/ItemForm";
import { compatibleUnits, fromBase } from "../../../shared/units";
import { money, date, todayISO } from "../fmt";
import { ORDER_BADGE } from "./Orders";
import { PackageForm } from "./Deliveries";

interface Line { id?: number; item_id: number; qty: string; unit: string; unit_price: string; received_qty?: string }

export default function OrderDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: o, isLoading } = useGet<any>(`/orders/${id}`);
  const items = useGet<Item[]>("/items");
  const suppliers = useGet<Supplier[]>("/suppliers");
  const [f, setF] = useState<any>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [receiving, setReceiving] = useState(false);
  const [rcv, setRcv] = useState<Record<number, { qty: string; price: string }>>({});
  const [rcvDate, setRcvDate] = useState(todayISO());
  const [rcvShip, setRcvShip] = useState("");
  const [addPkg, setAddPkg] = useState(false);
  const [pick, setPick] = useState("");
  const [params, setParams] = useSearchParams();
  // Arriving from Deliveries with ?receive=1 opens the receive form straight away.
  useEffect(() => {
    if (o && params.get("receive") && o.status !== "received" && o.status !== "cancelled") { setReceiving(true); setParams({}, { replace: true }); }
  }, [o, params, setParams]);

  useEffect(() => {
    if (!o) return;
    setF({ supplier_id: o.supplier_id ?? "", status: o.status, order_date: o.order_date, expected_date: o.expected_date ?? "", notes: o.notes ?? "",
      shipping: o.shipping === null ? "" : String(o.shipping) });
    setRcvShip(o.shipping === null ? "" : String(o.shipping));
    setLines(o.lines.map((l: any) => ({ id: l.id, item_id: l.item_id, qty: String(l.qty), unit: l.unit, unit_price: l.unit_price === null ? "" : String(l.unit_price) })));
    setRcv(Object.fromEntries(o.lines.map((l: any) => [l.id, { qty: String(l.qty), price: l.unit_price === null ? "" : String(l.unit_price) }])));
  }, [o]);

  const save = useAct((status?: string) => api(`/orders/${id}`, { method: "PUT", body: { ...f, status: status ?? f.status, lines: lines.map((l) => ({ ...l, qty: Number(l.qty), unit_price: l.unit_price })) } }));
  const receive = useAct(() => api(`/orders/${id}/receive`, {
    body: { received_at: rcvDate, shipping: rcvShip, lines: Object.entries(rcv).map(([lid, v]) => ({ id: Number(lid), received_qty: Number(v.qty), unit_price: v.price })) },
  }), () => setReceiving(false));
  const del = useAct(() => api(`/orders/${id}`, { method: "DELETE" }), () => nav("/orders"));

  if (isLoading || !o || !f) return <Loading />;
  const locked = o.status === "received" || o.status === "cancelled";
  const itemMap = new Map((items.data ?? []).map((i) => [i.id, i]));
  const subtotal = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_price) || 0), 0);
  const total = subtotal + (Number(f.shipping) || 0);
  const pickable = (items.data ?? []).filter((i) => i.active && !lines.some((l) => l.item_id === i.id))
    .sort((a, b) => Number(b.supplier_id === Number(f.supplier_id)) - Number(a.supplier_id === Number(f.supplier_id)) || a.name.localeCompare(b.name));

  function addLine(itemId: number) {
    const it = itemMap.get(itemId)!;
    const unit = it.order_unit || it.base_unit;
    const per = fromBase(1, unit, it.base_unit, it.custom_units);
    const price = it.price_per_base !== null && per ? (it.price_per_base / per).toFixed(2) : "";
    setLines([...lines, { item_id: itemId, qty: "1", unit, unit_price: price }]);
  }

  return (
    <div className="stack">
      <PageHead title={`Order #${o.id}`} sub={<><span className={`badge ${ORDER_BADGE[o.status]}`}>{o.status}</span> &nbsp;{o.supplier_name ?? "No supplier"} · ordered {date(o.order_date)}{o.received_at ? ` · received ${date(o.received_at)}` : ""}</>}>
        <Link className="btn secondary" to="/orders">Orders</Link>
        <button className="btn secondary" onClick={() => window.print()}>Print</button>
        {!locked && <button className="btn secondary" onClick={() => save.mutate(undefined)} disabled={save.isPending}>Save</button>}
        {o.status === "draft" && <button className="btn dark" onClick={() => save.mutate("placed")}>Mark placed</button>}
        {!locked && <button className="btn" onClick={async () => {
          // Saving rewrites the lines, so wait for fresh line ids before opening the receive form.
          await save.mutateAsync(undefined);
          await queryClient.refetchQueries({ queryKey: [`/orders/${id}`] });
          setReceiving(true);
        }}>Receive…</button>}
      </PageHead>
      <ErrorNote error={save.error} />

      <div className="card">
        <div className="form-grid">
          <Field label="Supplier"><select disabled={locked} value={f.supplier_id} onChange={(e) => setF({ ...f, supplier_id: e.target.value })}>
            <option value="">—</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label="Order date"><input type="date" disabled={locked} value={f.order_date} onChange={(e) => setF({ ...f, order_date: e.target.value })} /></Field>
          <Field label="Expected"><input type="date" disabled={locked} value={f.expected_date} onChange={(e) => setF({ ...f, expected_date: e.target.value })} /></Field>
          <Field label="Status"><select disabled={locked} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="draft">draft</option><option value="placed">placed</option><option value="cancelled">cancelled</option>
            {o.status === "received" && <option value="received">received</option>}</select></Field>
          <Field label="Shipping ($)" hint="Split across the items by cost and added to their true unit cost. Blank uses each item's usual shipping.">
            <input type="number" step="0.01" min="0" disabled={locked} value={f.shipping} placeholder="0.00" onChange={(e) => setF({ ...f, shipping: e.target.value })} /></Field>
          <Field label="Notes" className="wide"><input type="text" disabled={locked} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
      </div>

      <div className="card">
        <div className="table-wrap"><table className="t">
          <thead><tr><th>Item</th><th style={{ width: 100 }}>Qty</th><th style={{ width: 120 }}>Unit</th><th style={{ width: 120 }}>Price / unit</th><th className="right">Line</th>{o.status === "received" && <th className="right">Received</th>}<th></th></tr></thead>
          <tbody>
            {lines.map((l, i) => {
              const it = itemMap.get(l.item_id);
              const set = (k: keyof Line, v: string) => setLines(lines.map((x, j) => j === i ? { ...x, [k]: v } : x));
              const orig = o.lines.find((x: any) => x.id === l.id);
              return (
                <tr key={i}>
                  <td>{it?.name ?? orig?.name}<div className="muted small">{it?.supplier_sku ?? ""}</div></td>
                  <td><input type="number" step="any" disabled={locked} value={l.qty} onChange={(e) => set("qty", e.target.value)} /></td>
                  <td>{it ? <UnitSelect value={l.unit} units={compatibleUnits(it.base_unit, it.custom_units)} onChange={(u) => set("unit", u)} /> : l.unit}</td>
                  <td><input type="number" step="0.01" disabled={locked} value={l.unit_price} onChange={(e) => set("unit_price", e.target.value)} /></td>
                  <td className="right num">{money((Number(l.qty) || 0) * (Number(l.unit_price) || 0))}</td>
                  {o.status === "received" && <td className="right num">{orig?.received_qty ?? "—"}</td>}
                  <td>{!locked && <button className="icon-btn" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            {Number(f.shipping) > 0 && <>
              <tr><td colSpan={4}>Items</td><td className="right num">{money(subtotal)}</td><td colSpan={2}></td></tr>
              <tr><td colSpan={4}>Shipping</td><td className="right num">{money(Number(f.shipping))}</td><td colSpan={2}></td></tr></>}
            <tr><td colSpan={4}>Total</td><td className="right num">{money(total)}</td><td colSpan={2}></td></tr>
          </tfoot>
        </table></div>
        {!locked && (
          <div className="row no-print" style={{ marginTop: 12 }}>
            <select value={pick} onChange={(e) => { if (e.target.value) addLine(Number(e.target.value)); setPick(""); }} style={{ maxWidth: 360 }}>
              <option value="">+ Add an item…</option>
              {pickable.map((i) => <option key={i.id} value={i.id}>{i.name}{i.supplier_name ? ` (${i.supplier_name})` : ""}</option>)}
            </select>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head"><h3>Packages for this order</h3><button className="btn sm" onClick={() => setAddPkg(true)}><Icon name="plus" size={16} /> Add tracking</button></div>
        {o.packages.length === 0 ? <p className="muted">No tracking numbers yet.</p> : (
          <table className="t"><tbody>{o.packages.map((p: any) => (
            <tr key={p.id}><td>{p.description}</td><td>{p.carrier} · <span className="num">{p.tracking_number}</span></td><td><span className="badge info">{p.status.replace(/_/g, " ")}</span></td></tr>
          ))}</tbody></table>
        )}
      </div>

      {o.status !== "received" && <div className="no-print"><button className="btn danger sm" onClick={() => confirmDelete(`order #${o.id}`) && del.mutate(undefined)}>Delete order</button><ErrorNote error={del.error} /></div>}

      {receiving && (
        <Modal title={`Receive order #${o.id}`} wide onClose={() => setReceiving(false)} footer={<>
          <button className="btn secondary" onClick={() => setReceiving(false)}>Cancel</button>
          <button className="btn" disabled={receive.isPending} onClick={() => receive.mutate(undefined)}>Receive & update stock</button></>}>
          <p className="muted" style={{ marginTop: 0 }}>Confirm what actually arrived and what it cost. This adds stock, records new prices, and marks linked packages delivered.</p>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <Field label="Received on"><input type="date" value={rcvDate} onChange={(e) => setRcvDate(e.target.value)} style={{ maxWidth: 200 }} /></Field>
            <Field label="Shipping charged ($)" hint="From the invoice. Blank uses each item's usual shipping.">
              <input type="number" step="0.01" min="0" value={rcvShip} placeholder="0.00" onChange={(e) => setRcvShip(e.target.value)} style={{ maxWidth: 160 }} /></Field>
          </div>
          <table className="t" style={{ marginTop: 12 }}>
            <thead><tr><th>Item</th><th>Ordered</th><th style={{ width: 110 }}>Received</th><th style={{ width: 120 }}>Price / unit</th></tr></thead>
            <tbody>{o.lines.map((l: any) => (
              <tr key={l.id}><td>{l.name}</td><td className="num">{l.qty} {l.unit}</td>
                <td><input type="number" step="any" value={rcv[l.id]?.qty ?? ""} onChange={(e) => setRcv({ ...rcv, [l.id]: { ...rcv[l.id], qty: e.target.value } })} /></td>
                <td><input type="number" step="0.01" value={rcv[l.id]?.price ?? ""} onChange={(e) => setRcv({ ...rcv, [l.id]: { ...rcv[l.id], price: e.target.value } })} /></td></tr>
            ))}</tbody>
          </table>
          <ErrorNote error={receive.error} />
        </Modal>
      )}
      {addPkg && <PackageForm initial={{ order_id: o.id, vendor: o.supplier_name ?? "", description: `Order #${o.id}${o.supplier_name ? ` — ${o.supplier_name}` : ""}` }} onClose={() => setAddPkg(false)} />}
    </div>
  );
}
