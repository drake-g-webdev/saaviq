import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { q, one, BUSINESS_TZ } from "../db.js";
import { MANUAL_CARRIERS, detectCarrier } from "./carriers.js";
import { parseShippingEmail, type FoundShipment } from "./emailParse.js";
import { refreshPackage, trackingEnabled } from "./tracking.js";

/**
 * Reads the SaavIQ mailbox (e.g. saaviq@eatsaavedras.com) and turns shipping emails into packages.
 * Shipping emails get there by a forwarding filter, by vendors sending to it directly, or by forwarding by hand.
 * Handled emails move to "SaavIQ Processed"; ones it can't use move to "SaavIQ Needs a look".
 */
const cfg = () => ({
  host: process.env.SAAVIQ_EMAIL_HOST || "mail.eatsaavedras.com",
  port: Number(process.env.SAAVIQ_EMAIL_PORT) || 993,
  user: process.env.SAAVIQ_EMAIL_USER || "saaviq@eatsaavedras.com",
  pass: process.env.SAAVIQ_EMAIL_PASSWORD || "",
});
export const emailEnabled = () => !!cfg().pass;
export const emailAddress = () => cfg().user;

/** Carriers whose tracking page the app links to with the number filled in. */
const BUILT_IN_LINKS = new Set(["USPS", "UPS", "FedEx", "DHL", "OnTrac"]);
const PROCESSED = "SaavIQ Processed";
const NEEDS_LOOK = "SaavIQ Needs a look";
const EVERY_HOURS = 6;
const MAX_PER_RUN = 25;

export const emailState = { lastCheck: null as string | null, lastError: null as string | null, running: false };

const localDate = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const norm = (tn: string) => tn.replace(/\s+/g, "").toUpperCase();

/** Create or update the package for one shipment found in an email. Returns [package id, created?]. */
async function upsertShipment(s: FoundShipment, sent: Date): Promise<[number, boolean]> {
  const realTn = s.tracking_number ? norm(s.tracking_number) : null;
  const carrier = (s.carrier && s.carrier !== "Other" ? s.carrier : null) ?? (realTn ? detectCarrier(realTn) : null) ?? (s.vendor === "Amazon" ? "Amazon" : "Other");
  if (s.vendor && /amazon/i.test(s.vendor)) s = { ...s, vendor: "Amazon" };
  const vendorKey = (s.vendor ?? "").toLowerCase().replace(/^www\./, "").replace(/[^a-z0-9]/g, "");
  const ref = s.order_number ? `${vendorKey}:${s.order_number}` : null;
  const tn = realTn ?? (s.order_number ? `Order ${s.order_number}` : null);
  if (!tn) throw new Error("No tracking or order number");
  const sentDate = localDate(sent);
  const delivered = s.event === "delivered";

  // Same shipment already here? Match on the tracking number, or (for emails without one) the vendor's order number.
  const existing = realTn
    ? await one(`SELECT * FROM packages WHERE regexp_replace(upper(tracking_number), '\\s', '', 'g') = $1 ORDER BY id DESC LIMIT 1`, [realTn])
    : ref ? await one(`SELECT * FROM packages WHERE source_ref = $1 ORDER BY id DESC LIMIT 1`, [ref]) : null;

  if (BUILT_IN_LINKS.has(carrier)) s = { ...s, tracking_link: null };
  if (existing) {
    // Hand-tracked packages take their status from the emails; carrier-tracked ones from the carrier.
    const nextStatus = existing.status === "delivered" ? "delivered"
      : delivered ? "delivered"
      : !existing.auto_track && s.event === "out_for_delivery" ? "out_for_delivery"
      : !existing.auto_track && s.event === "shipped" && existing.status === "ordered" ? "in_transit"
      : existing.status;
    await q(`UPDATE packages SET status=$2,
        delivered_at = CASE WHEN $2='delivered' THEN COALESCE(delivered_at, $3::date) ELSE delivered_at END,
        expected_date = COALESCE($4::date, expected_date),
        tracking_link = COALESCE(tracking_link, $5),
        source_ref = COALESCE(source_ref, $6),
        vendor = COALESCE(vendor, $7)
      WHERE id=$1`, [existing.id, nextStatus, sentDate, s.expected_date, s.tracking_link, ref, s.vendor]);
    return [existing.id, false];
  }

  const autoTrack = !!realTn && !MANUAL_CARRIERS.has(carrier) && carrier !== "Other";
  const status = delivered ? "delivered" : s.event === "out_for_delivery" ? "out_for_delivery" : !autoTrack && s.event === "shipped" ? "in_transit" : "ordered";
  const row = await one(`INSERT INTO packages(description, vendor, carrier, tracking_number, status, ordered_at, expected_date, delivered_at,
      notes, auto_track, tracking_link, source, source_ref)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'email',$12) RETURNING id`,
    [s.description || `${s.vendor ?? "Package"} shipment`, s.vendor, carrier, tn, status, sentDate, s.expected_date,
     delivered ? (s.expected_date ?? sentDate) : null, s.order_number ? `Order ${s.order_number}` : null, autoTrack, s.tracking_link, ref]);
  return [row.id, true];
}

