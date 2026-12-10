import { useState } from "react";
import { api, useAct, useGet, type Item, type Supplier } from "../api";
import { Modal, Field, ErrorNote } from "./ui";
import { UNITS, UNIT_CODES, compatibleUnits } from "../../../shared/units";

const blank = {
  name: "", kind: "ingredient", category: "", base_unit: "lb", custom_units: [] as { name: string; qty_in_base: number | string }[],
  supplier_id: "" as any, supplier_sku: "", order_unit: "", par_level: "" as any, on_hand: 0 as any, storage: "", notes: "", active: true,
};

export function UnitSelect({ value, onChange, units }: { value: string; onChange: (u: string) => void; units?: string[] }) {
  const list = units ?? UNIT_CODES;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {!value && <option value="">—</option>}
      {!list.includes(value) && value && <option value={value}>{value}</option>}
      {list.map((u) => <option key={u} value={u}>{u.replace(/_/g, " ")}{UNITS[u] ? "" : " (custom)"}</option>)}
    </select>
  );
}

/** Create/edit an inventory item. `initial` may carry a name/kind when creating from another screen. */
export default function ItemForm({ item, initial, onClose, onSaved }: {
  item?: Item | null; initial?: Partial<typeof blank>; onClose: () => void; onSaved?: (it: Item) => void;
}) {
  const suppliers = useGet<Supplier[]>("/suppliers");
  const [f, setF] = useState<typeof blank>(() => item ? {
    ...blank, ...item, supplier_id: item.supplier_id ?? "", supplier_sku: item.supplier_sku ?? "", order_unit: item.order_unit ?? "",
    par_level: item.par_level ?? "", storage: item.storage ?? "", notes: item.notes ?? "",
  } as any : { ...blank, ...initial });
  const set = (k: keyof typeof blank, v: any) => setF((p) => ({ ...p, [k]: v }));
  const save = useAct(async () => {
    const body = { ...f, custom_units: f.custom_units.filter((c) => c.name && Number(c.qty_in_base) > 0) };
    return item ? api<Item>(`/items/${item.id}`, { method: "PUT", body }) : api<Item>("/items", { body });
  }, (it) => { onSaved?.(it); onClose(); });

  const unitsForOrder = compatibleUnits(f.base_unit, f.custom_units.filter((c) => c.name) as any);

  return (
    <Modal title={item ? `Edit ${item.name}` : "New inventory item"} onClose={onClose} wide footer={<>
      <button className="btn secondary" onClick={onClose}>Cancel</button>
      <button className="btn" disabled={!f.name || save.isPending} onClick={() => save.mutate(undefined)}>{save.isPending ? "Saving…" : "Save item"}</button>
    </>}>
      <div className="stack">
        <div className="form-grid">
          <Field label="Name" className="wide"><input type="text" value={f.name} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
          <Field label="Type">
            <select value={f.kind} onChange={(e) => set("kind", e.target.value)}>
              <option value="ingredient">Ingredient (food cost)</option>
              <option value="packaging">Packaging (cups, clamshells, wraps…)</option>
              <option value="supply">Supply (cleaning, gloves — not COGS)</option>
            </select>
          </Field>
          <Field label="Category"><input type="text" value={f.category} placeholder="Dairy, Produce, To-go…" onChange={(e) => set("category", e.target.value)} /></Field>
          <Field label="Standard unit (prices are per this)" hint={UNITS[f.base_unit]?.label}>
            <UnitSelect value={f.base_unit} onChange={(u) => set("base_unit", u)} />
          </Field>
          <Field label="Supplier">
            <select value={f.supplier_id} onChange={(e) => set("supplier_id", e.target.value)}>
              <option value="">—</option>
              {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label="Supplier SKU / item #"><input type="text" value={f.supplier_sku} onChange={(e) => set("supplier_sku", e.target.value)} /></Field>
          <Field label="Storage"><input type="text" value={f.storage} placeholder="Walk-in, dry, freezer…" onChange={(e) => set("storage", e.target.value)} /></Field>
        </div>

        <div className="card flat">
          <h3>Custom units</h3>
          <p className="muted small" style={{ marginTop: 0 }}>
            Add pack sizes and cross-unit conversions — e.g. <b>case</b> = 24 {f.base_unit}, or for flour priced per lb, <b>cup</b> = 0.28 lb.
            Recipes, orders and receipts can then use them.
          </p>
          {f.custom_units.map((c, i) => (
            <div className="row" key={i} style={{ marginBottom: 6 }}>
              <span className="small">1</span>
              <input type="text" style={{ maxWidth: 140 }} placeholder="case" value={c.name}
                onChange={(e) => set("custom_units", f.custom_units.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
              <span className="small">=</span>
              <input type="number" step="any" style={{ maxWidth: 120 }} value={c.qty_in_base}
                onChange={(e) => set("custom_units", f.custom_units.map((x, j) => j === i ? { ...x, qty_in_base: e.target.value } : x))} />
              <span className="small">{f.base_unit}</span>
              <button className="icon-btn" onClick={() => set("custom_units", f.custom_units.filter((_, j) => j !== i))} aria-label="Remove unit">✕</button>
            </div>
          ))}
          <button className="btn ghost sm" onClick={() => set("custom_units", [...f.custom_units, { name: "", qty_in_base: "" }])}>+ Add unit</button>
        </div>

        <div className="form-grid">
          <Field label={`On hand (${f.base_unit})`}><input type="number" step="any" value={f.on_hand} onChange={(e) => set("on_hand", e.target.value)} /></Field>
          <Field label={`Par level (${f.base_unit})`} hint="Order lists top you back up to this"><input type="number" step="any" value={f.par_level} onChange={(e) => set("par_level", e.target.value)} /></Field>
          <Field label="Order in">
            <UnitSelect value={f.order_unit || f.base_unit} onChange={(u) => set("order_unit", u === f.base_unit ? "" : u)} units={unitsForOrder} />
          </Field>
          <Field label="Notes" className="wide"><textarea value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
          <label className="field inline"><input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} /> Active</label>
        </div>
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  );
}
