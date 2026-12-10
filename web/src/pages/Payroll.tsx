import { useState } from "react";
import { api, useAct, useGet } from "../api";
import Icon from "../components/Icon";
import { PageHead, Loading, Empty, Modal, Field, ErrorNote, confirmDelete } from "../components/ui";
import { date, money, qty, todayISO, addDaysISO } from "../fmt";

/** New pay period: picks up the day after the last one, with the same length (default: two weeks ending today). */
function blank(prev?: any) {
  let start = addDaysISO(todayISO(), -13), end = todayISO();
  if (prev) {
    const len = Math.round((Date.parse(prev.period_end) - Date.parse(prev.period_start)) / 86_400_000);
    start = addDaysISO(prev.period_end, 1);
    end = addDaysISO(start, len);
  }
  return { period_start: start, period_end: end, gross_wages: "", employer_taxes: "", benefits: "", other: "", hours: "", notes: "" };
}

export default function Payroll() {
  const { data, isLoading } = useGet<any[]>("/payroll");
  const [edit, setEdit] = useState<any>(null);
  const save = useAct(() => edit.id ? api(`/payroll/${edit.id}`, { method: "PUT", body: edit }) : api("/payroll", { body: edit }), () => setEdit(null));
  const del = useAct(() => api(`/payroll/${edit.id}`, { method: "DELETE" }), () => setEdit(null));
  const latest = (data ?? []).reduce((a: any, p: any) => (!a || p.period_end > a.period_end ? p : a), null);
  const total = edit ? ["gross_wages", "employer_taxes", "benefits", "other"].reduce((s, k) => s + (Number(edit[k]) || 0), 0) : 0;

  return (
    <div>
      <PageHead title="Payroll" sub="Enter each pay period's labor cost. It's spread evenly across the days in the period, so weekly and monthly prime cost line up with sales.">
        <button className="btn" onClick={() => setEdit(blank(latest))}><Icon name="plus" size={16} /> Add pay period</button>
      </PageHead>
      {latest && <p className="muted" style={{ marginTop: -8 }}>Entered through <b>{date(latest.period_end)}</b>. The next period starts {date(addDaysISO(latest.period_end, 1))}.</p>}
      <div className="card">
        {isLoading ? <Loading /> : !data?.length ? <Empty action={<button className="btn" onClick={() => setEdit(blank(latest))}>Add a pay period</button>}>No payroll entered yet.</Empty> : (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Period</th><th className="right">Gross wages</th><th className="right">Employer taxes</th><th className="right">Benefits</th><th className="right">Other</th><th className="right">Total labor</th><th className="right">Hours</th><th className="right">Per hour</th></tr></thead>
            <tbody>{data.map((p) => (
              <tr key={p.id} className="click" onClick={() => setEdit(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v ?? ""])))}>
                <td className="nowrap">{date(p.period_start)} – {date(p.period_end)}{p.notes && <div className="muted small">{p.notes}</div>}</td>
                <td className="right num">{money(p.gross_wages)}</td><td className="right num">{money(p.employer_taxes)}</td>
                <td className="right num">{money(p.benefits)}</td><td className="right num">{money(p.other)}</td>
                <td className="right num"><b>{money(p.total)}</b></td>
                <td className="right num">{p.hours ? qty(p.hours) : "—"}</td>
                <td className="right num">{p.hours ? money(p.total / p.hours) : "—"}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
      {edit && (
        <Modal title={edit.id ? "Edit pay period" : "Add pay period"} onClose={() => setEdit(null)} footer={<>
          {edit.id && <button className="btn danger" style={{ marginRight: "auto" }} onClick={() => confirmDelete("this pay period") && del.mutate(undefined)}>Delete</button>}
          <button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button>
          <button className="btn" disabled={save.isPending} onClick={() => save.mutate(undefined)}>Save</button></>}>
          <div className="form-grid">
            <Field label="Period start"><input type="date" value={edit.period_start} onChange={(e) => setEdit({ ...edit, period_start: e.target.value })} /></Field>
            <Field label="Period end"><input type="date" value={edit.period_end} onChange={(e) => setEdit({ ...edit, period_end: e.target.value })} /></Field>
            <Field label="Gross wages ($)" hint="Including tips paid through payroll if you count them as labor"><input type="number" step="0.01" value={edit.gross_wages} onChange={(e) => setEdit({ ...edit, gross_wages: e.target.value })} /></Field>
            <Field label="Employer payroll taxes ($)"><input type="number" step="0.01" value={edit.employer_taxes} onChange={(e) => setEdit({ ...edit, employer_taxes: e.target.value })} /></Field>
            <Field label="Benefits ($)"><input type="number" step="0.01" value={edit.benefits} onChange={(e) => setEdit({ ...edit, benefits: e.target.value })} /></Field>
            <Field label="Other labor cost ($)" hint="Workers' comp, payroll fees…"><input type="number" step="0.01" value={edit.other} onChange={(e) => setEdit({ ...edit, other: e.target.value })} /></Field>
            <Field label="Hours worked"><input type="number" step="0.25" value={edit.hours} onChange={(e) => setEdit({ ...edit, hours: e.target.value })} /></Field>
            <Field label="Notes" className="wide"><input type="text" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
          </div>
          <p className="num">Total labor: <b>{money(total)}</b></p>
          <ErrorNote error={save.error ?? del.error} />
        </Modal>
      )}
    </div>
  );
}
