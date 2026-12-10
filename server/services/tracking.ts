import { q, one, BUSINESS_TZ, today } from "../db.js";

/**
 * Automatic package tracking through EasyPost's Tracker API.
 * One key covers USPS, UPS, FedEx, DHL, OnTrac and most other carriers.
 * Turned on by setting EASYPOST_API_KEY; without it, packages are tracked by hand.
 */
const KEY = () => process.env.EASYPOST_API_KEY?.trim() || "";
export const trackingEnabled = () => !!KEY();

const BASE = process.env.EASYPOST_API_BASE || "https://api.easypost.com/v2";
/** How often an open package is re-checked. */
const STALE_HOURS = 2;
/** Stop checking packages that have been open this long without arriving. */
const GIVE_UP_DAYS = 60;

// Our carrier names → EasyPost's, tried in order. EasyPost's own built-in carrier accounts go by "…Default"
// names (FedEx tracking only works as "FedExDefault" unless you've connected your own FedEx account).
// Anything else is left for EasyPost to detect from the number.
const EP_CARRIER: Record<string, string[]> = {
  USPS: ["USPS"], UPS: ["UPS"], FedEx: ["FedExDefault", "FedEx"], DHL: ["DHLExpressDefault", "DHLExpress"],
};

type Detail = { message?: string; description?: string; status?: string; datetime?: string;
  tracking_location?: { city?: string | null; state?: string | null; country?: string | null; zip?: string | null } };
type Tracker = { id: string; status: string; status_detail?: string; carrier?: string; est_delivery_date?: string | null;
  public_url?: string; tracking_details?: Detail[] };

async function ep<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(BASE + path, {
    method: init?.method ?? "GET",
    headers: { Authorization: "Basic " + Buffer.from(KEY() + ":").toString("base64"), "Content-Type": "application/json" },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error?.message || `Tracking service error (${res.status})`), { code: data?.error?.code });
  return data as T;
}

async function createTracker(tn: string, carrier: string): Promise<Tracker> {
  const tracking_code = tn.replace(/\s+/g, "");
  let firstError: unknown = null;
  for (const c of EP_CARRIER[carrier] ?? []) {
    try { return await ep<Tracker>("/trackers", { method: "POST", body: { tracker: { tracking_code, carrier: c } } }); }
    catch (e) { firstError ??= e; /* try the next name, then let EasyPost detect it */ }
  }
  try { return await ep<Tracker>("/trackers", { method: "POST", body: { tracker: { tracking_code } } }); }
  catch (e) { throw firstError ?? e; }
}

const STATUS: Record<string, string> = {
  pre_transit: "ordered",
  in_transit: "in_transit",
  out_for_delivery: "out_for_delivery",
  available_for_pickup: "exception",
  delivered: "delivered",
  return_to_sender: "exception",
  failure: "exception",
  cancelled: "exception",
  error: "exception",
};
const PROBLEM_TEXT: Record<string, string> = {
  available_for_pickup: "Waiting for pickup at the carrier",
  return_to_sender: "Being returned to sender",
  failure: "Delivery failed",
  cancelled: "Shipment cancelled",
};

const localDate = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const place = (d?: Detail) => {
  const l = d?.tracking_location;
  if (!l) return null;
  return [l.city, l.state].filter(Boolean).join(", ") || l.zip || null;
};
// EasyPost sends carrier names like "FedEx" / "DHLExpress"; keep ours if it already matches.
const ourCarrier = (ep?: string) => {
  if (!ep) return null;
  const u = ep.toUpperCase();
  if (u.startsWith("DHL")) return "DHL";
  if (u === "USPS" || u === "UPS") return u;
  if (u === "FEDEX" || u.startsWith("FEDEX")) return "FedEx";
  if (u.startsWith("ONTRAC")) return "OnTrac";
  if (u.startsWith("AMAZON")) return "Amazon";
  return null;
};