/** Read one email and record what happened. Returns the folder it should move to. */
export async function handleEmail(source: Buffer): Promise<string> {
  const mail = await simpleParser(source);
  const messageId = mail.messageId || `${mail.date?.toISOString() ?? ""}:${mail.subject ?? ""}`;
  const from = mail.from?.value?.[0] ?? { name: "", address: "" };
  const sent = mail.date ?? new Date();
  const seen = await one(`SELECT id, result, package_ids FROM email_imports WHERE message_id=$1`, [messageId]);
  if (seen) {
    // Already handled. If every package it made has since been deleted, read it again (e.g. to re-import it).
    const ids: number[] = seen.package_ids ?? [];
    const alive = ids.length ? (await one(`SELECT count(*)::int AS n FROM packages WHERE id = ANY($1)`, [ids])).n : 0;
    if (ids.length && alive === 0) await q(`DELETE FROM email_imports WHERE id=$1`, [seen.id]);
    else return seen.result === "skipped" || seen.result === "failed" ? NEEDS_LOOK : PROCESSED;
  }

  const record = (result: string, ids: number[], note: string | null) => q(
    `INSERT INTO email_imports(message_id, from_addr, subject, received_at, result, package_ids, note) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (message_id) DO NOTHING`,
    [messageId, from.address ?? "", mail.subject ?? "", sent, result, ids, note]);

  try {
    const { shipments, reader } = await parseShippingEmail({
      fromName: from.name ?? "", fromAddress: from.address ?? "", subject: mail.subject ?? "",
      text: mail.text ?? "", html: typeof mail.html === "string" ? mail.html : "", date: sent,
    });
    if (!shipments.length) {
      await record("skipped", [], "No tracking number or order found");
      return NEEDS_LOOK;
    }
    const ids: number[] = [];
    let created = 0;
    for (const s of shipments) {
      try {
        const [pid, isNew] = await upsertShipment(s, sent);
        ids.push(pid);
        if (isNew) created++;
      } catch (e: any) { console.warn("[email] shipment skipped:", e?.message); }
    }
    if (!ids.length) { await record("skipped", [], "Couldn't use the shipment details"); return NEEDS_LOOK; }
    await record(created ? "created" : "updated", ids, reader === "ai" ? "Read by AI" : null);
    // Look new carrier-tracked packages up straight away
    if (trackingEnabled()) for (const pid of ids) await refreshPackage(pid).catch(() => null);
    return PROCESSED;
  } catch (e: any) {
    await record("failed", [], String(e?.message ?? e).slice(0, 300));
    return NEEDS_LOOK;
  }
}

/** Check the mailbox now. Returns how many emails were handled. */
export async function checkEmail(): Promise<number> {
  if (!emailEnabled() || emailState.running) return 0;
  emailState.running = true;
  const c = cfg();
  const client = new ImapFlow({ host: c.host, port: c.port, secure: true, auth: { user: c.user, pass: c.pass }, logger: false });
  let handled = 0;
  try {
    await client.connect();
    const processed = (await client.mailboxCreate(PROCESSED)).path;
    const needsLook = (await client.mailboxCreate(NEEDS_LOOK)).path;
    const lock = await client.getMailboxLock("INBOX");
    try {
      const uids = (await client.search({ all: true }, { uid: true })) || [];
      for (const uid of uids.slice(0, MAX_PER_RUN)) {
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!msg || !msg.source) continue;
        const folder = await handleEmail(msg.source);
        await client.messageMove(String(uid), folder === PROCESSED ? processed : needsLook, { uid: true });
        handled++;
      }
    } finally { lock.release(); }
    await client.logout();
    emailState.lastError = null;
  } catch (e: any) {
    const msg = String(e?.responseText || e?.message || e);
    emailState.lastError = /auth/i.test(msg) ? "Couldn't sign in to the SaavIQ mailbox. Check SAAVIQ_EMAIL_PASSWORD." : msg.slice(0, 300);
    console.warn("[email]", msg);
    try { client.close(); } catch { /* already closed */ }
  } finally {
    emailState.running = false;
    emailState.lastCheck = new Date().toISOString();
  }
  if (handled) console.log(`[email] handled ${handled} email${handled === 1 ? "" : "s"}`);
  return handled;
}

export function startEmailLoop() {
  if (!emailEnabled()) {
    console.log("[email] SAAVIQ_EMAIL_PASSWORD not set: shipping emails are not being read");
    return;
  }
  setTimeout(() => void checkEmail(), 10_000);
  setInterval(() => void checkEmail(), EVERY_HOURS * 60 * 60_000).unref();
  console.log(`[email] reading shipping emails sent to ${emailAddress()} every ${EVERY_HOURS} hours`);
}

export const recentImports = () => q(`SELECT id, from_addr, subject, received_at, result, package_ids, note, created_at
  FROM email_imports ORDER BY id DESC LIMIT 15`);
