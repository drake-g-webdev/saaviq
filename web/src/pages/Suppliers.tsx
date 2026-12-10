import { useState } from "react";
import { Link } from "react-router-dom";
import { api, useAct, useGet, type Supplier } from "../api";
import Icon from "../components/Icon";
import { PageHead, Loading, Empty, Modal, Field, ErrorNote, confirmDelete } from "../components/ui";
import { DAYS, money } from "../fmt";

const blank: any = { name: "", kind: "distributor", contact_name: "", phone: "", email: "", website: "", account_no: "", order_days: [], lead_days: "", min_order: "", notes: "", active: true };

function SupplierForm({ s, onClose }: { s?: Supplier | null; onClose: () => void }) {
  const [f, setF] = useState<any>(s ? Object.fromEntries(Object.entries({ ...blank, ...s }).map(([k, v]) => [k, v ?? ""])) : blank);
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const save = useAct(() => s ? api(`/suppliers/${s.id}`, { method: "PUT", body: f }) : api("/suppliers", { body: f }), onClose);
  const del = useAct(() => api(`/suppliers/${s!.id}`, { method: "DELETE" }), onClose);
  return (
    <Modal title={s ? `Edit ${s.name}` : "New supplier"} onClose={onClose} footer={<>
      {s && <button className="btn danger" style={{ marginRight: "auto" }} onClick={() => confirmDelete(s.name) && del.mutate(undefined)}>Delete</button>}
      <button className="btn secondary" onClick={onClose}>Cancel</button>
      <button className="btn" disabled={!f.name || save.isPending} onClick={() => save.mutate(undefined)}>Save</button>
    </>}>
      <div className="form-grid">
        <Field label="Name" className="wide"><input type="text" value={f.name} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
        <Field label="Type"><select value={f.kind} onChange={(e) => set("kind", e.target.value)}>
          {["distributor", "grocery", "online", "farm", "other"].map((k) => <option key={k}>{k}</option>)}</select></Field>
        <Field label="Account #"><input type="text" value={f.account_no} onChange={(e) => set("account_no", e.target.value)} /></Field>
        <Field label="Contact"><input type="text" value={f.contact_name} onChange={(e) => set("contact_name", e.target.value)} /></Field>
        <Field label="Phone"><input type="text" value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
        <Field label="Email"><input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
        <Field label="Website"><input type="text" value={f.website} onChange={(e) => set("website", e.target.value)} /></Field>
        <Field label="Lead time (days)"><input type="number" value={f.lead_days} onChange={(e) => set("lead_days", e.target.value)} /></Field>
        <Field label="Order minimum ($)"><input type="number" step="0.01" value={f.min_order} onChange={(e) => set("min_order", e.target.value)} /></Field>
        <div className="wide"><div className="small muted" style={{ marginBottom: 4 }}>Order days</div>
          <div className="row">{DAYS.map((d, i) => (
            <label key={d} className="field inline"><input type="checkbox" checked={f.order_days.includes(i)}
              onChange={(e) => set("order_days", e.target.checked ? [...f.order_days, i].sort() : f.order_days.filter((x: number) => x !== i))} />{d}</label>))}</div></div>
        <Field label="Notes" className="wide"><textarea value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </div>
      <ErrorNote error={save.error ?? del.error} />
    </Modal>
  );
}

export default function Suppliers() {
  const { data, isLoading } = useGet<Supplier[]>("/suppliers");
  const [edit, setEdit] = useState<Supplier | null | "new">(null);
  const todayDow = new Date().getDay();
  return (
    <div>
      <PageHead title="Weekly order lists" sub="One list per supplier, built from what is below par. Open a list, count the shelf, and turn it into an order.">
        <button className="btn" onClick={() => setEdit("new")}><Icon name="plus" size={16} /> New supplier</button>
      </PageHead>
      {isLoading ? <Loading /> : !data?.length ? (
        <div className="card"><Empty action={<button className="btn" onClick={() => setEdit("new")}>Add a supplier</button>}>No suppliers yet.</Empty></div>
      ) : (
        <div className="grid g3">
          {data.map((s) => (
            <div className="card" key={s.id} style={{ opacity: s.active ? 1 : .6 }}>
              <div className="card-head"><h3>{s.name}</h3><button className="btn ghost sm" onClick={() => setEdit(s)}>Edit</button></div>
              <div className="row small" style={{ marginBottom: 8 }}>
                <span className="badge">{s.kind}</span>
                {s.order_days.map((d) => <span key={d} className={`badge ${d === todayDow ? "orange" : "outline"}`}>{DAYS[d]}</span>)}
              </div>
              <dl className="kv">
                <dt>Items</dt><dd>{s.item_count}</dd>
                {s.contact_name && <><dt>Contact</dt><dd>{s.contact_name}</dd></>}
                {s.phone && <><dt>Phone</dt><dd><a href={`tel:${s.phone}`}>{s.phone}</a></dd></>}
                {s.min_order && <><dt>Minimum</dt><dd>{money(s.min_order)}</dd></>}
                {s.lead_days !== null && <><dt>Lead time</dt><dd>{s.lead_days} days</dd></>}
              </dl>
              <div className="spread" style={{ marginTop: 14 }}>
                {s.below_par ? <span className="badge bad">{s.below_par} below par</span> : <span className="badge good">stocked</span>}
                <Link className="btn sm" to={`/suppliers/${s.id}/order-list`}>Order list →</Link>
              </div>
            </div>
          ))}
        </div>
      )}
      {edit && <SupplierForm s={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
