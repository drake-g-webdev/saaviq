import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, useAct, useGet, type Item, type RecipeSummary } from "../api";
import { PageHead, Loading, Empty, Modal, Field, ErrorNote, CostPct, confirmDelete } from "../components/ui";
import ItemForm, { UnitSelect } from "../components/ItemForm";
import Icon from "../components/Icon";
import { ComponentPicker, LinesTable, defaultUnit, type Line } from "../components/Lines";
import { UNITS, UNIT_CODES } from "../../../shared/units";
import { money, pct, qty, SECTION_LABELS, SECTION_ORDER } from "../fmt";

const SIZE_HELP: Record<string, string> = {
  sandwiches: "What goes out with every sandwich — the fresh fried chips, wrap or clamshell, bag, napkins.",
  ice_cream: "How much ice cream goes in each size, plus its cup, cone, spoon or pint container and lid.",
  refreshments: "The cup, lid and straw for every drink.",
  combo: "Anything that goes out with every combo.",
};

export default function Recipes() {
  const { data, isLoading } = useGet<RecipeSummary[]>("/recipes");
  const servings = useGet<any[]>("/recipes/servings");
  const [tab, setTab] = useState<"menu" | "prep">("menu");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [section, setSection] = useState("sandwiches");
  const [params, setParams] = useSearchParams();
  const sizes = params.get("sizes");
  const nav = useNavigate();
  const create = useAct(() => api<{ id: number }>("/recipes", {
    body: tab === "menu"
      ? { name, kind: "menu", menu_section: section, yield_qty: 1, yield_unit: section === "ice_cream" ? "qt" : "each" }
      : { name, kind: "prep", yield_qty: 1, yield_unit: "qt" },
  }), (r) => nav(`/recipes/${r.id}`));

  const list = (data ?? []).filter((r) => r.kind === tab);
  const sections = tab === "menu"
    ? [...SECTION_ORDER, ...new Set(list.map((r) => r.menu_section ?? "other").filter((s) => !SECTION_ORDER.includes(s)))]
    : ["prep"];
  const built = list.filter((r) => r.line_count > 0).length;

  return (
    <div>
      <PageHead title="Menu & recipe costs" sub="Every menu item is built from ingredients, packaging and in-house prep recipes. Costs follow the latest price of every ingredient, so they change when you scan a receipt or receive an order.">
        <button className="btn" onClick={() => { setName(""); setCreating(true); }}><Icon name="plus" /> New {tab === "menu" ? "menu item" : "prep recipe"}</button>
      </PageHead>
      <div className="tabs">
        <button className={tab === "menu" ? "on" : ""} onClick={() => setTab("menu")}>Menu items</button>
        <button className={tab === "prep" ? "on" : ""} onClick={() => setTab("prep")}>Prep & sub-recipes</button>
      </div>
      {!isLoading && <p className="muted" style={{ marginTop: -4 }}>{tab === "menu"
        ? `${built} of ${list.length} menu items have a recipe built.`
        : "Build anything made in-house once — buns, slop, mayo, pickles, ice cream bases — then use it in menu items."}</p>}

      {isLoading ? <Loading /> : list.length === 0 ? (
        <div className="card"><Empty action={<button className="btn" onClick={() => setCreating(true)}>Create one</button>}>
          {tab === "prep" ? "No prep recipes yet. Start with the ones every sandwich shares — homemade bun, secret slop, umami mayo." : "No menu items."}
        </Empty></div>
      ) : sections.map((sec) => {
        const rows = tab === "menu" ? list.filter((r) => (r.menu_section ?? "other") === sec) : list;
        if (!rows.length) return null;
        const secServings = (servings.data ?? []).filter((s) => s.menu_section === sec);
        return (
          <div className="card" key={sec} style={{ marginBottom: 22 }}>
            {tab === "menu" && <>
              <div className="card-head">
                <h2>{SECTION_LABELS[sec] ?? sec}</h2>
                <button className="btn secondary sm" onClick={() => setParams({ sizes: sec })}><Icon name="package" size={14} /> Sizes & packaging</button>
              </div>
              {secServings.length > 0 && <div className="chips" style={{ marginBottom: 12 }}>
                {secServings.map((s) => (
                  <button key={s.id} className={`chip ${s.lines.length ? "done" : ""}`} onClick={() => setParams({ sizes: sec })}>
                    {s.name}{s.portion_qty ? ` (${qty(s.portion_qty)} ${s.portion_unit.replace(/_/g, " ")})` : ""}: {s.lines.length ? `+ ${money(s.extras_cost)} packaging & sides` : "no packaging yet"}
                  </button>))}
              </div>}
            </>}
            {tab === "menu" && sec === "ice_cream"
              ? <IceCreamMatrix rows={rows} onOpen={(id) => nav(`/recipes/${id}`)} />
              : <RecipeTable rows={rows} tab={tab} onOpen={(id) => nav(`/recipes/${id}`)} />}
          </div>
        );
      })}

      {creating && (
        <Modal title={tab === "menu" ? "New menu item" : "New prep recipe"} onClose={() => setCreating(false)} footer={<>
          <button className="btn secondary" onClick={() => setCreating(false)}>Cancel</button>
          <button className="btn" disabled={!name || create.isPending} onClick={() => create.mutate(undefined)}>Create</button></>}>
          <div className="stack">
            <Field label="Name"><input type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder={tab === "menu" ? "New sandwich" : "Secret slop"} /></Field>
            {tab === "menu" && <Field label="Menu section"><select value={section} onChange={(e) => setSection(e.target.value)}>
              {SECTION_ORDER.map((s) => <option key={s} value={s}>{SECTION_LABELS[s]}</option>)}</select></Field>}
          </div>
          <ErrorNote error={create.error} />
        </Modal>
      )}
      {sizes && <SectionSizes section={sizes} servings={(servings.data ?? []).filter((s) => s.menu_section === sizes)} onClose={() => setParams({}, { replace: true })} />}
    </div>
  );
}

