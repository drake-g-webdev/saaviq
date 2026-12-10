import { Router } from "express";
import { z } from "zod";
import { q, one, tx } from "../db.js";
import { h, id, HttpError, optNum, optStr } from "../util.js";
import { loadCostContext } from "../services/costing.js";

const r = Router();

r.get("/", h(async (_req, res) => {
  const ctx = await loadCostContext();
  const rows = await q(`SELECT r.*, (SELECT count(*)::int FROM recipe_lines rl WHERE rl.sub_recipe_id=r.id) AS used_in
                        FROM recipes r ORDER BY r.kind, r.menu_section NULLS LAST, r.sort_order, r.name`);
  res.json(rows.map((row) => ({ ...row, ...ctx.summary(row) })));
}));

// ---------- Serving sizes & what's included (per menu section) ----------
const ServingBody = z.object({
  menu_section: z.string().min(1),
  name: z.string().trim().min(1),
  portion_qty: optNum,
  portion_unit: optStr,
  price: optNum,
  sort_order: z.coerce.number().int().default(0),
  lines: z.array(z.object({
    item_id: optNum, sub_recipe_id: optNum, qty: z.coerce.number().positive(), unit: z.string().min(1),
  }).refine((l) => (l.item_id === null) !== (l.sub_recipe_id === null), "Each line needs an item or a recipe")).default([]),
});

r.get("/servings", h(async (req, res) => {
  const section = req.query.section as string | undefined;
  const rows = await q(`SELECT * FROM menu_servings ${section ? "WHERE menu_section=$1" : ""} ORDER BY menu_section, sort_order, id`, section ? [section] : []);
  const ctx = await loadCostContext();
  res.json(rows.map((s: any) => {
    const ex = ctx.servingExtras(s.id);
    return { ...s, lines: ex.lines, extras_cost: ex.total, extras_food: ex.food, extras_packaging: ex.packaging, issues: ex.issues };
  }));
}));

