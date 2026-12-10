import { useState } from "react";
import { Link } from "react-router-dom";
import type { Item, RecipeSummary } from "../api";
import { Modal, KindBadge } from "./ui";
import { UnitSelect } from "./ItemForm";
import Icon from "./Icon";
import { compatibleUnits, recipeUnits } from "../../../shared/units";
import { api } from "../api";
import { money, unitMoney } from "../fmt";

export interface Line { item_id: number | null; sub_recipe_id: number | null; qty: string; unit: string; note: string }

export const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, "");
export function matches(component: string, name: string) {
  const c = norm(component), n = norm(name);
  if (!c) return false;
  if (n.includes(c) || c.includes(n)) return true;
  const words = c.split(" ").filter((w) => w.length > 3);
  return words.length > 0 && words.every((w) => n.includes(w.replace(/s$/, "")));
}

export function unitsForSub(r: RecipeSummary | undefined) {
  if (!r) return ["batch"];
  return recipeUnits(r.yield_unit, r);
}

export function defaultUnit(c: { item_id?: number; sub_recipe_id?: number }, items: Map<number, Item>, recipes: Map<number, RecipeSummary>) {
  if (c.item_id) return items.get(c.item_id)?.base_unit ?? "each";
  const r = recipes.get(c.sub_recipe_id!);
  return r?.piece_qty && r.piece_unit ? r.piece_name || "piece" : r?.yield_unit ?? "batch";
}

/**
 * "1 tbsp = __ oz": teach an item how a kitchen measure converts to the unit it's priced in,
 * right from the recipe line (e.g. spices bought by weight but measured by the spoon).
 */
function UnitFix({ item, unit, onDone }: { item: Item; unit: string; onDone?: () => void }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const base = item.base_unit.replace(/_/g, " ");
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await api(`/items/${item.id}`, { method: "PUT", body: { ...item, custom_units: [...item.custom_units.filter((c) => c.name !== unit), { name: unit, qty_in_base: Number(v) }] } });
      onDone?.();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="small" style={{ marginTop: 4, textAlign: "right" }}>
      <div className="muted" style={{ whiteSpace: "normal" }}>{item.name} is priced per {base}. How much is 1 {unit.replace(/_/g, " ")}?</div>
      <div className="row" style={{ justifyContent: "flex-end", gap: 4, flexWrap: "nowrap", marginTop: 2 }}>
        <span className="nowrap">1 {unit.replace(/_/g, " ")} =</span>
        <input type="number" step="any" min="0" value={v} onChange={(e) => setV(e.target.value)} style={{ width: 70 }} aria-label={`${base} per ${unit}`}
          title="Weigh one level spoonful on the kitchen scale once" />
        <span>{base}</span>
        <button className="btn sm secondary" disabled={!(Number(v) > 0) || busy} onClick={save}>Save</button>
      </div>
      {err && <div style={{ color: "var(--bad)" }}>{err}</div>}
    </div>
  );
}

