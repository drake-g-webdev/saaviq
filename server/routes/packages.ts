import { Router } from "express";
import { z } from "zod";
import { q, one, today } from "../db.js";
import { h, id, HttpError, optNum, optStr, optDate } from "../util.js";
import { refreshPackage, refreshDue, trackingEnabled } from "../services/tracking.js";

const r = Router();

export const CARRIERS = ["USPS", "UPS", "FedEx", "DHL", "Amazon", "OnTrac", "Carlile", "Lynden", "Alaska Air Cargo", "Other"] as const;
/** Freight carriers the tracking service can't follow: tracked by hand, with a link to their own portal. */
export const MANUAL_CARRIERS = new Set(["Carlile", "Lynden", "Alaska Air Cargo"]);

/** Best-effort carrier guess from the tracking number format. */
export function detectCarrier(tn: string): string | null {
  const t = tn.replace(/\s+/g, "").toUpperCase();
  if (/^1Z[0-9A-Z]{16}$/.test(t)) return "UPS";
  if (/^TBA\d{9,}$/.test(t)) return "Amazon";
  if (/^(94|93|92|95|94)\d{18,20}$/.test(t) || /^[A-Z]{2}\d{9}US$/.test(t)) return "USPS";
  if (/^\d{12}$|^\d{15}$|^\d{20}$/.test(t)) return "FedEx";
  if (/^\d{10}$/.test(t)) return "DHL";
  return null;
}

export function trackingUrl(carrier: string, tn: string, link?: string | null): string | null {
  if (link) return link;
  const t = encodeURIComponent(tn.replace(/\s+/g, ""));
  switch (carrier) {
    case "USPS": return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${t}`;
    case "UPS": return `https://www.ups.com/track?tracknum=${t}`;
    case "FedEx": return `https://www.fedex.com/fedextrack/?trknbr=${t}`;
    case "DHL": return `https://www.dhl.com/us-en/home/tracking/tracking-express.html?tracking-id=${t}`;
    case "Amazon": return `https://www.amazon.com/progress-tracker/package?trackingId=${t}`;
    case "OnTrac": return `https://www.ontrac.com/tracking/?number=${t}`;
    case "Carlile": return "https://www.carlile.biz/track-your-shipment/";
    case "Alaska Air Cargo": return `https://www.alaskacargo.com/tracking?awb=${t}`;
    default: return `https://www.google.com/search?q=${t}+tracking`;
  }
}

const Body = z.object({
  description: z.string().trim().min(1),
  vendor: optStr,
  carrier: z.string().optional().default(""),
  tracking_number: z.string().trim().min(1),
  order_id: optNum,
  status: z.enum(["ordered", "in_transit", "out_for_delivery", "delivered", "exception"]).default("ordered"),
  ordered_at: optDate,
  expected_date: optDate,
  delivered_at: optDate,
  cost: optNum,
  notes: optStr,
  auto_track: z.boolean().optional().default(true),
  /** A tracking page to open instead of the carrier's usual one (e.g. a Carlile MyConnect link). */
  tracking_link: z.preprocess((v) => {
    if (typeof v !== "string" || !v.trim()) return null;
    const s = v.trim();
    return /^[a-z]+:/i.test(s) ? s : `https://${s}`;
  }, z.string().url().refine((u) => /^https?:\/\//i.test(u), "Tracking link must be a web address").nullable()).optional().default(null),
});

const withUrl = (p: any) => (p ? { ...p, tracking_url: trackingUrl(p.carrier, p.tracking_number, p.tracking_link), manual_carrier: MANUAL_CARRIERS.has(p.carrier) } : p);

r.get("/", h(async (_req, res) => {
  const rows = await q(`SELECT p.*, o.id AS order_ref, s.name AS order_supplier FROM packages p
    LEFT JOIN orders o ON o.id=p.order_id LEFT JOIN suppliers s ON s.id=o.supplier_id
    ORDER BY (p.status='delivered'), p.expected_date NULLS LAST, p.id DESC LIMIT 500`);
  res.json(rows.map(withUrl));
}));

r.get("/tracking", h(async (_req, res) => {
  res.json({ enabled: trackingEnabled(), provider: "EasyPost" });
}));

/** Check every open package with the carrier right now. */
r.post("/refresh", h(async (_req, res) => {
  if (!trackingEnabled()) throw new HttpError(400, "Automatic tracking isn't set up yet");
  res.json({ checked: await refreshDue(true) });
}));

r.post("/:id/refresh", h(async (req, res) => {
  if (!trackingEnabled()) throw new HttpError(400, "Automatic tracking isn't set up yet");
  const row = await refreshPackage(id(req));
  if (!row) throw new HttpError(404, "Not found");
  res.json(withUrl(row));
}));

r.get("/detect", h(async (req, res) => {
  res.json({ carrier: detectCarrier(String(req.query.tn ?? "")) });
}));

function normalize(b: z.infer<typeof Body>) {
  const carrier = b.carrier || detectCarrier(b.tracking_number) || "Other";
  const delivered_at = b.status === "delivered" ? b.delivered_at ?? today() : b.delivered_at;
  // Freight carriers can't be followed automatically, so don't try (and don't show errors for them).
  const auto_track = MANUAL_CARRIERS.has(carrier) ? false : b.auto_track;
  return { ...b, carrier, delivered_at, auto_track };
}
const cols = ["description", "vendor", "carrier", "tracking_number", "order_id", "status", "ordered_at", "expected_date", "delivered_at", "cost", "notes", "auto_track", "tracking_link"] as const;

/** Look a new or changed package up with the carrier straight away (never fails the save). */
const track = async (row: any) => (row && row.status !== "delivered" && row.auto_track && trackingEnabled()
  ? (await refreshPackage(row.id).catch(() => null)) ?? row : row);

r.post("/", h(async (req, res) => {
  const b = normalize(Body.parse(req.body));
  const row = await one(`INSERT INTO packages(${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`,
    cols.map((c) => b[c]));
  res.status(201).json(withUrl(await track(row)));
}));

r.put("/:id", h(async (req, res) => {
  const b = normalize(Body.parse(req.body));
  const before = await one(`SELECT tracking_number, carrier FROM packages WHERE id=$1`, [id(req)]);
  if (!before) throw new HttpError(404, "Not found");
  const changed = before.tracking_number !== b.tracking_number || before.carrier !== b.carrier;
  const reset = changed ? ", tracker_id=NULL, events='[]', last_event=NULL, last_location=NULL, last_event_at=NULL, tracking_error=NULL" : "";
  const row = await one(`UPDATE packages SET ${cols.map((c, i) => `${c}=$${i + 2}`).join(",")}${reset} WHERE id=$1 RETURNING *`,
    [id(req), ...cols.map((c) => b[c])]);
  res.json(withUrl(changed || b.auto_track ? await track(row) : row));
}));

r.patch("/:id/status", h(async (req, res) => {
  const { status } = z.object({ status: Body.shape.status }).parse(req.body);
  const row = await one(`UPDATE packages SET status=$2,
    delivered_at = CASE WHEN $2='delivered' THEN COALESCE(delivered_at, CURRENT_DATE) ELSE NULL END
    WHERE id=$1 RETURNING *`, [id(req), status]);
  if (!row) throw new HttpError(404, "Not found");
  res.json(withUrl(row));
}));

r.delete("/:id", h(async (req, res) => {
  await q("DELETE FROM packages WHERE id=$1", [id(req)]);
  res.json({ ok: true });
}));

export default r;
