import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, queryClient, useAct, useGet, type Item, type Supplier } from "../api";
import { PageHead, Loading, Field, ErrorNote, confirmDelete } from "../components/ui";
import ItemForm, { UnitSelect } from "../components/ItemForm";
import Icon from "../components/Icon";
import { compatibleUnits, toBase, UNIT_CODES } from "../../../shared/units";
import { money, pct, unitMoney } from "../fmt";

interface Line {
  id?: number; description: string; qty: string; unit: string; line_total: string; item_id: string;
  add_to_stock: boolean; ignore: boolean; ai_confidence?: string | null;
  suggested_name?: string | null; suggested_kind?: string | null; suggested_category?: string | null; suggested_base_unit?: string | null;
}

const toLines = (rec: any): Line[] => rec.lines.map((l: any) => ({
  id: l.id, description: l.description, qty: l.qty === null ? "" : String(l.qty), unit: l.unit ?? "", line_total: l.line_total === null ? "" : String(l.line_total),
  item_id: l.item_id ? String(l.item_id) : "", add_to_stock: l.add_to_stock, ignore: l.ignore, ai_confidence: l.ai_confidence,
  suggested_name: l.suggested_name, suggested_kind: l.suggested_kind, suggested_category: l.suggested_category, suggested_base_unit: l.suggested_base_unit,
}));