function Status({ r }: { r: RecipeSummary }) {
  if (r.line_count === 0) return <div className="small"><span className="badge warn">recipe not built yet</span></div>;
  if (r.issue_count > 0) return <div className="small"><span className="badge warn"><Icon name="alert" size={12} /> {r.issue_count} missing price or amount</span></div>;
  return r.description ? <div className="muted small">{r.description}</div> : null;
}

function RecipeTable({ rows, tab, onOpen }: { rows: RecipeSummary[]; tab: "menu" | "prep"; onOpen: (id: number) => void }) {
  return (
    <div className="table-wrap"><table className="t">
      <thead><tr>
        <th>{tab === "menu" ? "Item" : "Recipe"}</th>
        {tab === "prep" && <th className="right">Batch yield</th>}
        {tab === "prep" && <th className="right">Batch cost</th>}
        <th className="right">{tab === "menu" ? "Food" : "Cost / unit"}</th>
        {tab === "menu" && <th className="right">Packaging</th>}
        {tab === "menu" && <th className="right">Total cost</th>}
        {tab === "menu" && <th className="right">Price</th>}
        {tab === "menu" && <th className="right">Cost %</th>}
        {tab === "menu" && <th className="right">Margin</th>}
        {tab === "prep" && <th className="right">Used in</th>}
      </tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id} className="click" onClick={() => onOpen(r.id)}>
          <td><b>{r.name}</b>{r.tags.map((t) => <span key={t} className="badge" style={{ marginLeft: 6 }}>{t}</span>)}<Status r={r} /></td>
          {tab === "prep" && <td className="right num nowrap">{qty(r.yield_qty)} {r.yield_unit}</td>}
          {tab === "prep" && <td className="right num">{money(r.total_cost)}</td>}
          <td className="right num nowrap">{tab === "menu" ? money(r.food_cost_per_portion) : <>{money(r.recipe_cost_per_portion)}<span className="muted"> /{r.yield_unit}</span></>}</td>
          {tab === "menu" && <td className="right num">{money(r.packaging_cost_per_portion)}</td>}
          {tab === "menu" && <td className="right num"><b>{money(r.cost_per_portion)}</b></td>}
          {tab === "menu" && <td className="right num">{money(r.headline_price)}</td>}
          {tab === "menu" && <td className="right">{r.line_count ? <CostPct value={r.cost_pct} /> : <span className="muted">—</span>}</td>}
          {tab === "menu" && <td className="right num">{r.line_count && r.margin !== null ? money(r.margin) : "—"}</td>}
          {tab === "prep" && <td className="right num">{r.used_in}</td>}
        </tr>
      ))}</tbody>
    </table></div>
  );
}

