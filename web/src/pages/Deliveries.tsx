import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Icon from "../components/Icon";
import { api, useAct, useGet } from "../api";
import { PageHead, Loading, Empty, Modal, Field, ErrorNote, confirmDelete } from "../components/ui";
import { addDaysISO, date, dateTime, money, shortDate, todayISO } from "../fmt";

const CARRIERS = ["", "USPS", "UPS", "FedEx", "DHL", "Amazon", "OnTrac", "Carlile", "Lynden", "Alaska Air Cargo", "Other"];
/** Freight forwarders tracked by hand through their own portal. */
const FREIGHT = new Set(["Carlile", "Lynden", "Alaska Air Cargo", "Amazon"]);
const STATUSES = [["ordered", "Ordered"], ["in_transit", "In transit"], ["out_for_delivery", "Out for delivery"], ["delivered", "Delivered"], ["exception", "Problem"]] as const;
const STATUS_BADGE: Record<string, string> = { ordered: "", in_transit: "info", out_for_delivery: "orange", delivered: "good", exception: "bad" };

export function PackageForm({ pkg, initial, onClose }: { pkg?: any; initial?: any; onClose: () => void }) {
  const [f, setF] = useState<any>(() => pkg
    ? Object.fromEntries(Object.entries(pkg).map(([k, v]) => [k, v ?? ""]))
    : { description: "", vendor: "", carrier: "", tracking_number: "", tracking_link: "", order_id: "", status: "ordered", ordered_at: todayISO(), expected_date: "", delivered_at: "", cost: "", notes: "", ...initial });
  const freight = FREIGHT.has(f.carrier);
  const portal = f.carrier === "Carlile" ? "MyConnect" : f.carrier === "Amazon" ? "Amazon's order page" : "their portal";
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const [guess, setGuess] = useState<string | null>(null);
  const tracking = useGet<{ enabled: boolean }>("/packages/tracking");
  const save = useAct(() => pkg ? api(`/packages/${pkg.id}`, { method: "PUT", body: f }) : api("/packages", { body: f }), onClose);
  const del = useAct(() => api(`/packages/${pkg.id}`, { method: "DELETE" }), onClose);
  return (
    <Modal title={pkg ? "Edit package" : "Track a package"} onClose={onClose} footer={<>
      {pkg && <button className="btn danger" style={{ marginRight: "auto" }} onClick={() => confirmDelete("this package") && del.mutate(undefined)}>Delete</button>}
      <button className="btn secondary" onClick={onClose}>Cancel</button>
      <button className="btn" disabled={!f.description || !f.tracking_number || save.isPending} onClick={() => save.mutate(undefined)}>Save</button></>}>
      <div className="form-grid">
        <Field label="What is it?" className="wide"><input type="text" value={f.description} placeholder="Pint containers, 2 cases" onChange={(e) => set("description", e.target.value)} autoFocus /></Field>
        <Field label="Tracking number" className="wide" hint={!f.carrier && guess ? `Looks like ${guess}` : undefined}>
          <input type="text" value={f.tracking_number} onChange={(e) => set("tracking_number", e.target.value)}
            onBlur={async () => { if (f.tracking_number) setGuess((await api<any>(`/packages/detect?tn=${encodeURIComponent(f.tracking_number)}`)).carrier); }} />
        </Field>
        <Field label="Carrier"><select value={f.carrier} onChange={(e) => set("carrier", e.target.value)}>
          {CARRIERS.map((c) => <option key={c} value={c}>{c || (guess ? `Auto (${guess})` : "Auto-detect")}</option>)}</select></Field>
        <Field label={freight ? `Tracking link (${portal})` : "Tracking link (optional)"} className="wide"
          hint={freight ? `${f.carrier} can't be tracked automatically. Paste the shipment's link from ${portal} and it opens with one click, so everything stays in one place.`
            : "Only if you want a different page than the carrier's usual tracking page."}>
          <input type="url" value={f.tracking_link} placeholder="https://…" onChange={(e) => set("tracking_link", e.target.value)} /></Field>
        <Field label="From (vendor)"><input type="text" value={f.vendor} onChange={(e) => set("vendor", e.target.value)} /></Field>
        <Field label="Status" hint={tracking.data?.enabled && f.auto_track !== false && !freight ? "Filled in from the carrier" : undefined}>
          <select value={f.status} onChange={(e) => set("status", e.target.value)}>
          {STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Ordered"><input type="date" value={f.ordered_at} onChange={(e) => set("ordered_at", e.target.value)} /></Field>
        <Field label="Expected"><input type="date" value={f.expected_date} onChange={(e) => set("expected_date", e.target.value)} /></Field>
        <Field label="Cost ($)"><input type="number" step="0.01" value={f.cost} onChange={(e) => set("cost", e.target.value)} /></Field>
        <Field label="Notes" className="wide"><textarea value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
        {tracking.data?.enabled && !freight && <label className="field inline wide"><input type="checkbox" checked={f.auto_track !== false}
          onChange={(e) => set("auto_track", e.target.checked)} /> Update status and arrival date automatically from the carrier</label>}
      </div>
      <ErrorNote error={save.error ?? del.error} />
    </Modal>
  );
}

type Row = { key: string; type: "package" | "order"; when: string | null; delivered: boolean; data: any };

function bucket(r: Row, today: string) {
  if (r.delivered) return "Delivered";
  if (!r.when) return "No date yet";
  if (r.when < today) return "Late";
  if (r.when === today) return "Arriving today";
  if (r.when <= addDaysISO(today, 7)) return "This week";
  return "Later";
}
const ORDER = ["Late", "Arriving today", "This week", "Later", "No date yet", "Delivered"];

export default function Deliveries() {
  const pk = useGet<any[]>("/packages");
  const ord = useGet<any[]>("/orders?status=placed");
  const [params, setParams] = useSearchParams();
  const [edit, setEdit] = useState<any>(params.get("add") ? "new" : null);
  const [showDelivered, setShowDelivered] = useState(false);
  const setStatus = useAct(({ id, status }: { id: number; status: string }) => api(`/packages/${id}/status`, { method: "PATCH", body: { status } }));
  const tracking = useGet<{ enabled: boolean }>("/packages/tracking");
  const auto = !!tracking.data?.enabled;
  const refreshAll = useAct(() => api<{ checked: number }>("/packages/refresh", { method: "POST" }));
  const refreshOne = useAct((id: number) => api(`/packages/${id}/refresh`, { method: "POST" }));
  const lastCheck = (pk.data ?? []).reduce<string | null>((m, p) => (p.checked_at && (!m || p.checked_at > m) ? p.checked_at : m), null);
  const today = todayISO();
  const recent = addDaysISO(today, -14);

  const rows: Row[] = [
    ...(pk.data ?? []).filter((p) => p.status !== "delivered" || (showDelivered && (p.delivered_at ?? "") >= recent))
      .map((p) => ({ key: `p${p.id}`, type: "package" as const, when: p.expected_date, delivered: p.status === "delivered", data: p })),
    ...(ord.data ?? []).map((o) => ({ key: `o${o.id}`, type: "order" as const, when: o.expected_date, delivered: false, data: o })),
  ];
  const groups = ORDER.map((g) => ({ g, rows: rows.filter((r) => bucket(r, today) === g).sort((a, b) => (a.when ?? "").localeCompare(b.when ?? "")) }))
    .filter((x) => x.rows.length);
  const close = () => { setEdit(null); if (params.get("add")) setParams({}, { replace: true }); };

  return (
    <div>
      <PageHead title="Deliveries" sub={auto
        ? "Every package and supplier order that's on the way, sorted by when it lands. Paste a tracking number and the status updates itself from the carrier."
        : "Every package and supplier order that's on the way, sorted by when it lands. Paste a tracking number and the carrier is detected for you."}>
        {auto && <button className="btn secondary" disabled={refreshAll.isPending} onClick={() => refreshAll.mutate(undefined)}>
          <Icon name="refresh" /> {refreshAll.isPending ? "Checking…" : "Check now"}</button>}
        <button className="btn" onClick={() => setEdit("new")}><Icon name="plus" /> Track a package</button>
      </PageHead>
      {tracking.data && !auto && <div className="alert info" style={{ marginBottom: 12 }}><Icon name="truck" />
        <span>Statuses are updated by hand right now. To have them update automatically from UPS, FedEx, USPS, DHL and others, add an EasyPost API key (<code>EASYPOST_API_KEY</code>) to the server settings.</span></div>}
      <ErrorNote error={refreshAll.error ?? refreshOne.error} />
      <EmailPanel />
      <div className="spread" style={{ marginBottom: 12 }}>
        <span className="muted">{rows.filter((r) => !r.delivered).length} on the way
          {auto && lastCheck && <> · carriers last checked {dateTime(lastCheck)}</>}</span>
        <label className="field inline"><input type="checkbox" checked={showDelivered} onChange={(e) => setShowDelivered(e.target.checked)} /> Show delivered (last 2 weeks)</label>
      </div>
      <div className="card">
        {pk.isLoading || ord.isLoading ? <Loading /> : groups.length === 0
          ? <Empty action={<button className="btn" onClick={() => setEdit("new")}>Add a tracking number</button>}>Nothing on the way right now.</Empty>
          : groups.map(({ g, rows }) => (
            <div key={g}>
              <div className="when">{g}{g === "Late" && <span className="badge bad">check on these</span>}<span className="muted small" style={{ textTransform: "none", fontFamily: "var(--sans)" }}>{rows.length}</span></div>
              {rows.map((r) => r.type === "package" ? <PackageRow key={r.key} p={r.data} auto={auto} onEdit={() => setEdit(r.data)}
                refreshing={refreshOne.isPending && refreshOne.variables === r.data.id} onRefresh={() => refreshOne.mutate(r.data.id)}
                onStatus={(status) => setStatus.mutate({ id: r.data.id, status })} /> : <OrderRow key={r.key} o={r.data} />)}
            </div>
          ))}
      </div>
      <p className="muted small">{auto ? "Open packages are checked with the carrier every couple of hours, and once delivered they stop being checked. You can still change a status by hand. " : "Tracking links open the carrier's live status page. "}
        Supplier orders show up here once they're marked as placed. Receive them to add the stock and prices.</p>
      {edit && <PackageForm pkg={edit === "new" ? null : edit} onClose={close} />}
    </div>
  );
}

function PackageRow({ p, auto, refreshing, onEdit, onStatus, onRefresh }: {
  p: any; auto: boolean; refreshing: boolean; onEdit: () => void; onStatus: (s: string) => void; onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const events: { at: string | null; text: string; where: string | null }[] = p.events ?? [];
  const tracked = auto && p.auto_track;
  return (<>
    <div className="delivery">
      <div className="ic"><Icon name={p.manual_carrier ? "truck" : "package"} size={22} /></div>
      <div style={{ minWidth: 0 }}>
        <b>{p.description}</b>
        <div className="muted small">
          {[p.vendor, p.expected_date && (p.status === "delivered" ? `delivered ${shortDate(p.delivered_at)}` : `expected ${date(p.expected_date)}`), p.cost ? money(p.cost) : null].filter(Boolean).join(" · ")}
          {p.order_id && <> · <Link to={`/orders/${p.order_id}`}>order #{p.order_id}</Link></>}
          {p.source === "email" && <> · <span className="badge info" title="Added from a shipping email">from email</span></>}
        </div>
        <div className="small row" style={{ gap: 6 }}>
          <a href={p.tracking_url} target="_blank" rel="noreferrer">{p.carrier} <span className="num">{p.tracking_number}</span> <Icon name="external" size={12} /></a>
          <CopyButton text={p.tracking_number} />
          {p.manual_carrier && <span className="muted">· {p.tracking_link ? `opens ${p.carrier === "Carlile" ? "MyConnect" : "their portal"}` : "tracked by hand"}</span>}
        </div>
        {p.manual_carrier && !p.tracking_link && p.status !== "delivered" && <div className="small muted">
          Paste the {p.carrier === "Carlile" ? "MyConnect" : "tracking"} link with <button className="linkish" onClick={onEdit}>Edit</button> to open it in one click.</div>}
        {tracked && p.last_event && <div className="small">
          <b>{p.last_event}</b>{p.last_location && <> · {p.last_location}</>}{p.last_event_at && <span className="muted"> · {dateTime(p.last_event_at)}</span>}
          {events.length > 1 && <> · <button className="linkish" onClick={() => setOpen(!open)}>{open ? "Hide history" : `History (${events.length})`}</button></>}
        </div>}
        {tracked && !p.last_event && p.status !== "delivered" && <div className="small muted">
          {p.tracking_error ? <><Icon name="alert" size={12} /> Couldn't auto-track: {p.tracking_error}</> : p.checked_at ? "No scans from the carrier yet" : "Checking with the carrier…"}
        </div>}
      </div>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <select value={p.status} className={`badge ${STATUS_BADGE[p.status]}`} style={{ width: "auto" }} aria-label="Status" onChange={(e) => onStatus(e.target.value)}>
          {STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <label className={`arrived-check${p.status === "delivered" ? " on" : ""}`} title={p.status === "delivered" ? "Uncheck if it hasn't actually arrived" : "Check when it shows up"}>
          <input type="checkbox" checked={p.status === "delivered"} onChange={(e) => onStatus(e.target.checked ? "delivered" : "in_transit")} />
          {p.status === "delivered" ? "Arrived" : "Arrived?"}
        </label>
        {tracked && p.status !== "delivered" && <button className="btn ghost sm" aria-label="Check with the carrier now" title="Check with the carrier now"
          disabled={refreshing} onClick={onRefresh}><Icon name="refresh" size={14} /></button>}
        <button className="btn ghost sm" onClick={onEdit}>Edit</button>
      </div>
    </div>
    {open && <ol className="track-history">
      {events.map((e, i) => <li key={i}><span className="muted small">{e.at ? dateTime(e.at) : ""}</span> {e.text}{e.where && <span className="muted"> · {e.where}</span>}</li>)}
    </ol>}
  </>);
}

const RESULT: Record<string, [string, string]> = {
  created: ["good", "added"], updated: ["info", "updated"], skipped: ["warn", "needs a look"], failed: ["bad", "couldn't read"],
};

/** Shipping emails sent to the SaavIQ mailbox: where to send them, when it last checked, what came in. */
function EmailPanel() {
  const em = useGet<any>("/packages/email");
  const check = useAct(() => api<{ handled: number }>("/packages/email/check", { method: "POST" }));
  const [open, setOpen] = useState(false);
  if (!em.data) return null;
  const d = em.data;
  if (!d.enabled) return null;
  return (
    <div className="card flat" style={{ marginBottom: 12 }}>
      <div className="spread">
        <div className="row" style={{ gap: 10 }}>
          <Icon name="receipt" />
          <div>
            <b>Shipping emails</b> <span className="muted small">· send or forward them to <span className="num">{d.address}</span></span>
            <div className="muted small">
              Checked every 6 hours{d.last_check ? `, last ${dateTime(d.last_check)}` : ""}
              {check.data && <> · {check.data.handled ? `${check.data.handled} new email${check.data.handled === 1 ? "" : "s"} handled` : "no new emails"}</>}
              {d.recent.length > 0 && <> · <button className="linkish" onClick={() => setOpen(!open)}>{open ? "Hide recent" : `Recent (${d.recent.length})`}</button></>}
            </div>
          </div>
        </div>
        <button className="btn secondary sm" disabled={check.isPending} onClick={() => check.mutate(undefined)}>
          <Icon name="refresh" size={14} /> {check.isPending ? "Checking…" : "Check email now"}</button>
      </div>
      {d.last_error && <div className="alert bad" style={{ marginTop: 10 }}><Icon name="alert" /><span>{d.last_error}</span></div>}
      <ErrorNote error={check.error} />
      {open && <table className="t" style={{ marginTop: 10 }}><tbody>{d.recent.map((r: any) => (
        <tr key={r.id}>
          <td className="nowrap small muted">{dateTime(r.received_at ?? r.created_at)}</td>
          <td className="small">{r.subject || "(no subject)"}<div className="muted">{r.from_addr}{r.note ? ` · ${r.note}` : ""}</div></td>
          <td className="right"><span className={`badge ${RESULT[r.result]?.[0] ?? ""}`}>{RESULT[r.result]?.[1] ?? r.result}</span></td>
        </tr>))}</tbody></table>}
      {open && d.recent.some((r: any) => r.result === "skipped" || r.result === "failed") && <p className="muted small" style={{ marginBottom: 0 }}>
        Emails marked "needs a look" had no tracking or order number SaavIQ could use. They're in the "SaavIQ Needs a look" folder of the mailbox; add those packages by hand.</p>}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return <button className="linkish small" title="Copy the tracking number" onClick={async () => {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* clipboard blocked */ }
  }}>{done ? "copied" : "copy #"}</button>;
}

function OrderRow({ o }: { o: any }) {
  return (
    <div className="delivery">
      <div className="ic order"><Icon name="clipboard" size={22} /></div>
      <div style={{ minWidth: 0 }}>
        <b>{o.supplier_name ?? "Supplier"} order #{o.id}</b>
        <div className="muted small">{[`${o.line_count} item${o.line_count === 1 ? "" : "s"}`, money(o.total), o.expected_date ? `expected ${date(o.expected_date)}` : "no delivery date set",
          o.package_count ? `${o.package_count} tracked package${o.package_count === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ")}</div>
      </div>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Link className="btn secondary sm" to={`/orders/${o.id}?receive=1`}>Receive…</Link>
      </div>
    </div>
  );
}
