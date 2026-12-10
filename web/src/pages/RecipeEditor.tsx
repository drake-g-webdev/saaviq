import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, useAct, useGet, type Item, type RecipeSummary } from "../api";
import { PageHead, Loading, Field, ErrorNote, KindBadge, CostPct, confirmDelete } from "../components/ui";
import ItemForm, { UnitSelect } from "../components/ItemForm";
import Icon from "../components/Icon";
import { ComponentPicker, LinesTable, defaultUnit, matches, type Line } from "../components/Lines";
import { money, pct, qty, unitMoney, date, SECTION_LABELS, SECTION_ORDER } from "../fmt";
import { Modal } from "../components/ui";
import { convertUnits, UNITS, UNIT_CODES } from "../../../shared/units";

const SOURCE_LINK: Record<string, (id: number) => string> = { receipt: (id) => `/receipts/${id}`, order: (id) => `/orders/${id}` };
const SOURCE_LABEL: Record<string, string> = { receipt: "receipt", order: "order", manual: "entered" };

/** Split a menu description into components: "Beef patty, caramelized onions, ... homemade bun" */
function components(desc: string | null): string[] {
  if (!desc) return [];
  return desc.split(/,|\band\b|\bwith\b/i).map((s) => s.trim()).filter((s) => s.length > 1)
    .map((s) => s.replace(/ ice cream$/i, " ice cream base"));
}

