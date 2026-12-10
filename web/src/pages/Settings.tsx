import { useState } from "react";
import { api, useAct, useGet } from "../api";
import { PageHead, Field, ErrorNote, confirmDelete } from "../components/ui";
import { date } from "../fmt";
import type { Me } from "../main";

export default function Settings({ me }: { me: Me }) {
  const users = useGet<any[]>("/users");
  const [nu, setNu] = useState({ name: "", email: "", password: "", role: "staff" });
  const [pw, setPw] = useState({ current: "", next: "" });
  const add = useAct(() => api("/users", { body: nu }), () => setNu({ name: "", email: "", password: "", role: "staff" }));
  const del = useAct((id: number) => api(`/users/${id}`, { method: "DELETE" }));
  const change = useAct(() => api("/users/me/password", { body: pw }), () => setPw({ current: "", next: "" }));

  return (
    <div className="stack">
      <PageHead title="Settings" />
      <div className="grid g2">
        <div className="card">
          <h3>Team</h3>
          <table className="t"><tbody>{users.data?.map((u) => (
            <tr key={u.id}><td>{u.name}<div className="muted small">{u.email}</div></td><td><span className="badge">{u.role}</span></td>
              <td className="muted small">since {date(u.created_at)}</td>
              <td className="right">{me.role === "owner" && u.id !== me.id && <button className="icon-btn" aria-label="Remove user" onClick={() => confirmDelete(u.name) && del.mutate(u.id)}>✕</button>}</td></tr>
          ))}</tbody></table>
          {me.role === "owner" && (<>
            <hr className="divider" />
            <h3>Add someone</h3>
            <div className="form-grid">
              <Field label="Name"><input type="text" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} /></Field>
              <Field label="Email"><input type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} /></Field>
              <Field label="Temporary password" hint="At least 8 characters"><input type="text" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} /></Field>
              <Field label="Role"><select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}>
                <option value="staff">staff</option><option value="manager">manager</option><option value="owner">owner</option></select></Field>
            </div>
            <button className="btn" style={{ marginTop: 12 }} disabled={add.isPending} onClick={() => add.mutate(undefined)}>Add</button>
            <ErrorNote error={add.error ?? del.error} />
          </>)}
        </div>
        <div className="card">
          <h3>Change your password</h3>
          <div className="stack">
            <Field label="Current password"><input type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
            <Field label="New password" hint="At least 8 characters"><input type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
            <div><button className="btn" disabled={change.isPending} onClick={() => change.mutate(undefined)}>Update password</button></div>
            {change.isSuccess && <div className="alert good">Password updated.</div>}
            <ErrorNote error={change.error} />
          </div>
        </div>
      </div>
    </div>
  );
}
