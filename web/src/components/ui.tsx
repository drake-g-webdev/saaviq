import { useEffect, type ReactNode } from "react";
import Icon from "./Icon";

export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="row no-print">{children}</div>}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = ""; };
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="spread" style={{ marginBottom: 14 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={20} /></button>
        </div>
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children, className = "", hint }: { label: string; children: ReactNode; className?: string; hint?: ReactNode }) {
  return (
    <label className={`field ${className}`}>
      <span>{label}</span>
      {children}
      {hint && <span className="muted small">{hint}</span>}
    </label>
  );
}

export function Stat({ label, value, delta, hero }: { label: string; value: ReactNode; delta?: ReactNode; hero?: boolean }) {
  return (
    <div className={`card stat ${hero ? "hero" : ""}`}>
      <div className="label">{label}</div>
      <div className="value num">{value}</div>
      {delta && <div className="delta">{delta}</div>}
    </div>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <img src="/brand/yak.svg" alt="" />
      <div>{children}</div>
      {action && <div style={{ marginTop: 12 }}>{action}</div>}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="alert bad">{(error as Error).message ?? String(error)}</div>;
}

export function Loading() {
  return <div className="muted" style={{ padding: 24 }}>Loading…</div>;
}

const KIND_BADGE: Record<string, string> = { ingredient: "", packaging: "info", supply: "warn", recipe: "orange", "menu item": "black" };
export function KindBadge({ kind }: { kind: string }) {
  return <span className={`badge ${KIND_BADGE[kind] ?? ""}`}>{kind === "recipe" ? "sub-recipe" : kind}</span>;
}

/** Cost % colouring: green under 28%, amber to 35%, red above. Always paired with the number. */
export function CostPct({ value }: { value: number | null }) {
  if (value === null || value === undefined) return <span className="muted">—</span>;
  const cls = value <= 0.28 ? "good" : value <= 0.35 ? "warn" : "bad";
  return <span className={`badge ${cls} num`}>{(value * 100).toFixed(1)}%</span>;
}

export function confirmDelete(what: string) {
  return window.confirm(`Delete ${what}? This can't be undone.`);
}