/** Editable list of recipe components. `costed` holds the server's costing for the same rows (by index). */
export function LinesTable({ lines, onChange, items, recipes, costed, showNote = true, onUnitAdded }: {
  lines: Line[]; onChange: (ls: Line[]) => void; items: Map<number, Item>; recipes: Map<number, RecipeSummary>;
  costed?: any[] | null; showNote?: boolean;
  /** Called after a unit conversion was added to an item from a line (so costs can refresh). */
  onUnitAdded?: () => void;
}) {
  const setLine = (i: number, patch: Partial<Line>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="table-wrap"><table className="t">
      <thead><tr><th>Component</th><th>Type</th><th style={{ width: 96 }}>Qty</th><th style={{ width: 110 }}>Unit</th>{showNote && <th>Note</th>}<th className="right">Cost</th><th>Price from</th><th></th></tr></thead>
      <tbody>{lines.map((l, i) => {
        const it = l.item_id ? items.get(l.item_id) : undefined;
        const sub = l.sub_recipe_id ? recipes.get(l.sub_recipe_id) : undefined;
        const c = costed?.[i];
        return (
          <tr key={i}>
            <td>{it ? <Link to={`/inventory/${it.id}`}>{it.name}</Link> : sub ? <Link to={`/recipes/${sub.id}`}>{sub.name}</Link> : "?"}</td>
            <td><KindBadge kind={it ? it.kind : sub?.kind === "menu" ? "menu item" : "recipe"} /></td>
            <td><input type="number" step="any" min="0" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} placeholder="qty" aria-label="Quantity" /></td>
            <td>{it ? <UnitSelect value={l.unit} units={compatibleUnits(it.base_unit, it.custom_units)} onChange={(u) => setLine(i, { unit: u })} />
              : <UnitSelect value={l.unit} units={unitsForSub(sub)} onChange={(u) => setLine(i, { unit: u })} />}</td>
            {showNote && <td><input type="text" value={l.note} onChange={(e) => setLine(i, { note: e.target.value })} placeholder="sliced, toasted…" /></td>}
            <td className="right num nowrap">{!c ? <span className="muted">…</span> : c.issue
              ? <span className="badge warn" title={c.issue}><Icon name="alert" size={12} /> {c.cost === null ? "?" : money(c.cost)}</span> : money(c.cost)}
              {c?.issue && !(it && c.cost === null && /^Can't convert/.test(c.issue)) && <div className="small" style={{ color: "var(--warn)", whiteSpace: "normal", maxWidth: 190, textAlign: "right" }}>{c.issue}</div>}
              {it && c?.cost === null && /^Can't convert/.test(c.issue ?? "") && <UnitFix item={it} unit={l.unit} onDone={onUnitAdded} />}</td>
            <td className="small muted nowrap">{it ? <>{it.supplier_name ?? "no supplier"}<br />{it.price_per_base !== null ? `${unitMoney(it.price_per_base)}/${it.base_unit}` : "no price yet"}
              {it.usable_pct !== null && Number(it.usable_pct) < 100 && <><br /><span title={c?.bought_qty_base ? `Buy about ${+Number(c.bought_qty_base).toFixed(3)} ${it.base_unit} to end up with this much` : undefined}>{+Number(it.usable_pct)}% usable</span></>}</>
              : sub ? `${money(sub.recipe_cost_per_portion ?? sub.cost_per_portion)}/${sub.yield_unit}` : ""}</td>
            <td><button className="icon-btn" aria-label="Remove" onClick={() => onChange(lines.filter((_, j) => j !== i))}><Icon name="x" size={16} /></button></td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

/** Search dialog for adding an ingredient, packaging item, prep recipe or (for combos) another menu item. */
export function ComponentPicker({ initial, items, recipes, onPick, onClose, onCreateItem, onCreatePrep, kindFirst, allowMenu }: {
  initial: string; items: Item[]; recipes: RecipeSummary[];
  onPick: (c: { item_id?: number; sub_recipe_id?: number }) => void; onClose: () => void;
  onCreateItem?: (name: string, kind: string) => void; onCreatePrep?: (name: string) => Promise<void>;
  kindFirst?: "packaging"; allowMenu?: boolean;
}) {
  const [s, setS] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const term = s.trim();
  const hit = (name: string) => !term || matches(term, name) || norm(name).includes(norm(term));
  const preps = recipes.filter((r) => (r.kind === "prep" || allowMenu) && hit(r.name));
  const its = items.filter((i) => i.active && hit(`${i.name} ${i.category} ${i.kind}`))
    .sort((a, b) => kindFirst ? Number(b.kind === kindFirst) - Number(a.kind === kindFirst) : 0);
  const cap = term ? term[0].toUpperCase() + term.slice(1) : "";
  return (
    <Modal title="Add a component" onClose={onClose} wide>
      <input type="search" autoFocus value={s} onChange={(e) => setS(e.target.value)} placeholder="Search ingredients, packaging, prep recipes…" />
      <div className="grid g2" style={{ marginTop: 14 }}>
        <div>
          <h3>Inventory items</h3>
          {its.length === 0 && <p className="muted small">None match{term ? ` “${term}”` : ""}.</p>}
          <div className="chips" style={{ maxHeight: 300, overflowY: "auto" }}>{its.slice(0, 80).map((i) => (
            <button key={i.id} className="chip" onClick={() => onPick({ item_id: i.id })}>{i.name} <span className="muted">· {i.kind === "packaging" ? "packaging · " : ""}{i.price_per_base === null ? "no price" : `${unitMoney(i.price_per_base)}/${i.base_unit}`}</span></button>))}</div>
          {term && onCreateItem && <div className="row" style={{ marginTop: 10 }}>
            <button className="btn sm secondary" onClick={() => onCreateItem(cap, "ingredient")}><Icon name="plus" size={14} /> New ingredient “{cap}”</button>
            <button className="btn sm secondary" onClick={() => onCreateItem(cap, "packaging")}><Icon name="plus" size={14} /> New packaging</button>
          </div>}
        </div>
        <div>
          <h3>{allowMenu ? "Prep recipes & menu items" : "Prep & sub-recipes"}</h3>
          <p className="muted small" style={{ marginTop: -4 }}>Anything made in-house — bun, slop, mayo, pickles, ice cream bases.</p>
          {preps.length === 0 && <p className="muted small">None match.</p>}
          <div className="chips">{preps.map((r) => <button key={r.id} className="chip" onClick={() => onPick({ sub_recipe_id: r.id })}>{r.name} <span className="muted">· {r.kind === "menu" ? "menu · " : ""}{money(r.recipe_cost_per_portion ?? r.cost_per_portion)}/{r.yield_unit}</span></button>)}</div>
          {term && onCreatePrep && <button className="btn sm secondary" style={{ marginTop: 10 }} onClick={() => onCreatePrep(cap).catch((e: any) => setErr(e.message))}><Icon name="plus" size={14} /> New prep recipe “{cap}”</button>}
        </div>
      </div>
      {err && <div className="alert bad">{err}</div>}
    </Modal>
  );
}
