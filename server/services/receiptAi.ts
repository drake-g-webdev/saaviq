import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import { ai, aiErrorMessage, RECEIPT_MODEL } from "./ai.js";
import { q, one, tx } from "../db.js";
import { UNIT_CODES } from "../../shared/units.js";


const ReceiptSchema = z.object({
  store_name: z.string().nullable(),
  purchased_at: z.string().nullable().describe("Purchase date as YYYY-MM-DD, or null if not printed"),
  subtotal: z.number().nullable(),
  tax: z.number().nullable(),
  shipping: z.number().nullable().describe("Shipping, delivery or freight charged on this receipt/invoice, or null if none"),
  total: z.number().nullable(),
  lines: z.array(z.object({
    description: z.string().describe("Line text as printed, expanded into plain words where abbreviations are obvious"),
    qty: z.number().nullable().describe("TOTAL quantity bought on this line, in `unit` (e.g. 2 x 5 lb bags = 10 lb)"),
    unit: z.string().nullable().describe("One of the standard unit codes, or a custom unit name of the matched item"),
    line_total: z.number().nullable().describe("Amount paid for this line after any line-level discounts"),
    matched_item_id: z.number().int().nullable().describe("id of the catalog item this line is, or null if none fits"),
    confidence: z.enum(["high", "medium", "low"]),
    new_item: z.object({
      name: z.string().describe("Short generic inventory name, e.g. 'Unsalted butter', 'Pint container 16oz', 'Nitrile gloves'"),
      kind: z.enum(["ingredient", "packaging", "supply"]),
      category: z.string().describe("e.g. Dairy, Produce, Meat, Dry goods, Spices, Frozen, To-go packaging, Cleaning"),
      base_unit: z.enum(UNIT_CODES as [string, ...string[]]).describe("Standard unit to price this item per: lb for weighed food, gal/qt/fl_oz for liquids, each for counted items"),
    }).nullable().describe("Only when matched_item_id is null and this is a real product the shop would track: a suggested new catalog item"),
  })),
});

const SYSTEM = `You read grocery and restaurant-supply receipts for Saavedra's, a sandwich and ice cream shop, and turn them into structured purchase lines.

For each purchased product on the receipt, return one line. Skip non-product lines (subtotal, tax, payment, change, loyalty points, bag fees unless they are a real product). Shipping, delivery and freight charges are not product lines either: put their total in \`shipping\` instead. Apply line-level discounts/coupons to the product they belong to so line_total is what was actually paid.

Quantities matter most: the shop prices everything per standard unit (${UNIT_CODES.join(", ")}). Work out the total amount purchased using the package size in the description when it is printed (e.g. "BUTTER 4/1LB x2" = 8 lb; "MILK GAL 2 @ 4.29" = 2 gal; weighed produce "1.37 lb @ 2.99/lb" = 1.37 lb). If the receipt only shows a count of packages and the size is not printed, use the matched catalog item's custom units when one fits (e.g. "case"), otherwise use "each" with the package count and lower your confidence.

Match each line to the catalog when you are reasonably sure it is the same product (brand and size may differ). Prefer the unit dimension of the matched item's base unit. Use null for matched_item_id when nothing in the catalog is the same product; don't force a match.

Set confidence to "low" when the text is hard to read, the quantity is a guess, or the match is uncertain.

When a product doesn't match the catalog, suggest a new_item so the shop can add it in one click: a clean generic name (no store brand codes), whether it's an ingredient (food/drink that goes into menu items), packaging (cups, lids, clamshells, wraps, containers, napkins, straws), or a supply (cleaning, gloves, paper towels, office), a category, and the base unit it should be priced per. When you suggest a new item, express qty/unit in that base unit's dimension where the size is printed.`;

export async function scanReceipt(receiptId: number) {
  try {
    const rec = await one("SELECT id, mime_type, file_data FROM receipts WHERE id=$1", [receiptId]);
    if (!rec) return;
    const catalog = await q(`SELECT id, name, kind, base_unit, custom_units FROM items WHERE active ORDER BY id`);
    const catalogText = catalog.map((i: any) => {
      const cu = (i.custom_units ?? []).map((c: any) => `${c.name}=${c.qty_in_base} ${i.base_unit}`).join(", ");
      return `${i.id}\t${i.name}\t${i.kind}\tbase:${i.base_unit}${cu ? `\tcustom units: ${cu}` : ""}`;
    }).join("\n") || "(catalog is empty — return null matches)";

    const b64 = Buffer.from(rec.file_data).toString("base64");
    const fileBlock = rec.mime_type === "application/pdf"
      ? { type: "input_file" as const, filename: "receipt.pdf", file_data: `data:application/pdf;base64,${b64}` }
      : { type: "input_image" as const, image_url: `data:${rec.mime_type};base64,${b64}`, detail: "high" as const };

    const response = await ai().responses.parse({
      model: RECEIPT_MODEL(),
      instructions: SYSTEM,
      reasoning: { effort: "medium" },
      max_output_tokens: 16000,
      input: [{
        role: "user",
        content: [
          fileBlock,
          { type: "input_text", text: `Catalog (id, name, kind, base unit, custom units):\n${catalogText}\n\nExtract this receipt.` },
        ],
      }],
      text: { format: zodTextFormat(ReceiptSchema, "receipt") },
    });

    if (response.status === "incomplete") throw new Error("Receipt was too long to read in one pass.");
    const data = response.output_parsed;
    if (!data) throw new Error("Couldn't read structured data from the receipt.");

    const validIds = new Set(catalog.map((i: any) => i.id));
    const supplier = data.store_name
      ? await one("SELECT id FROM suppliers WHERE lower(name)=lower($1) OR lower($1) LIKE '%' || lower(name) || '%' ORDER BY length(name) DESC LIMIT 1", [data.store_name])
      : null;

    await tx(async (c) => {
      await c.query("DELETE FROM receipt_lines WHERE receipt_id=$1", [receiptId]);
      let i = 0;
      for (const l of data.lines) {
        const itemId = l.matched_item_id !== null && validIds.has(l.matched_item_id) ? l.matched_item_id : null;
        const sug = itemId ? null : l.new_item;
        await c.query(`INSERT INTO receipt_lines(receipt_id,description,qty,unit,line_total,item_id,ai_confidence,sort_order,
                         suggested_name,suggested_kind,suggested_category,suggested_base_unit)
                       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [receiptId, l.description, l.qty, l.unit, l.line_total, itemId, l.confidence, i++,
           sug?.name ?? null, sug?.kind ?? null, sug?.category ?? null, sug?.base_unit ?? null]);
      }
      const date = data.purchased_at && /^\d{4}-\d{2}-\d{2}$/.test(data.purchased_at) ? data.purchased_at : null;
      await c.query(`UPDATE receipts SET status='review', error=NULL, store_name=$2, purchased_at=COALESCE($3::date, purchased_at, CURRENT_DATE),
                     subtotal=$4, tax=$5, total=$6, supplier_id=COALESCE(supplier_id,$7), raw_ai=$8, shipping=$9 WHERE id=$1`,
        [receiptId, data.store_name, date, data.subtotal, data.tax, data.total, supplier?.id ?? null, JSON.stringify(data), data.shipping]);
    });
  } catch (err: any) {
    const msg = aiErrorMessage(err, "Receipt scanning");
    console.error(`[receipts] scan ${receiptId} failed:`, msg);
    await q("UPDATE receipts SET status='failed', error=$2 WHERE id=$1", [receiptId, msg]);
  }
}