export default function RecipeEditor() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: r, isLoading, refetch: refetchRecipe } = useGet<any>(`/recipes/${id}`);
  const [params] = useSearchParams();
  const fromId = Number(params.get("from")) || null;
  const [newPrep, setNewPrep] = useState<string | null>(null);
  const [bump, setBump] = useState(0);
  const items = useGet<Item[]>("/items");
  const recipes = useGet<RecipeSummary[]>("/recipes");
  const [f, setF] = useState<any>(null);
  const [lines, setLinesRaw] = useState<Line[]>([]);
  const [dirty, setDirty] = useState(false);
  const [pv, setPv] = useState<any>(null); // live costing of unsaved edits
  const [adding, setAdding] = useState<string | null>(null);
  const [newItem, setNewItem] = useState<{ name: string; kind: string } | null>(null);
  const [srcView, setSrcView] = useState<string>("auto");
  const seq = useRef(0);

  useEffect(() => {
    if (!r) return;
    setF({ name: r.name, kind: r.kind, menu_section: r.menu_section ?? "", description: r.description ?? "", tags: r.tags.join(", "),
      menu_price: r.menu_price ?? "", yield_qty: String(r.yield_qty), yield_unit: r.yield_unit, instructions: r.instructions ?? "", sort_order: r.sort_order, active: r.active,
      piece_name: r.piece_name ?? "", piece_qty: r.piece_qty ?? "", piece_unit: r.piece_unit ?? "" });
    setLinesRaw(r.lines.map((l: any) => ({ item_id: l.item_id, sub_recipe_id: l.sub_recipe_id, qty: String(l.qty), unit: l.unit, note: l.note ?? "" })));
    setDirty(false);
    setPv(null);
  }, [r]);

  // Live costs: re-cost unsaved edits on the server shortly after typing stops.
  useEffect(() => {
    if (!dirty || !f) return;
    const n = ++seq.current;
    const t = setTimeout(() => {
      api(`/recipes/${id}/preview`, { body: { menu_price: f.menu_price, yield_qty: f.yield_qty, yield_unit: f.yield_unit, kind: f.kind, menu_section: f.menu_section || null,
        piece_name: f.piece_name, piece_qty: f.piece_qty, piece_unit: f.piece_unit,
        lines: lines.map((l) => ({ ...l, qty: Number(l.qty) || 0 })) } })
        .then((x) => { if (n === seq.current) setPv(x); }).catch(() => {});
    }, 350);
    return () => clearTimeout(t);
  }, [f, lines, dirty, id, bump]);

  // Don't lose work when closing the tab with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const itemMap = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data]);
  const recipeMap = useMemo(() => new Map((recipes.data ?? []).map((x) => [x.id, x])), [recipes.data]);

  const save = useAct(() => api(`/recipes/${id}`, {
    method: "PUT",
    body: { ...f, tags: String(f.tags).split(",").map((t: string) => t.trim()).filter(Boolean), lines: lines.filter((l) => Number(l.qty) > 0).map((l) => ({ ...l, qty: Number(l.qty) })) },
  }), () => setDirty(false));
  const dup = useAct(() => api<{ id: number }>(`/recipes/${id}/duplicate`, { method: "POST" }), (x) => nav(`/recipes/${x.id}`));
  const del = useAct(() => api(`/recipes/${id}`, { method: "DELETE" }), () => nav("/recipes"));
  // After a unit conversion is added to an item: refresh items and re-cost without losing unsaved edits.
  const unitAdded = async () => { await items.refetch(); if (dirty) setBump((n) => n + 1); else await refetchRecipe(); };

  if (isLoading || !r || !f) return <Loading />;
  const c = dirty && pv ? pv : r; // the costing currently on screen
  const isMenu = f.kind === "menu";
  const set = (k: string, v: any) => { setF((p: any) => ({ ...p, [k]: v })); setDirty(true); };
  const setLines = (ls: Line[]) => { setLinesRaw(ls); setDirty(true); };
  const lineName = (l: Line) => l.item_id ? itemMap.get(l.item_id)?.name ?? "?" : recipeMap.get(l.sub_recipe_id!)?.name ?? "?";
  const comps = components(f.description);
  const servings: any[] = isMenu ? c.servings_detail ?? [] : [];
  const extrasNames = [...new Set(servings.flatMap((s) => (s.extras ?? []).map((e: any) => e.name)))];
  const hasPackaging = c.packaging_cost_per_portion > 0 || lines.some((l) => l.item_id && itemMap.get(l.item_id)?.kind === "packaging");
  const missingQty = lines.filter((l) => !(Number(l.qty) > 0)).length;

  function addComponent(x: { item_id?: number; sub_recipe_id?: number }) {
    setLines([...lines, { item_id: x.item_id ?? null, sub_recipe_id: x.sub_recipe_id ?? null, qty: "", unit: defaultUnit(x, itemMap, recipeMap), note: "" }]);
    setAdding(null);
  }

  // Which "exact cost & sources" view: one recipe portion, or a full size (portion + packaging/extras).
  const view = srcView === "auto" ? (servings.find((s) => !s.uncostable)?.serving_id ? String(servings.find((s) => !s.uncostable).serving_id) : "recipe") : srcView;
  const viewServing = servings.find((s) => String(s.serving_id) === view);
  const sources: any[] = viewServing ? viewServing.sources : c.sources;
  const sourcesTotal = sources.reduce((a, s) => a + s.cost, 0);
  const sourcesShipping = sources.reduce((a, s) => a + (s.shipping ?? 0), 0);
  const sectionLabel = SECTION_LABELS[f.menu_section] ?? "Menu item";
  const fromRecipe = fromId ? recipeMap.get(fromId) : undefined;
  // What the ingredients weigh (or measure) altogether, in the batch's yield unit: a guide for setting the yield.
  const yieldDim = UNITS[f.yield_unit]?.dim;
  const inputsInYield = !isMenu && yieldDim && yieldDim !== "count"
    ? (c.lines ?? []).reduce((sum: number | null, l: any) => {
      if (sum === null || l.qty_base == null || !l.base_unit) return sum;
      const v = convertUnits(Number(l.qty_base), l.base_unit, f.yield_unit);
      return v === null ? sum : sum + v;
    }, 0) : null;
  const pieceOk = Number(f.piece_qty) > 0 && !!f.piece_unit;
  const piecesPerBatch = pieceOk ? (() => {
    const one = convertUnits(Number(f.piece_qty), f.piece_unit, f.yield_unit);
    return one ? Number(f.yield_qty) / one : yieldDim === "count" ? Number(f.yield_qty) : null;
  })() : null;

  return (
    <div className="stack">
      <div>
        {fromRecipe ? <Link className="crumb no-print" to={`/recipes/${fromRecipe.id}`}><Icon name="back" size={14} /> Back to {fromRecipe.name}</Link>
          : <Link className="crumb no-print" to="/recipes"><Icon name="back" size={14} /> Menu & recipe costs</Link>}
        <PageHead title={f.name || "Recipe"} sub={isMenu
          ? <>{sectionLabel}{f.description ? ` — ${f.description}` : ""}</>
          : <>Prep recipe · makes {qty(Number(f.yield_qty))} {f.yield_unit.replace(/_/g, " ")}{pieceOk && piecesPerBatch ? ` (${qty(piecesPerBatch, 1)} ${f.piece_name || "piece"}s of ${qty(Number(f.piece_qty))} ${f.piece_unit})` : ""}{r.used_in.length ? ` · used in ${r.used_in.length} recipe${r.used_in.length > 1 ? "s" : ""}` : ""}</>}>
          <button className="btn secondary" onClick={() => window.print()}><Icon name="print" size={16} /> Print</button>
          <button className="btn" disabled={!dirty || save.isPending} onClick={() => save.mutate(undefined)}>{save.isPending ? "Saving…" : dirty ? "Save changes" : <><Icon name="check" size={16} /> Saved</>}</button>
        </PageHead>
      </div>
      <ErrorNote error={save.error} />

      {/* Cost summary — updates live while editing */}
      <div className="grid g4">
        <div className="card stat hero">
          <div className="label">{isMenu ? `Cost · ${c.headline_serving ?? "per item"}` : pieceOk && piecesPerBatch ? `Cost per ${f.piece_name || "piece"}` : `Cost per ${f.yield_unit.replace(/_/g, " ")}`}</div>
          <div className="value num">{money(!isMenu && pieceOk && piecesPerBatch ? c.total_cost / piecesPerBatch : c.cost_per_portion)}</div>
          <div className="delta">{isMenu ? (c.cost_pct !== null ? <>{pct(c.cost_pct)} of the {money(c.headline_price)} price</> : "Set a price to see cost %") : `${money(c.total_cost)} per batch`}</div>
        </div>
        <div className="card stat"><div className="label">Food</div><div className="value num">{money(c.food_cost_per_portion)}</div></div>
        <div className="card stat"><div className="label">Packaging</div><div className="value num">{money(c.packaging_cost_per_portion)}</div>
          {isMenu && !hasPackaging && <div className="delta"><span className="badge warn">no packaging yet</span></div>}</div>
        <div className="card stat">{isMenu ? <>
          <div className="label">Margin</div><div className="value num">{money(c.margin)}</div>
          <div className="delta">{c.cost_per_portion > 0 ? <>Price for 30% cost: <b>{money(c.cost_per_portion / 0.3)}</b></> : " "}</div></>
          : <><div className="label">Batch cost</div><div className="value num">{money(c.total_cost)}</div></>}
        </div>
      </div>
      {dirty && <div className="alert info"><Icon name="sparkle" /> <span>Costs above update as you type. <b>Save changes</b> when you're happy{missingQty ? ` — ${missingQty} component${missingQty > 1 ? "s" : ""} without a quantity won't be saved` : ""}.</span></div>}
      {c.issues.length > 0 && (
        <div className="alert warn"><Icon name="alert" /><div><b>Some lines aren't costed yet</b><ul style={{ margin: "4px 0 0 18px", padding: 0 }}>{c.issues.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div></div>
      )}

      {/* Sizes: each way it's served, with packaging & sides set for the whole section */}
      {servings.length > 0 && (
        <div className="card">
          <div className="card-head"><h3>Cost by size</h3><Link className="small" to={`/recipes?sizes=${f.menu_section}`}>Edit {sectionLabel.toLowerCase()} sizes & packaging →</Link></div>
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Size</th><th className="right">{f.menu_section === "ice_cream" ? "Ice cream" : "Recipe"}</th><th>+ Packaging & sides</th><th className="right">Total cost</th><th className="right">Price</th><th className="right">Cost %</th><th className="right">Margin</th></tr></thead>
            <tbody>{servings.map((s) => (
              <tr key={s.serving_id}>
                <td><b>{s.name}</b>{s.portion_qty !== null && <div className="muted small">{qty(s.portion_qty)} {s.portion_unit?.replace(/_/g, " ")}</div>}</td>
                <td className="right num">{s.uncostable ? <span className="badge warn">set portion</span> : money(s.recipe_cost)}</td>
                <td className="small">{s.extras.length ? <>{money(s.extras_cost)} <span className="muted">· {s.extras.map((e: any) => e.name).join(", ")}</span></> : <span className="badge warn">none yet</span>}</td>
                <td className="right num"><b>{s.uncostable ? "—" : money(s.total)}</b></td>
                <td className="right num">{s.price === null ? <span className="muted">no price</span> : money(s.price)}</td>
                <td className="right">{s.uncostable ? <span className="muted">—</span> : <CostPct value={s.cost_pct} />}</td>
                <td className="right num">{s.uncostable ? "—" : money(s.margin)}</td>
              </tr>))}</tbody>
          </table></div>
        </div>
      )}

      {/* Components from the menu description */}
      {(comps.length > 0 || isMenu) && (
        <div className="card">
          <h3>On the menu it says…</h3>
          <p className="muted small" style={{ marginTop: 0 }}>Tap a component to add it. Use prep recipes for anything made in-house (bun, slop, mayo, pickles, jams) so their cost rolls up exactly.</p>
          <div className="chips">
            {comps.map((x) => {
              const done = lines.some((l) => matches(x, lineName(l)));
              return <button key={x} className={`chip ${done ? "done" : ""}`} onClick={() => setAdding(x)}>{done ? "✓ " : "+ "}{x}</button>;
            })}
            {isMenu && servings.length === 0 && <button className={`chip ${hasPackaging ? "done" : ""}`} onClick={() => setAdding("")}>{hasPackaging ? "✓ packaging" : "+ packaging (clamshell, wrap, cup, lid…)"}</button>}
            {isMenu && servings.length > 0 && <Link className={`chip ${extrasNames.length ? "done" : ""}`} to={`/recipes?sizes=${f.menu_section}`}>
              {extrasNames.length ? `✓ served with ${extrasNames.join(", ")}` : `+ packaging & sides for every ${sectionLabel.toLowerCase().replace(/s$/, "")}`}</Link>}
          </div>
        </div>
      )}

      {/* Lines */}
      <div className="card">
        <div className="card-head"><h3>{isMenu ? "Recipe (one item)" : "Recipe (one batch)"}</h3><button className="btn sm" onClick={() => setAdding("")}><Icon name="plus" size={14} /> Add component</button></div>
        {lines.length === 0 ? <p className="muted">No components yet. Start with the chips above or <button className="btn ghost sm" onClick={() => setAdding("")}>search everything</button>.</p>
          : <LinesTable lines={lines} onChange={setLines} items={itemMap} recipes={recipeMap} costed={c.lines} onUnitAdded={unitAdded} />}
        {inputsInYield !== null && inputsInYield > 0 && (
          <p className="muted small" style={{ marginBottom: 0 }}>Ingredients add up to <b>{qty(inputsInYield, 2)} {f.yield_unit.replace(/_/g, " ")}</b>.
            {Math.abs(inputsInYield - Number(f.yield_qty)) > 0.005 * inputsInYield && <> The batch is set to make {qty(Number(f.yield_qty))} {f.yield_unit.replace(/_/g, " ")}: set it to what the finished batch actually weighs after trimming and cooking. <button className="linkish" onClick={() => set("yield_qty", String(Math.round(inputsInYield * 100) / 100))}>Use {qty(inputsInYield, 2)}</button></>}</p>
        )}
      </div>

      {/* Sources: every raw ingredient & packaging item, flattened through sub-recipes */}
      {(c.sources.length > 0 || servings.some((s) => s.sources?.length)) && (
        <div className="card">
          <div className="card-head">
            <h3>Exact cost & sources</h3>
            {servings.length > 0 && <div className="tabs" style={{ margin: 0 }}>
              {servings.map((s) => <button key={s.serving_id} className={view === String(s.serving_id) ? "on" : ""} onClick={() => setSrcView(String(s.serving_id))}>{s.name}</button>)}
              <button className={view === "recipe" ? "on" : ""} onClick={() => setSrcView("recipe")}>Recipe only</button>
            </div>}
          </div>
          <p className="muted small" style={{ marginTop: 0 }}>Every raw ingredient and packaging item{viewServing ? ` in one ${viewServing.name.toLowerCase()}` : isMenu ? " in one item" : ` in one ${f.yield_unit}`} — including what's inside sub-recipes — and where its current price came from.</p>
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Ingredient / packaging</th><th>Type</th><th className="right">Amount bought</th><th className="right">Cost</th><th className="right">Share</th><th>Supplier</th><th>Price & source</th></tr></thead>
            <tbody>{sources.map((s: any) => (
              <tr key={s.item_id}>
                <td><Link to={`/inventory/${s.item_id}`}>{s.name}</Link></td>
                <td><KindBadge kind={s.kind} /></td>
                <td className="right num nowrap">{qty(s.qty_base, 3)} {s.base_unit}{s.usable_pct !== null && s.usable_pct < 100 && <div className="muted small">{qty(s.usable_pct)}% usable</div>}</td>
                <td className="right num">{money(s.cost)}{s.shipping >= 0.005 && <div className="muted small nowrap">incl. {money(s.shipping)} shipping</div>}</td>
                <td className="right"><div className="row" style={{ justifyContent: "flex-end", gap: 6, flexWrap: "nowrap" }}>
                  <div className="bar-meter" style={{ width: 60 }}><span style={{ width: `${sourcesTotal ? (s.cost / sourcesTotal) * 100 : 0}%` }} /></div>
                  <span className="num small" style={{ minWidth: 32, textAlign: "right" }}>{pct(sourcesTotal ? s.cost / sourcesTotal : null, 0)}</span></div></td>
                <td>{s.supplier_name ?? <span className="muted">—</span>}</td>
                <td className="small nowrap">{s.price_per_base === null ? <span className="badge warn">no price yet</span> : <>
                  {unitMoney(s.price_per_base)}/{s.base_unit} · {s.price_source_id && SOURCE_LINK[s.price_source] ? <Link to={SOURCE_LINK[s.price_source](s.price_source_id)}>{SOURCE_LABEL[s.price_source] ?? s.price_source}</Link> : SOURCE_LABEL[s.price_source] ?? s.price_source} {date(s.price_date)}</>}</td>
              </tr>
            ))}</tbody>
            {sources.length > 1 && <tfoot><tr><td colSpan={3}>Total</td><td className="right num">{money(sourcesTotal)}{sourcesShipping >= 0.005 && <div className="muted small nowrap">incl. {money(sourcesShipping)} shipping</div>}</td><td colSpan={3}></td></tr></tfoot>}
          </table></div>
        </div>
      )}

      {/* Details */}
      <div className="card">
        <h3>Details</h3>
        <div className="form-grid">
          <Field label="Name"><input type="text" value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Kind"><select value={f.kind} onChange={(e) => set("kind", e.target.value)}>
            <option value="menu">Menu item</option><option value="prep">Prep / sub-recipe</option></select></Field>
          {isMenu && <Field label="Menu section"><select value={f.menu_section} onChange={(e) => set("menu_section", e.target.value)}>
            {SECTION_ORDER.map((s) => <option key={s} value={s}>{SECTION_LABELS[s]}</option>)}</select></Field>}
          {isMenu && <Field label="Menu price ($)" hint={servings.length > 1 ? "Leave blank to use each size's price" : undefined}>
            <input type="number" step="0.01" value={f.menu_price} onChange={(e) => set("menu_price", e.target.value)} /></Field>}
          <Field label={isMenu ? "Recipe makes" : "Batch yield"} hint={isMenu ? (f.menu_section === "ice_cream" ? "e.g. 1 qt per batch of base" : "Leave at 1 each if the recipe is written per item") : "How much one batch makes"}>
            <input type="number" step="any" value={f.yield_qty} onChange={(e) => set("yield_qty", e.target.value)} /></Field>
          <Field label="Yield unit"><UnitSelect value={f.yield_unit} onChange={(u) => set("yield_unit", u)} /></Field>
          {!isMenu && <Field label="Piece size (optional)" className="wide"
            hint={pieceOk ? `Menu items can use this as "1 ${f.piece_name || "piece"}" or by weight.${piecesPerBatch ? ` One batch makes about ${qty(piecesPerBatch, 1)}.` : ""}` : "For things portioned into pieces, like patties or cookies: lets menu items use \"1 patty\" or a weight."}>
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <span className="small">1</span>
              <input type="text" value={f.piece_name} placeholder="patty" onChange={(e) => set("piece_name", e.target.value)} style={{ maxWidth: 120 }} aria-label="Piece name" />
              <span className="small">=</span>
              <input type="number" step="any" min="0" value={f.piece_qty} placeholder="4" onChange={(e) => set("piece_qty", e.target.value)} style={{ maxWidth: 90 }} aria-label="Piece size" />
              <div style={{ maxWidth: 110 }}><UnitSelect value={f.piece_unit} onChange={(u) => set("piece_unit", u)} units={UNIT_CODES.filter((u) => UNITS[u].dim !== "count")} /></div>
            </div>
          </Field>}
          {isMenu && <Field label="Tags (comma separated)"><input type="text" value={f.tags} onChange={(e) => set("tags", e.target.value)} placeholder="Dairy free, Sorbet" /></Field>}
          <Field label={isMenu ? "Menu description" : "Description"} className="wide"><textarea value={f.description} onChange={(e) => set("description", e.target.value)} /></Field>
          <Field label="Method / build notes" className="wide"><textarea value={f.instructions} onChange={(e) => set("instructions", e.target.value)} style={{ minHeight: 120 }} /></Field>
        </div>
        {r.used_in.length > 0 && <p className="small">Used in: {r.used_in.map((u: any, i: number) => <span key={u.id}>{i ? ", " : ""}<Link to={`/recipes/${u.id}`}>{u.name}</Link></span>)}</p>}
      </div>

      <div className="row no-print">
        <button className="btn secondary sm" onClick={() => dup.mutate(undefined)}>Duplicate</button>
        <button className="btn danger sm" onClick={() => confirmDelete(r.name) && del.mutate(undefined)}>Delete recipe</button>
        <ErrorNote error={del.error ?? dup.error} />
      </div>

      {adding !== null && (
        <ComponentPicker initial={adding} items={items.data ?? []} recipes={(recipes.data ?? []).filter((x) => x.id !== r.id)} allowMenu={isMenu}
          onPick={addComponent} onClose={() => setAdding(null)}
          onCreateItem={(name, kind) => { setAdding(null); setNewItem({ name, kind }); }}
          onCreatePrep={async (name) => { setAdding(null); setNewPrep(name); }} />
      )}
      {newPrep !== null && <NewPrepModal name={newPrep} parentName={f.name} onClose={() => setNewPrep(null)}
        onCreate={async (p) => {
          // Make the prep recipe, add it here and save this recipe, then open the new one to fill in.
          const x = await api<{ id: number }>("/recipes", { body: { name: p.name, kind: "prep", ...p.yield, ...p.piece } });
          const unit = p.piece.piece_qty ? p.piece.piece_name || "piece" : p.yield.yield_unit;
          const next = [...lines.filter((l) => Number(l.qty) > 0), { item_id: null, sub_recipe_id: x.id, qty: String(p.use), unit, note: "" }];
          await api(`/recipes/${id}`, { method: "PUT", body: { ...f, tags: String(f.tags).split(",").map((t: string) => t.trim()).filter(Boolean),
            lines: next.map((l) => ({ ...l, qty: Number(l.qty) })) } });
          setDirty(false);
          await recipes.refetch();
          nav(`/recipes/${x.id}?from=${id}`);
        }} />}
      {newItem && <ItemForm initial={{ name: newItem.name, kind: newItem.kind } as any} onClose={() => setNewItem(null)}
        onSaved={async (it) => { await items.refetch(); setLines([...lines, { item_id: it.id, sub_recipe_id: null, qty: "", unit: it.base_unit, note: "" }]); }} />}
    </div>
  );
}

/** Name a new prep recipe (e.g. "Beef patty"), say how it's measured, and how much this recipe uses. */
function NewPrepModal({ name, parentName, onClose, onCreate }: {
  name: string; parentName: string; onClose: () => void;
  onCreate: (p: { name: string; use: number; yield: { yield_qty: number; yield_unit: string }; piece: { piece_name: string | null; piece_qty: number | null; piece_unit: string | null } }) => Promise<void>;
}) {
  const [n, setN] = useState(name);
  const [mode, setMode] = useState<"piece" | "batch">("piece");
  const [pieceName, setPieceName] = useState(name.toLowerCase().includes("patty") ? "patty" : "piece");
  const [pieceQty, setPieceQty] = useState("");
  const [pieceUnit, setPieceUnit] = useState("oz");
  const [yq, setYq] = useState("1");
  const [yu, setYu] = useState("qt");
  const [use, setUse] = useState("1");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ok = !!n.trim() && Number(use) > 0 && (mode === "piece" ? Number(pieceQty) > 0 : Number(yq) > 0);
  const go = async () => {
    setBusy(true); setErr(null);
    try {
      await onCreate(mode === "piece"
        // Written for one piece: the recipe makes 1 piece; ingredients are entered per piece
        ? { name: n.trim(), use: Number(use), yield: { yield_qty: Number(pieceQty), yield_unit: pieceUnit }, piece: { piece_name: pieceName.trim() || "piece", piece_qty: Number(pieceQty), piece_unit: pieceUnit } }
        : { name: n.trim(), use: Number(use), yield: { yield_qty: Number(yq), yield_unit: yu }, piece: { piece_name: null, piece_qty: null, piece_unit: null } });
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title="New prep recipe" onClose={onClose} footer={<>
      <button className="btn secondary" onClick={onClose}>Cancel</button>
      <button className="btn" disabled={!ok || busy} onClick={go}>{busy ? "Creating…" : "Create & fill it in"}</button></>}>
      <div className="stack">
        <Field label="Name"><input type="text" value={n} onChange={(e) => setN(e.target.value)} autoFocus /></Field>
        <div className="row" style={{ gap: 16 }}>
          <label className="field inline"><input type="radio" checked={mode === "piece"} onChange={() => setMode("piece")} /> Portioned into pieces (patties, cookies, buns)</label>
          <label className="field inline"><input type="radio" checked={mode === "batch"} onChange={() => setMode("batch")} /> Made by the batch (sauces, pickles, slop)</label>
        </div>
        {mode === "piece" ? <>
          <Field label="Each piece" hint="On the next screen, enter the ingredients for one piece, or for a whole batch and set how much the batch makes. Either way the cost per piece works out.">
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <span className="small">1</span>
              <input type="text" value={pieceName} onChange={(e) => setPieceName(e.target.value)} style={{ maxWidth: 120 }} aria-label="Piece name" />
              <span className="small">=</span>
              <input type="number" step="any" min="0" value={pieceQty} placeholder="4" onChange={(e) => setPieceQty(e.target.value)} style={{ maxWidth: 90 }} aria-label="Piece size" />
              <div style={{ maxWidth: 110 }}><UnitSelect value={pieceUnit} onChange={setPieceUnit} units={UNIT_CODES.filter((u) => UNITS[u].dim !== "count")} /></div>
            </div>
          </Field>
          <Field label={`How many go in one ${parentName}?`}>
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <input type="number" step="any" min="0" value={use} onChange={(e) => setUse(e.target.value)} style={{ maxWidth: 90 }} />
              <span className="small">{pieceName || "piece"}{Number(use) === 1 ? "" : "s"}</span>
            </div>
          </Field>
        </> : <>
          <Field label="One batch makes">
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <input type="number" step="any" min="0" value={yq} onChange={(e) => setYq(e.target.value)} style={{ maxWidth: 90 }} />
              <div style={{ maxWidth: 110 }}><UnitSelect value={yu} onChange={setYu} /></div>
            </div>
          </Field>
          <Field label={`How much goes in one ${parentName}?`}>
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <input type="number" step="any" min="0" value={use} onChange={(e) => setUse(e.target.value)} style={{ maxWidth: 90 }} />
              <span className="small">{yu.replace(/_/g, " ")}</span>
            </div>
          </Field>
        </>}
        <p className="muted small" style={{ margin: 0 }}>{parentName} is saved with it, then the new recipe opens so you can add its ingredients. A link at the top brings you back.</p>
        {err && <ErrorNote error={{ message: err } as any} />}
      </div>
    </Modal>
  );
}
