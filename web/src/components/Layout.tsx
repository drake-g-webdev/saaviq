import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { api, useGet } from "../api";
import type { Me } from "../main";
import Icon from "./Icon";

type Link = { to: string; label: string; icon: string; badge?: "receipts" | "deliveries" };
const NAV: { group: string; links: Link[] }[] = [
  { group: "", links: [{ to: "/", label: "Today", icon: "home" }] },
  { group: "Buy & stock", links: [
    { to: "/inventory", label: "Inventory", icon: "box" },
    { to: "/suppliers", label: "Weekly order lists", icon: "list" },
    { to: "/orders", label: "Orders", icon: "clipboard" },
    { to: "/deliveries", label: "Deliveries", icon: "truck", badge: "deliveries" },
    { to: "/receipts", label: "Scan a receipt", icon: "receipt", badge: "receipts" },
  ] },
  { group: "Menu", links: [{ to: "/recipes", label: "Menu & recipe costs", icon: "cone" }] },
  { group: "Money", links: [
    { to: "/prime-cost", label: "COGS & prime cost", icon: "percent" },
    { to: "/sales", label: "Sales (Toast)", icon: "dollar" },
    { to: "/payroll", label: "Payroll", icon: "users" },
  ] },
];

export default function Layout({ me, onOut }: { me: Me; onOut: () => void }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);
  const dash = useGet<any>("/reports/dashboard");
  const badges: Record<string, number> = {
    receipts: dash.data?.receipts?.filter((r: any) => r.status === "review" || r.status === "failed").length ?? 0,
    deliveries: (dash.data?.packages?.length ?? 0) + (dash.data?.incoming_orders?.length ?? 0),
  };

  return (
    <div className="shell">
      <div className="topbar">
        <button onClick={() => setOpen(true)} aria-label="Open menu"><Icon name="menu" size={20} /></button>
        <img src="/brand/saavedras-wordmark-straight-fullcolor-02.svg" alt="Saavedra's" />
        <span className="iq">IQ</span>
      </div>
      <aside className={`side ${open ? "open" : ""}`} onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
        <NavLink to="/" className="brand">
          <img className="wm" src="/brand/saavedras-wordmark-straight-fullcolor-02.svg" alt="Saavedra's" />
          <span className="iq">IQ</span>
        </NavLink>
        <nav className="nav">
          {NAV.map((g) => (
            <div key={g.group || "top"}>
              {g.group && <div className="nav-group">{g.group}</div>}
              {g.links.map((l) => (
                <NavLink key={l.to} to={l.to} end={l.to === "/"}>
                  <Icon name={l.icon} />
                  {l.label}
                  {l.badge && badges[l.badge] > 0 && <span className="count">{badges[l.badge]}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="side-foot">
          <div className="who">
            <b>{me.name || me.email}</b>
            <div className="row" style={{ gap: 14, marginTop: 4 }}>
              <NavLink to="/settings"><Icon name="gear" size={14} /> Settings</NavLink>
              <button onClick={async () => { await api("/auth/logout", { method: "POST" }); onOut(); }}><Icon name="logout" size={14} /> Sign out</button>
            </div>
          </div>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
