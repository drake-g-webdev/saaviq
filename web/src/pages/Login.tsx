import { useState } from "react";
import { api } from "../api";
import type { Me } from "../main";

export default function Login({ onIn }: { onIn: (m: Me) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setErr(null);
        try { onIn(await api<Me>("/auth/login", { body: { email, password } })); }
        catch (x: any) { setErr(x.message); }
        finally { setBusy(false); }
      }}>
        <img src="/brand/lockup.svg" alt="Saavedra's Sandwiches & Scoops" />
        <div className="tag"><span>IQ</span></div>
        <p className="muted small" style={{ textAlign: "center", marginTop: -8 }}>The back office for Saavedra's Sandwiches &amp; Scoops</p>
        <div className="stack">
          <label className="field"><span>Email</span>
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
          <label className="field"><span>Password</span>
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          {err && <div className="alert bad">{err}</div>}
          <button className="btn" style={{ width: "100%", justifyContent: "center" }} disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </div>
      </form>
    </div>
  );
}