/** Ice cream: one row per flavor, one column per size (cup, cone, pint…). */
function IceCreamMatrix({ rows, onOpen }: { rows: RecipeSummary[]; onOpen: (id: number) => void }) {
  const cols = rows[0]?.servings ?? [];
  if (!cols.length) return <RecipeTable rows={rows} tab="menu" onOpen={onOpen} />;
  return (
    <div className="table-wrap"><table className="t matrix">
      <thead><tr><th>Flavor</th>{cols.map((c) => <th key={c.serving_id} className="right">{c.name}{c.price !== null && <div className="muted" style={{ fontWeight: "normal", textTransform: "none", letterSpacing: 0 }}>{money(c.price)}</div>}</th>)}</tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id} className="click" onClick={() => onOpen(r.id)}>
          <td><b>{r.name}</b>{r.tags.map((t) => <span key={t} className="badge" style={{ marginLeft: 6 }}>{t}</span>)}<Status r={r} /></td>
          {r.servings.map((s) => (
            <td key={s.serving_id} className="cell">
              {r.line_count === 0 ? <span className="muted">—</span> : s.uncostable ? <span className="badge warn">set portion</span> : <>
                <span className="num">{money(s.total)}</span>
                <span className="sub">{s.cost_pct !== null ? `${pct(s.cost_pct, 0)} cost` : "no price"}</span></>}
            </td>))}
        </tr>
      ))}</tbody>
    </table></div>
  );
}

/** Edit the sizes of a menu section: portion, price, and the packaging/sides each one goes out with. */
function SectionSizes({ section, servings, onClose }: { section: string; servings: any[]; onClose: () => void }) {
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const add = useAct(() => api("/recipes/servings", { body: { menu_section: section, name: newName, sort_order: servings.length + 1, lines: [] } }),
    () => { setAdding(false); setNewName(""); });
  return (
    <Modal title={`${SECTION_LABELS[section] ?? section}: sizes & packaging`} onClose={onClose} wide footer={<button className="btn" onClick={onClose}>Done</button>}>
      <p className="muted" style={{ marginTop: 0 }}>{SIZE_HELP[section] ?? "Packaging and sides that go out with every item in this section."} Set it once here and it's added to the cost of every {(SECTION_LABELS[section] ?? "item").toLowerCase()} item.</p>
      <div className="stack">
        {servings.map((s) => <ServingEditor key={s.id} s={s} section={section} />)}
        {servings.length === 0 && <p className="muted">No sizes yet.</p>}
      </div>
      <div style={{ marginTop: 16 }}>
        {adding ? (
          <div className="row">
            <input type="text" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Size name, e.g. Kids cup" autoFocus style={{ maxWidth: 260 }} />
            <button className="btn sm" disabled={!newName || add.isPending} onClick={() => add.mutate(undefined)}>Add</button>
            <button className="btn ghost sm" onClick={() => setAdding(false)}>Cancel</button>
            <ErrorNote error={add.error} />
          </div>
        ) : <button className="btn secondary sm" onClick={() => setAdding(true)}><Icon name="plus" size={14} /> Add a size</button>}
      </div>
    </Modal>
  );
}

