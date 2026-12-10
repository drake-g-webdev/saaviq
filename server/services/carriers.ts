export const CARRIERS = ["USPS", "UPS", "FedEx", "DHL", "Amazon", "OnTrac", "Carlile", "Lynden", "Alaska Air Cargo", "Other"] as const;

/**
 * Carriers the tracking service can't follow: tracked by hand, with a link to their own page.
 * Freight forwarders, plus Amazon's own TBA numbers (Amazon packages handed to UPS/USPS track normally).
 */
export const MANUAL_CARRIERS = new Set(["Carlile", "Lynden", "Alaska Air Cargo", "Amazon"]);

/** Best-effort carrier guess from the tracking number format. */
export function detectCarrier(tn: string): string | null {
  const t = tn.replace(/\s+/g, "").toUpperCase();
  if (/^1Z[0-9A-Z]{16}$/.test(t)) return "UPS";
  if (/^TBA\d{9,}$/.test(t)) return "Amazon";
  if (/^(94|93|92|95)\d{18,20}$/.test(t) || /^[A-Z]{2}\d{9}US$/.test(t)) return "USPS";
  if (/^\d{12}$|^\d{15}$|^\d{20}$/.test(t)) return "FedEx";
  if (/^\d{10}$/.test(t)) return "DHL";
  return null;
}
