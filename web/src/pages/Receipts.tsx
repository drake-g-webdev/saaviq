import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, useAct, useGet } from "../api";
import { PageHead, Loading, Empty, ErrorNote } from "../components/ui";
import { dateTime, date, money } from "../fmt";

/**
 * Phone photos are large (and HEIC on iPhone). Re-encode images in the browser
 * to a ≤2400px JPEG — small enough to upload fast, sharp enough to read.
 */
async function prepareFile(file: File): Promise<File> {
  if (file.type === "application/pdf") return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("encode failed"))), "image/jpeg", 0.85));
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file; // let the server decide
  }
}

const STATUS: Record<string, [string, string]> = {
  scanning: ["info", "reading…"], review: ["warn", "needs review"], applied: ["good", "applied"], failed: ["bad", "failed"],
};

export default function Receipts() {
  const anyScanning = (rows?: any[]) => rows?.some((r) => r.status === "scanning");
  const { data, isLoading } = useGet<any[]>("/receipts", { refetchInterval: (d) => (d?.some((r) => r.status === "scanning") ? 3000 : false) });
  const nav = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const upload = useAct(async (files: File[]) => {
    let last: any = null;
    for (const f of files) {
      const form = new FormData();
      form.append("file", await prepareFile(f));
      last = await api("/receipts", { form });
    }
    return last;
  }, (r) => r && nav(`/receipts/${r.id}`));

  const onFiles = (list: FileList | null) => list && list.length && upload.mutate([...list]);

  return (
    <div className="stack">
      <PageHead title="Scan a receipt" sub="Snap a photo of a shopping receipt. Claude reads every line, converts it to your standard units, and matches it to inventory — you review, then prices (and stock) update in one tap." />
      <div className={`dropzone ${drag ? "drag" : ""}`} onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); }}>
        <img src="/brand/yak.svg" alt="" />
        <h2 style={{ margin: "6px 0" }}>{upload.isPending ? "Uploading…" : "Take a photo or drop receipts here"}</h2>
        <div className="muted">JPEG, PNG, HEIC from your phone, or PDF</div>
        <input ref={input} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
      </div>
      <ErrorNote error={upload.error} />

      <div className="card">
        <h3>Receipts {anyScanning(data) && <span className="badge info">reading…</span>}</h3>
        {isLoading ? <Loading /> : !data?.length ? <Empty>No receipts yet.</Empty> : (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>#</th><th>Store</th><th>Purchased</th><th>Uploaded</th><th className="right">Lines</th><th className="right">Total</th><th>Status</th></tr></thead>
            <tbody>{data.map((r) => (
              <tr key={r.id} className="click" onClick={() => nav(`/receipts/${r.id}`)}>
                <td className="num">{r.id}</td><td>{r.store_name ?? r.supplier_name ?? <span className="muted">{r.file_name}</span>}</td>
                <td>{date(r.purchased_at)}</td><td className="muted small">{dateTime(r.created_at)}</td>
                <td className="right num">{r.line_count}{r.unmatched > 0 && r.status === "review" && <span className="badge warn" style={{ marginLeft: 6 }}>{r.unmatched} unmatched</span>}</td>
                <td className="right num">{money(r.total)}</td>
                <td><span className={`badge ${STATUS[r.status][0]}`}>{STATUS[r.status][1]}</span></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}
