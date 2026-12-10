import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, useAct, useGet, type Item } from "../api";
import Icon from "../components/Icon";
import { PageHead, Loading, ErrorNote, Field, Empty } from "../components/ui";
import { UnitSelect } from "../components/ItemForm";
import { compatibleUnits, toBase } from "../../../shared/units";
import { date, money, todayISO } from "../fmt";

export default function InventoryCount() {
  const items = useGet<Item[]>("/items");
  const history = useGet<any[]>("/counts");
  const nav = useNavigate();
  const [counted, setCounted] = useState<Record<number, { qty: string; unit: string }>>({});
  const [when, setWhen] = useState(todayISO());
  const [notes, setNotes] = useState("");
  const [updateOnHand, setUpdateOnHand] = useState(true);
  const [kind, setKind] = useState("cogs");

  const list = useMemo(() => (items.data ?? []).filter((i) => i.active && (kind === "all" || (kind === "cogs" ? i.kind !== "supply" : i.kind === kind))), [items.data, kind]);
  const value = list.reduce((s, i) => {
    const c = counted[i.id];
    if (!c || c.qty === "") return s;
    const b = toBase(Number(c.qty), c.unit || i.base_unit, i.base_unit, i.custom_units);
    return s + (b ?? 0) * (i.price_per_base ?? 0);
  }, 0);
  const n = Object.values(counted).filter((c) => c.qty !== "").length;

  const save = useAct(() => api("/counts", {
    body: {
      counted_at: when, notes, update_on_hand: updateOnHand,
      lines: Object.entries(counted).filter(([, c]) => c.qty !== "").map(([id, c]) => ({ item_id: Number(id), qty: Number(c.qty), unit: c.unit || items.data!.find((i) => i.id === Number(id))!.base_unit })),
    },
  }), () => { setCounted({}); nav("/inventory"); });

  if (items.isLoading) return <Loading />;
  let lastCat = "";
  return (
    <div className="stack">
      <PageHead title="Inventory count" sub="Count what's on the shelf. Saved counts value your inventory at current prices and drive inventory-based COGS (opening + purchases − closing).">
        <Link className="btn secondary" to="/inventory"><Icon name="back" size={16} /> Inventory</Link>
      </PageHead>

      <div className="card">
        <div className="form-grid">
          <Field label="Count date"><input type="date" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
          <Field label="Show"><select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="cogs">Ingredients + packaging</option><option value="ingredient">Ingredients</option>
            <option value="packaging">Packaging</option><option value="all">Everything</option></select></Field>
          <Field label="Notes" className="wide"><input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Sunday close count" /></Field>
          <label className="field inline wide"><input type="checkbox" checked={updateOnHand} onChange={(e) => setUpdateOnHand(e.target.checked)} /> Set on-hand to these counts</label>
        </div>
      </div>

      <div className="card">
        {list.length === 0 ? <Empty>No items to count yet.</Empty> : (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Item</th><th>Storage</th><th className="right">System on hand</th><th style={{ width: 130 }}>Counted</th><th style={{ width: 120 }}>Unit</th></tr></thead>
            <tbody>
              {list.map((i) => {
                const head = i.category !== lastCat ? (lastCat = i.category) : null;
                const c = counted[i.id] ?? { qty: "", unit: i.order_unit || i.base_unit };
                return [
                  head && <tr key={`g-${i.category}-${i.id}`} className="group"><td colSpan={5}>{i.category}</td></tr>,
                  <tr key={i.id}>
                    <td>{i.name}</td><td className="muted small">{i.storage ?? ""}</td>
                    <td className="right num muted">{i.on_hand} {i.base_unit}</td>
                    <td><input type="number" step="any" inputMode="decimal" value={c.qty} onChange={(e) => setCounted({ ...counted, [i.id]: { ...c, qty: e.target.value } })} /></td>
                    <td><UnitSelect value={c.unit} units={compatibleUnits(i.base_unit, i.custom_units)} onChange={(u) => setCounted({ ...counted, [i.id]: { ...c, unit: u } })} /></td>
                  </tr>,
                ];
              })}
            </tbody>
          </table></div>
        )}
        <div className="spread" style={{ marginTop: 14 }}>
          <span>{n} item{n === 1 ? "" : "s"} counted · value <b className="num">{money(value)}</b></span>
          <button className="btn" disabled={!n || save.isPending} onClick={() => save.mutate(undefined)}>Save count</button>
        </div>
        <ErrorNote error={save.error} />
      </div>

      {history.data && history.data.length > 0 && (
        <div className="card">
          <h3>Past counts</h3>
          <table className="t"><thead><tr><th>Date</th><th>Notes</th><th className="right">Items</th><th className="right">Value</th></tr></thead>
            <tbody>{history.data.map((c) => (
              <tr key={c.id}><td>{date(c.counted_at)}</td><td>{c.notes ?? ""}</td><td className="right num">{c.line_count}</td><td className="right num">{money(c.total_value)}</td></tr>
            ))}</tbody></table>
        </div>
      )}
    </div>
  );
}