function ServingEditor({ s, section }: { s: any; section: string }) {
  const items = useGet<Item[]>("/items");
  const recipes = useGet<RecipeSummary[]>("/recipes");
  const itemMap = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data]);
  const recipeMap = useMemo(() => new Map((recipes.data ?? []).map((x) => [x.id, x])), [recipes.data]);
  const [f, setF] = useState({ name: s.name, portion_qty: s.portion_qty ?? "", portion_unit: s.portion_unit ?? "", price: s.price ?? "" });
  const [lines, setLines] = useState<Line[]>(s.lines.map((l: any) => ({ item_id: l.item_id, sub_recipe_id: l.sub_recipe_id, qty: String(l.qty), unit: l.unit, note: "" })));
  const [dirty, setDirty] = useState(false);
  const [picking, setPicking] = useState(false);
  const [newItem, setNewItem] = useState<{ name: string; kind: string } | null>(null);
  const save = useAct(() => api(`/recipes/servings/${s.id}`, { method: "PUT", body: {
    menu_section: section, name: f.name, sort_order: s.sort_order, portion_qty: f.portion_qty, portion_unit: f.portion_unit || null, price: f.price,
    lines: lines.filter((l) => Number(l.qty) > 0).map((l) => ({ item_id: l.item_id, sub_recipe_id: l.sub_recipe_id, qty: Number(l.qty), unit: l.unit })),
  } }), () => setDirty(false));
  const del = useAct(() => api(`/recipes/servings/${s.id}`, { method: "DELETE" }));
  const upd = (patch: any) => { setF({ ...f, ...patch }); setDirty(true); };
  const portionUnits = UNIT_CODES.filter((u) => UNITS[u].dim !== "count" || u === "each");

  return (
    <div className="card flat">
      <div className="form-grid">
        <Field label="Size name"><input type="text" value={f.name} onChange={(e) => upd({ name: e.target.value })} /></Field>
        <Field label="How much goes in it" hint={section === "ice_cream" ? "e.g. 4 fl oz per scoop" : "Leave blank for one whole item"}>
          <div className="row" style={{ flexWrap: "nowrap", gap: 6 }}>
            <input type="number" step="any" value={f.portion_qty} onChange={(e) => upd({ portion_qty: e.target.value })} style={{ maxWidth: 90 }} />
            <UnitSelect value={f.portion_unit} units={portionUnits} onChange={(u) => upd({ portion_unit: u })} />
          </div>
        </Field>
        <Field label="Price ($)" hint="Blank = the item's menu price"><input type="number" step="0.01" value={f.price} onChange={(e) => upd({ price: e.target.value })} /></Field>
      </div>
      <div className="spread" style={{ margin: "14px 0 6px" }}>
        <b className="caps">Goes out with</b>
        <button className="btn sm secondary" onClick={() => setPicking(true)}><Icon name="plus" size={14} /> Packaging or side</button>
      </div>
      {lines.length === 0 ? <p className="muted small">Nothing yet — add the {section === "sandwiches" ? "chips, wrap and bag" : section === "ice_cream" ? "cup, cone or pint container" : "cup, lid and straw"}.</p>
        : <LinesTable lines={lines} onChange={(ls) => { setLines(ls); setDirty(true); }} items={itemMap} recipes={recipeMap} costed={dirty ? null : s.lines} showNote={false} />}
      <div className="spread" style={{ marginTop: 10 }}>
        <span className="small muted">{dirty ? "Unsaved changes" : <>Adds <b className="num">{money(s.extras_cost)}</b> to each {f.name.toLowerCase()}</>}</span>
        <div className="row">
          <button className="btn danger sm" onClick={() => confirmDelete(`the “${s.name}” size`) && del.mutate(undefined)}>Delete</button>
          <button className="btn sm" disabled={!dirty || save.isPending} onClick={() => save.mutate(undefined)}>{save.isPending ? "Saving…" : "Save size"}</button>
        </div>
      </div>
      <ErrorNote error={save.error ?? del.error} />
      {picking && <ComponentPicker initial="" kindFirst="packaging" items={items.data ?? []} recipes={recipes.data ?? []}
        onClose={() => setPicking(false)} onCreateItem={(name, kind) => { setPicking(false); setNewItem({ name, kind }); }}
        onPick={(x) => { setLines([...lines, { item_id: x.item_id ?? null, sub_recipe_id: x.sub_recipe_id ?? null, qty: "1", unit: defaultUnit(x, itemMap, recipeMap), note: "" }]); setDirty(true); setPicking(false); }} />}
      {newItem && <ItemForm initial={{ name: newItem.name, kind: newItem.kind } as any} onClose={() => setNewItem(null)}
        onSaved={async (it) => { await items.refetch(); setLines((ls) => [...ls, { item_id: it.id, sub_recipe_id: null, qty: "1", unit: it.base_unit, note: "" }]); setDirty(true); }} />}
    </div>
  );
}