export default function ReceiptReview() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: rec, isLoading } = useGet<any>(`/receipts/${id}`, { refetchInterval: (d: any) => (d?.status === "scanning" ? 3000 : false) });
  const items = useGet<Item[]>("/items");
  const suppliers = useGet<Supplier[]>("/suppliers");
  const [h, setH] = useState<any>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [creating, setCreating] = useState<number | null>(null);

  useEffect(() => {
    if (!rec || rec.status === "scanning") return;
    setH({ supplier_id: rec.supplier_id ?? "", store_name: rec.store_name ?? "", purchased_at: rec.purchased_at ?? "", subtotal: rec.subtotal ?? "", tax: rec.tax ?? "", shipping: rec.shipping ?? "", total: rec.total ?? "" });
    setLines(toLines(rec));
  }, [rec?.id, rec?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const itemMap = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data]);
  const body = () => ({ ...h, lines: lines.map((l) => ({ ...l, item_id: l.item_id || null })) });
  const save = useAct(() => api(`/receipts/${id}`, { method: "PUT", body: body() }));
  const apply = useAct(() => api<{ priced: number }>(`/receipts/${id}/apply`, { body: body() }));
  const rescan = useAct(() => api(`/receipts/${id}/rescan`, { method: "POST" }));
  const del = useAct(() => api(`/receipts/${id}`, { method: "DELETE" }), () => nav("/receipts"));
  // Save what's on screen, create every item Claude suggested, then reload the matched lines.
  const createAll = useAct(async () => {
    await api(`/receipts/${id}`, { method: "PUT", body: body() });
    const r = await api<{ created: number }>(`/receipts/${id}/create-suggested`, { method: "POST" });
    const fresh = await queryClient.fetchQuery({ queryKey: [`/receipts/${id}`], queryFn: () => api<any>(`/receipts/${id}`), staleTime: 0 });
    setLines(toLines(fresh));
    return r;
  });

  if (isLoading || !rec) return <Loading />;
  const applied = rec.status === "applied";
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const sumLines = lines.filter((l) => !l.ignore).reduce((s, l) => s + (Number(l.line_total) || 0), 0);
  const matched = lines.filter((l) => !l.ignore && l.item_id).length;
  const toPrice = lines.filter((l) => !l.ignore && l.item_id);
  const suggestable = lines.filter((l) => !l.ignore && !l.item_id && l.suggested_name).length;

  const fileUrl = `/api/receipts/${id}/file`;
  return (
    <div className="stack">
      <PageHead title={`Receipt #${rec.id}`} sub={rec.status === "scanning" ? "Claude is reading this receipt — usually under a minute." : applied ? "Applied: prices and stock were updated from this receipt." : "Check each line, match anything Claude couldn't, then apply."}>
        <Link className="btn secondary" to="/receipts"><Icon name="back" size={16} /> Receipts</Link>
        {!applied && rec.status !== "scanning" && <button className="btn secondary" onClick={() => rescan.mutate(undefined)}>Rescan</button>}
        {!applied && rec.status === "review" && <button className="btn secondary" disabled={save.isPending} onClick={() => save.mutate(undefined)}>Save</button>}
        {!applied && rec.status === "review" && <button className="btn" disabled={apply.isPending || !matched} onClick={() => apply.mutate(undefined)}>Apply {matched} price{matched === 1 ? "" : "s"}</button>}
      </PageHead>
      {rec.status === "failed" && <div className="alert bad">Couldn't read this receipt: {rec.error}</div>}
      <ErrorNote error={apply.error ?? save.error ?? rescan.error} />
      {!applied && rec.status === "review" && suggestable > 0 && (
        <div className="alert info"><Icon name="sparkle" />
          <div style={{ flex: 1 }}>{suggestable} line{suggestable === 1 ? " isn't" : "s aren't"} in your inventory yet. Claude suggested a name, type and unit for each — create them all in one go, or one at a time below.</div>
          <button className="btn sm" disabled={createAll.isPending} onClick={() => createAll.mutate(undefined)}>{createAll.isPending ? "Creating…" : `Create ${suggestable} item${suggestable === 1 ? "" : "s"}`}</button>
        </div>)}
      {createAll.data && <div className="alert good"><Icon name="check" /> Added {createAll.data.created} new item{createAll.data.created === 1 ? "" : "s"} to inventory and matched them. Check the units, then apply.</div>}
      <ErrorNote error={createAll.error} />
      {apply.data && <div className="alert good">Updated {apply.data.priced} price{apply.data.priced === 1 ? "" : "s"}. Recipe costs now use them.</div>}

      <div className="receipt-layout">
        <div className="receipt-img">
          {rec.mime_type === "application/pdf" ? <iframe src={fileUrl} title="Receipt PDF" /> : <a href={fileUrl} target="_blank" rel="noreferrer"><img src={fileUrl} alt="Receipt" /></a>}
        </div>

        <div className="stack">
          {rec.status === "scanning" ? <div className="card"><div className="empty"><img src="/brand/yak.svg" alt="" /><div>Reading receipt…</div></div></div> : h && (<>
            <div className="card">
              <div className="form-grid">
                <Field label="Store (supplier)"><select disabled={applied} value={h.supplier_id} onChange={(e) => setH({ ...h, supplier_id: e.target.value })}>
                  <option value="">{h.store_name ? `— ${h.store_name} (not a supplier yet)` : "—"}</option>
                  {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
                <Field label="Purchased"><input type="date" disabled={applied} value={h.purchased_at} onChange={(e) => setH({ ...h, purchased_at: e.target.value })} /></Field>
                <Field label="Tax"><input type="number" step="0.01" disabled={applied} value={h.tax} onChange={(e) => setH({ ...h, tax: e.target.value })} /></Field>
                <Field label="Shipping" hint="Split across the items and added to their true cost"><input type="number" step="0.01" min="0" disabled={applied} value={h.shipping} onChange={(e) => setH({ ...h, shipping: e.target.value })} /></Field>
                <Field label="Receipt total"><input type="number" step="0.01" disabled={applied} value={h.total} onChange={(e) => setH({ ...h, total: e.target.value })} /></Field>
              </div>
              <p className="small muted" style={{ marginBottom: 0 }}>
                Lines add up to <b>{money(sumLines)}</b>{h.total !== "" && <> + tax {money(Number(h.tax) || 0)}{Number(h.shipping) > 0 && <> + shipping {money(Number(h.shipping))}</>} vs receipt total {money(Number(h.total))}
                  {Math.abs(sumLines + (Number(h.tax) || 0) + (Number(h.shipping) || 0) - Number(h.total)) > 0.05 && <span className="badge warn" style={{ marginLeft: 6 }}>doesn't match — check for a missed line</span>}</>}
              </p>
            </div>

            <div className="card">
              <div className="table-wrap"><table className="t receipt-lines">
                <thead><tr><th>Receipt line</th><th style={{ minWidth: 190 }}>Inventory item</th><th style={{ width: 90 }}>Qty</th><th style={{ width: 100 }}>Unit</th><th style={{ width: 95 }}>Paid</th><th className="right">Per unit</th><th title="Add to stock">Stock</th><th></th></tr></thead>
                <tbody>{lines.map((l, i) => {
                  const it = l.item_id ? itemMap.get(Number(l.item_id)) : undefined;
                  const qb = it && l.qty && l.unit ? toBase(Number(l.qty), l.unit, it.base_unit, it.custom_units) : null;
                  const ppb = qb && l.line_total ? Number(l.line_total) / qb : null;
                  const change = ppb && it?.price_per_base ? (ppb - it.price_per_base) / it.price_per_base : null;
                  const badUnit = it && l.unit && qb === null;
                  return (
                    <tr key={i} className={`${l.ignore ? "ignored" : ""} ${l.ai_confidence === "low" ? "low" : ""}`}>
                      <td>{l.description}{l.ai_confidence === "low" && <div><span className="badge warn">check this</span></div>}</td>
                      <td>
                        <select disabled={applied || l.ignore} value={l.item_id} onChange={(e) => {
                          if (e.target.value === "__new") return setCreating(i);
                          const ni = itemMap.get(Number(e.target.value));
                          setLine(i, { item_id: e.target.value, unit: ni && !compatibleUnits(ni.base_unit, ni.custom_units).includes(l.unit) ? ni.base_unit : l.unit });
                        }}>
                          <option value="">— not matched —</option>
                          {(items.data ?? []).filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                          <option value="__new">+ Create new item…</option>
                        </select>
                        {!applied && !l.ignore && !l.item_id && l.suggested_name && (
                          <div className="suggest"><Icon name="sparkle" size={12} /> New {l.suggested_kind ?? "item"}: <b>{l.suggested_name}</b> ({l.suggested_base_unit})
                            <button className="btn ghost sm" onClick={() => setCreating(i)}>Create</button></div>)}
                      </td>
                      <td><input type="number" step="any" disabled={applied} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></td>
                      <td><UnitSelect value={l.unit} units={it ? compatibleUnits(it.base_unit, it.custom_units) : UNIT_CODES} onChange={(u) => setLine(i, { unit: u })} />
                        {badUnit && <div className="small" style={{ color: "var(--bad)" }}>can't convert</div>}</td>
                      <td><input type="number" step="0.01" disabled={applied} value={l.line_total} onChange={(e) => setLine(i, { line_total: e.target.value })} /></td>
                      <td className="right num nowrap small">{ppb !== null && it ? <>{unitMoney(ppb)}/{it.base_unit}
                        {change !== null && Math.abs(change) >= 0.01 && <div><span className={`badge ${change > 0 ? "bad" : "good"}`}>{change > 0 ? "▲" : "▼"} {pct(Math.abs(change), 0)}</span></div>}</> : ""}</td>
                      <td><input type="checkbox" disabled={applied || l.ignore} checked={l.add_to_stock} onChange={(e) => setLine(i, { add_to_stock: e.target.checked })} aria-label="Add to stock" /></td>
                      <td>{!applied && <button className="btn ghost sm" onClick={() => setLine(i, { ignore: !l.ignore })}>{l.ignore ? "Use" : "Skip"}</button>}</td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
              {!applied && <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => setLines([...lines, { description: "Added line", qty: "", unit: "", line_total: "", item_id: "", add_to_stock: true, ignore: false }])}><Icon name="plus" size={16} /> Add a missed line</button>}
              <p className="small muted">{toPrice.length} line{toPrice.length === 1 ? "" : "s"} will update prices. Unmatched lines still count toward purchases/COGS unless skipped — skip non-food items like cleaning supplies, or match them to a supply item.</p>
            </div>
          </>)}
          <div className="no-print"><button className="btn danger sm" onClick={() => confirmDelete(applied ? "this receipt and the prices it set" : "this receipt") && del.mutate(undefined)}>Delete receipt</button></div>
        </div>
      </div>

      {creating !== null && (
        <ItemForm initial={{
          name: lines[creating].suggested_name ?? lines[creating].description,
          kind: lines[creating].suggested_kind ?? "ingredient",
          category: lines[creating].suggested_category ?? "",
          base_unit: lines[creating].suggested_base_unit ?? (UNIT_CODES.includes(lines[creating].unit) ? lines[creating].unit : "each"),
          supplier_id: h.supplier_id } as any}
          onClose={() => setCreating(null)}
          onSaved={async (it) => { await items.refetch(); setLine(creating, { item_id: String(it.id) }); }} />
      )}
    </div>
  );
}