async function saveServing(c: any, sid: number | null, b: z.infer<typeof ServingBody>) {
  if (b.portion_qty !== null && !b.portion_unit) throw new HttpError(400, "Pick a unit for the portion");
  const vals = [b.menu_section, b.name, b.portion_qty, b.portion_qty === null ? null : b.portion_unit, b.price, b.sort_order];
  let id2 = sid;
  if (id2 === null) {
    const { rows: [row] } = await c.query(`INSERT INTO menu_servings(menu_section,name,portion_qty,portion_unit,price,sort_order)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, vals);
    id2 = row.id as number;
  } else {
    const { rowCount } = await c.query(`UPDATE menu_servings SET menu_section=$2,name=$3,portion_qty=$4,portion_unit=$5,price=$6,sort_order=$7 WHERE id=$1`, [id2, ...vals]);
    if (!rowCount) throw new HttpError(404, "Not found");
  }
  await c.query("DELETE FROM menu_serving_lines WHERE serving_id=$1", [id2]);
  let i = 0;
  for (const l of b.lines) {
    await c.query("INSERT INTO menu_serving_lines(serving_id,item_id,sub_recipe_id,qty,unit,sort_order) VALUES ($1,$2,$3,$4,$5,$6)",
      [id2, l.item_id, l.sub_recipe_id, l.qty, l.unit, i++]);
  }
  return id2;
}

r.post("/servings", h(async (req, res) => {
  const b = ServingBody.parse(req.body);
  res.status(201).json({ id: await tx((c) => saveServing(c, null, b)) });
}));
r.put("/servings/:id", h(async (req, res) => {
  const b = ServingBody.parse(req.body);
  res.json({ id: await tx((c) => saveServing(c, id(req), b)) });
}));
r.delete("/servings/:id", h(async (req, res) => {
  await q("DELETE FROM menu_servings WHERE id=$1", [id(req)]);
  res.json({ ok: true });
}));

r.get("/:id", h(async (req, res) => {
  const recipe = await one("SELECT * FROM recipes WHERE id=$1", [id(req)]);
  if (!recipe) throw new HttpError(404, "Not found");
  const ctx = await loadCostContext();
  const usedIn = await q(`SELECT DISTINCT r.id, r.name, r.kind FROM recipe_lines rl JOIN recipes r ON r.id=rl.recipe_id
                          WHERE rl.sub_recipe_id=$1 ORDER BY r.name`, [recipe.id]);
  res.json({ ...recipe, ...ctx.detail(recipe.id), used_in: usedIn });
}));

/** Cost unsaved edits without saving (live costs in the editor). Lines may have no quantity yet. */
const PreviewBody = z.object({
  menu_price: optNum,
  yield_qty: z.coerce.number().default(1),
  yield_unit: z.string().default("each"),
  kind: z.enum(["menu", "prep"]).optional(),
  menu_section: optStr.optional(),
  piece_name: optStr.optional(), piece_qty: optNum.optional(), piece_unit: optStr.optional(),
  lines: z.array(z.object({ item_id: optNum, sub_recipe_id: optNum, qty: z.coerce.number().default(0), unit: z.string().default("each"), note: optStr.optional() })),
});
r.post("/:id/preview", h(async (req, res) => {
  const b = PreviewBody.parse(req.body);
  const rid = id(req);
  const ctx = await loadCostContext({
    recipeId: rid,
    recipe: {
      menu_price: b.menu_price, yield_qty: b.yield_qty > 0 ? b.yield_qty : 1, yield_unit: b.yield_unit,
      ...(b.kind ? { kind: b.kind } : {}), ...(b.menu_section !== undefined ? { menu_section: b.menu_section } : {}),
      piece_name: b.piece_name ?? null, piece_qty: b.piece_qty ?? null, piece_unit: b.piece_unit ?? null,
    },
    lines: b.lines.filter((l) => l.item_id || l.sub_recipe_id).map((l) => ({ ...l, item_id: l.item_id ?? null, sub_recipe_id: l.sub_recipe_id ?? null })),
  });
  const d = ctx.detail(rid);
  if (!d) throw new HttpError(404, "Not found");
  res.json(d);
}));

const LineBody = z.object({
  item_id: optNum,
  sub_recipe_id: optNum,
  qty: z.coerce.number().positive(),
  unit: z.string().min(1),
  note: optStr,
}).refine((l) => (l.item_id === null) !== (l.sub_recipe_id === null), "Each line needs an item or a sub-recipe");

const Body = z.object({
  name: z.string().trim().min(1),
  kind: z.enum(["menu", "prep"]),
  menu_section: optStr,
  description: optStr,
  tags: z.array(z.string()).default([]),
  menu_price: optNum,
  yield_qty: z.coerce.number().positive().default(1),
  yield_unit: z.string().min(1).default("each"),
  piece_name: optStr.optional().default(null),
  piece_qty: optNum.optional().default(null),
  piece_unit: optStr.optional().default(null),
  instructions: optStr,
  sort_order: z.coerce.number().int().default(0),
  active: z.boolean().default(true),
  lines: z.array(LineBody).optional(),
});

async function wouldCycle(c: any, recipeId: number, subIds: number[]): Promise<boolean> {
  // Does any sub-recipe (transitively) contain recipeId?
  const seen = new Set<number>();
  const stack = [...subIds];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === recipeId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const { rows } = await c.query("SELECT sub_recipe_id FROM recipe_lines WHERE recipe_id=$1 AND sub_recipe_id IS NOT NULL", [cur]);
    stack.push(...rows.map((x: any) => x.sub_recipe_id));
  }
  return false;
}

async function save(c: any, recipeId: number | null, b: z.infer<typeof Body>) {
  // A piece size needs all three parts; "1 patty = 4 oz"
  const piece = b.piece_qty && b.piece_qty > 0 && b.piece_unit ? [b.piece_name?.trim() || "piece", b.piece_qty, b.piece_unit] : [null, null, null];
  const vals = [b.name, b.kind, b.menu_section, b.description, b.tags, b.menu_price, b.yield_qty, b.yield_unit, b.instructions, b.sort_order, b.active, ...piece];
  let rid = recipeId;
  if (rid === null) {
    const { rows: [row] } = await c.query(`INSERT INTO recipes(name,kind,menu_section,description,tags,menu_price,yield_qty,yield_unit,instructions,sort_order,active,piece_name,piece_qty,piece_unit)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`, vals);
    rid = row.id as number;
  } else {
    const { rowCount } = await c.query(`UPDATE recipes SET name=$2,kind=$3,menu_section=$4,description=$5,tags=$6,menu_price=$7,yield_qty=$8,
      yield_unit=$9,instructions=$10,sort_order=$11,active=$12,piece_name=$13,piece_qty=$14,piece_unit=$15,updated_at=now() WHERE id=$1`, [rid, ...vals]);
    if (!rowCount) throw new HttpError(404, "Not found");
  }
  if (b.lines) {
    const subs = b.lines.filter((l) => l.sub_recipe_id).map((l) => l.sub_recipe_id!) as number[];
    if (await wouldCycle(c, rid, subs)) throw new HttpError(400, "That would make a recipe contain itself");
    await c.query("DELETE FROM recipe_lines WHERE recipe_id=$1", [rid]);
    let i = 0;
    for (const l of b.lines) {
      await c.query("INSERT INTO recipe_lines(recipe_id,item_id,sub_recipe_id,qty,unit,note,sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [rid, l.item_id, l.sub_recipe_id, l.qty, l.unit, l.note, i++]);
    }
  }
  return rid;
}

r.post("/", h(async (req, res) => {
  const b = Body.parse(req.body);
  const rid = await tx((c) => save(c, null, b));
  res.status(201).json({ id: rid });
}));

r.put("/:id", h(async (req, res) => {
  const b = Body.parse(req.body);
  await tx((c) => save(c, id(req), b));
  res.json({ id: id(req) });
}));

r.post("/:id/duplicate", h(async (req, res) => {
  const src = await one("SELECT * FROM recipes WHERE id=$1", [id(req)]);
  if (!src) throw new HttpError(404, "Not found");
  const newId = await tx(async (c) => {
    const { rows: [row] } = await c.query(`INSERT INTO recipes(name,kind,menu_section,description,tags,menu_price,yield_qty,yield_unit,instructions,sort_order,active,piece_name,piece_qty,piece_unit)
      SELECT name || ' (copy)',kind,menu_section,description,tags,menu_price,yield_qty,yield_unit,instructions,sort_order,active,piece_name,piece_qty,piece_unit FROM recipes WHERE id=$1 RETURNING id`, [src.id]);
    await c.query(`INSERT INTO recipe_lines(recipe_id,item_id,sub_recipe_id,qty,unit,note,sort_order)
      SELECT $2,item_id,sub_recipe_id,qty,unit,note,sort_order FROM recipe_lines WHERE recipe_id=$1`, [src.id, row.id]);
    return row.id;
  });
  res.status(201).json({ id: newId });
}));

r.delete("/:id", h(async (req, res) => {
  await q("DELETE FROM recipes WHERE id=$1", [id(req)]);
  res.json({ ok: true });
}));

export default r;