/** Ask the carrier for the latest on one package and save it. Returns the updated row. */
export async function refreshPackage(pkgId: number): Promise<any> {
  const p = await one(`SELECT * FROM packages WHERE id=$1`, [pkgId]);
  if (!p || !trackingEnabled() || !p.auto_track) return p;
  try {
    const t = p.tracker_id ? await ep<Tracker>(`/trackers/${p.tracker_id}`) : await createTracker(p.tracking_number, p.carrier);
    const details = [...(t.tracking_details ?? [])].sort((a, b) => (a.datetime ?? "").localeCompare(b.datetime ?? ""));
    const last = details[details.length - 1];
    const status = STATUS[t.status] ?? (details.length ? "in_transit" : p.status);
    const deliveredEvent = [...details].reverse().find((d) => d.status === "delivered");
    const events = details.slice(-25).reverse().map((d) => ({
      at: d.datetime ?? null, text: d.message || d.description || d.status || "", where: place(d),
    }));
    const lastText = PROBLEM_TEXT[t.status] ?? (last ? last.message || last.description || null : null);
    return await one(`UPDATE packages SET
        tracker_id=$2,
        -- a package someone already marked "arrived" never goes backwards
        status = CASE WHEN status='delivered' THEN status ELSE $3 END,
        delivered_at = CASE WHEN status='delivered' THEN delivered_at WHEN $3='delivered' THEN $4::date ELSE NULL END,
        expected_date = COALESCE($5::date, expected_date),
        carrier = COALESCE($6, carrier),
        last_event=$7, last_location=$8, last_event_at=$9, events=$10, checked_at=now(), tracking_error=NULL
      WHERE id=$1 RETURNING *`,
      [pkgId, t.id, status, deliveredEvent?.datetime ? localDate(deliveredEvent.datetime) : today(),
        t.est_delivery_date ? localDate(t.est_delivery_date) : null,
        p.carrier === "Other" ? ourCarrier(t.carrier) : null,
        lastText, place(last), last?.datetime ?? null, JSON.stringify(events)]);
  } catch (e: any) {
    console.warn(`[tracking] package ${pkgId}: ${e?.message}`);
    return await one(`UPDATE packages SET checked_at=now(), tracking_error=$2 WHERE id=$1 RETURNING *`,
      [pkgId, friendlyError(String(e?.message ?? ""), p.carrier).slice(0, 300)]);
  }
}

/** Turn EasyPost's error text into something the shop can act on. */
function friendlyError(msg: string, carrier: string) {
  const who = carrier && carrier !== "Other" ? carrier : "this carrier";
  if (/credentials not found/i.test(msg))
    return `EasyPost needs your ${who} account connected before it can track ${who} packages (EasyPost dashboard → Carriers → Add carrier). It will start tracking on its own once that's done.`;
  if (/not supported|invalid tracking/i.test(msg)) return `${who} tracking isn't available for this number. Update the status by hand.`;
  return msg || "Couldn't reach the tracking service. It will try again in a couple of hours.";
}

/** Packages that are still on the way and due for a check. */
export async function refreshDue(force = false) {
  if (!trackingEnabled()) return 0;
  const rows = await q<{ id: number }>(`SELECT id FROM packages
    WHERE status <> 'delivered' AND auto_track
      AND created_at > now() - make_interval(days => $1)
      AND ($2 OR checked_at IS NULL OR checked_at < now() - make_interval(hours => $3))
    ORDER BY checked_at NULLS FIRST LIMIT 100`, [GIVE_UP_DAYS, force, STALE_HOURS]);
  for (const r of rows) await refreshPackage(r.id);
  return rows.length;
}

let running = false;
/** Background loop: checks open packages every 30 minutes while the server runs. */
export function startTrackingLoop() {
  if (!trackingEnabled()) {
    console.log("[tracking] EASYPOST_API_KEY not set: automatic package tracking is off");
    return;
  }
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const n = await refreshDue();
      if (n) console.log(`[tracking] checked ${n} package${n === 1 ? "" : "s"}`);
    } catch (e: any) { console.warn("[tracking]", e?.message); } finally { running = false; }
  };
  setTimeout(tick, 15_000);
  setInterval(tick, 30 * 60_000).unref();
  console.log("[tracking] automatic package tracking is on");
}
