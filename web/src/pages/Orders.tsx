import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, useAct, useGet, type Supplier } from "../api";
import Icon from "../components/Icon";
import { PageHead, Loading, Empty, Modal, Field, ErrorNote } from "../components/ui";
import { date, money } from "../fmt";

export const ORDER_BADGE: Record<string, string> = { draft: "", placed: "info", received: "good", cancelled: "bad" };

export default function Orders() {
  const [status, setStatus] = useState("");
  const { data, isLoading } = useGet<any[]>(`/orders${status ? `?status=${status}` : ""}`);
  const suppliers = useGet<Supplier[]>("/suppliers");
  const [newOpen, setNewOpen] = useState(false);
  const [sup, setSup] = useState("");
  const nav = useNavigate();
  const create = useAct(() => api<any>("/orders", { body: { supplier_id: sup || null, lines: [] } }), (o) => nav(`/orders/${o.id}`));

  return (
    <div>
      <PageHead title="Orders" sub="Purchase orders to suppliers. Receiving an order adds it to stock, records prices, and counts toward COGS.">
        <button className="btn" onClick={() => setNewOpen(true)}><Icon name="plus" size={16} /> New order</button>
      </PageHead>
      <div className="tabs">
        {[["", "All"], ["draft", "Drafts"], ["placed", "Placed"], ["received", "Received"]].map(([k, l]) =>
          <button key={k} className={status === k ? "on" : ""} onClick={() => setStatus(k)}>{l}</button>)}
      </div>
      <div className="card">
        {isLoading ? <Loading /> : !data?.length ? <Empty>No orders yet. Start one from a supplier's order list.</Empty> : (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>#</th><th>Supplier</th><th>Status</th><th>Ordered</th><th>Expected</th><th className="right">Lines</th><th className="right">Total</th></tr></thead>
            <tbody>{data.map((o) => (
              <tr key={o.id} className="click" onClick={() => nav(`/orders/${o.id}`)}>
                <td className="num">{o.id}</td><td>{o.supplier_name ?? "—"}</td>
                <td><span className={`badge ${ORDER_BADGE[o.status]}`}>{o.status}</span>{o.package_count > 0 && <span className="badge" style={{ marginLeft: 4 }}>▣ {o.package_count}</span>}</td>
                <td>{date(o.order_date)}</td><td>{o.status === "received" ? `rcvd ${date(o.received_at)}` : date(o.expected_date)}</td>
                <td className="right num">{o.line_count}</td><td className="right num">{money(o.total)}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
      {newOpen && (
        <Modal title="New order" onClose={() => setNewOpen(false)} footer={<>
          <button className="btn secondary" onClick={() => setNewOpen(false)}>Cancel</button>
          <button className="btn" onClick={() => create.mutate(undefined)}>Create</button></>}>
          <Field label="Supplier"><select value={sup} onChange={(e) => setSup(e.target.value)}>
            <option value="">— none —</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <ErrorNote error={create.error} />
        </Modal>
      )}
    </div>
  );
}
