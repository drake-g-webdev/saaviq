import { useRef, useState } from "react";
import { api, useAct, useGet } from "../api";
import { PageHead, Loading, Empty, ErrorNote, Modal, Field } from "../components/ui";
import { date, money, qty, todayISO, addDaysISO } from "../fmt";

export default function Sales() {
  const [range, setRange] = useState(90);
  const from = addDaysISO(todayISO(), -range);
  const { data, isLoading } = useGet<any[]>(`/sales?from=${from}`);
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<any>(null);
  const [manual, setManual] = useState<any>(null);

  const doPreview = useAct(async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api("/sales/toast/preview", { form });
  }, setPreview);
  const commit = useAct(() => api("/sales/toast/commit", { body: { days: preview.days } }), () => setPreview(null));
  const saveDay = useAct(() => api(`/sales/${manual.business_date}`, { method: "PUT", body: manual }), () => setManual(null));
  const delDay = useAct((d: string) => api(`/sales/${d}`, { method: "DELETE" }));

  const dash = useGet<any>("/reports/dashboard");
  const last = dash.data?.setup?.last_sales_date as string | null | undefined;
  const total = (data ?? []).reduce((s, d) => s + d.net_sales, 0);
  const orders = (data ?? []).reduce((s, d) => s + d.orders, 0);

  return (
    <div className="stack">
      <PageHead title="Sales" sub={<>Import Toast exports daily or weekly. In Toast go to <b>Reports → Sales → Sales summary</b> (or <b>Orders → Order details</b>), choose the dates, and <b>Export → CSV</b>. Re-importing a day replaces it.</>}>
        <button className="btn secondary" onClick={() => setManual({ business_date: todayISO(), net_sales: "", gross_sales: "", discounts: "", tax: "", tips: "", orders: "", guests: "" })}>Enter a day</button>
        <button className="btn" onClick={() => fileRef.current?.click()} disabled={doPreview.isPending}>{doPreview.isPending ? "Reading…" : "Import Toast CSV"}</button>
        <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) doPreview.mutate(f); e.target.value = ""; }} />
      </PageHead>
      <ErrorNote error={doPreview.error} />
      {dash.data && (last
        ? <div className={`alert ${last >= addDaysISO(todayISO(), -1) ? "good" : "warn"}`}>Sales are in through <b>&nbsp;{date(last)}</b>.{last < addDaysISO(todayISO(), -1) && <>&nbsp;Next import: {date(addDaysISO(last, 1))} → yesterday.</>}</div>
        : <div className="alert info">No sales yet. Export a CSV from Toast and import it here — daily or a whole week at once both work.</div>)}

      <div className="spread">
        <div className="tabs" style={{ margin: 0 }}>{[30, 90, 365].map((n) => <button key={n} className={range === n ? "on" : ""} onClick={() => setRange(n)}>Last {n} days</button>)}</div>
        <span className="num">{money(total)} net · {qty(orders, 0)} orders{orders ? ` · ${money(total / orders)} avg check` : ""}</span>
      </div>

      <div className="card">
        {isLoading ? <Loading /> : !data?.length ? <Empty>No sales in this range.</Empty> : (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Date</th><th className="right">Gross</th><th className="right">Discounts</th><th className="right">Net sales</th><th className="right">Tax</th><th className="right">Tips</th><th className="right">Orders</th><th className="right">Guests</th><th>Source</th><th></th></tr></thead>
            <tbody>{data.map((d) => (
              <tr key={d.business_date}>
                <td className="nowrap">{date(d.business_date)}</td>
                <td className="right num">{money(d.gross_sales)}</td><td className="right num">{money(d.discounts)}</td>
                <td className="right num"><b>{money(d.net_sales)}</b></td><td className="right num">{money(d.tax)}</td><td className="right num">{money(d.tips)}</td>
                <td className="right num">{d.orders}</td><td className="right num">{d.guests || "—"}</td>
                <td><span className="badge">{d.source === "toast_csv" ? "Toast" : "manual"}</span></td>
                <td className="nowrap"><button className="btn ghost sm" onClick={() => setManual({ ...d })}>Edit</button>
                  <button className="icon-btn" aria-label="Delete day" onClick={() => window.confirm(`Delete sales for ${d.business_date}?`) && delDay.mutate(d.business_date)}>✕</button></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>

      {preview && (
        <Modal title="Import Toast sales" wide onClose={() => setPreview(null)} footer={<>
          <button className="btn secondary" onClick={() => setPreview(null)}>Cancel</button>
          <button className="btn" disabled={commit.isPending || !preview.days.length} onClick={() => commit.mutate(undefined)}>Import {preview.days.length} day{preview.days.length === 1 ? "" : "s"}</button></>}>
          <p className="muted" style={{ marginTop: 0 }}>
            Read {preview.rowCount} rows{preview.perOrder ? " (one per order — summed by day, orders counted)" : ""}{preview.skipped ? `, skipped ${preview.skipped} without a date (totals rows)` : ""}.
            Columns used: {Object.entries(preview.mapping).map(([k, v]) => `${k} ← “${v}”`).join(", ")}.
          </p>
          {preview.existing.length > 0 && <div className="alert warn">{preview.existing.length} of these days already exist and will be replaced.</div>}
          <div className="table-wrap" style={{ maxHeight: 360, overflowY: "auto" }}><table className="t">
            <thead><tr><th>Date</th><th className="right">Gross</th><th className="right">Discounts</th><th className="right">Net</th><th className="right">Tax</th><th className="right">Tips</th><th className="right">Orders</th></tr></thead>
            <tbody>{preview.days.map((d: any) => (
              <tr key={d.business_date}><td>{date(d.business_date)}{preview.existing.includes(d.business_date) && <span className="badge warn" style={{ marginLeft: 6 }}>replace</span>}</td>
                <td className="right num">{money(d.gross_sales)}</td><td className="right num">{money(d.discounts)}</td><td className="right num">{money(d.net_sales)}</td>
                <td className="right num">{money(d.tax)}</td><td className="right num">{money(d.tips)}</td><td className="right num">{d.orders}</td></tr>))}</tbody>
          </table></div>
          <ErrorNote error={commit.error} />
        </Modal>
      )}

      {manual && (
        <Modal title="Sales for a day" onClose={() => setManual(null)} footer={<>
          <button className="btn secondary" onClick={() => setManual(null)}>Cancel</button>
          <button className="btn" disabled={manual.net_sales === "" || saveDay.isPending} onClick={() => saveDay.mutate(undefined)}>Save</button></>}>
          <div className="form-grid">
            <Field label="Date"><input type="date" value={manual.business_date} onChange={(e) => setManual({ ...manual, business_date: e.target.value })} /></Field>
            {[["net_sales", "Net sales"], ["gross_sales", "Gross sales"], ["discounts", "Discounts"], ["tax", "Tax"], ["tips", "Tips"], ["orders", "Orders"], ["guests", "Guests"]].map(([k, l]) => (
              <Field key={k} label={l}><input type="number" step="0.01" value={manual[k]} onChange={(e) => setManual({ ...manual, [k]: e.target.value })} /></Field>))}
          </div>
          <ErrorNote error={saveDay.error} />
        </Modal>
      )}
    </div>
  );
}
