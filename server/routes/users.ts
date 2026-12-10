import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { q, one } from "../db.js";
import { h, id, HttpError } from "../util.js";
import { hashPassword, requireRole } from "../auth.js";

const r = Router();

r.get("/", h(async (_req, res) => {
  res.json(await q("SELECT id, email, name, role, created_at FROM users ORDER BY created_at"));
}));

r.post("/", requireRole("owner"), h(async (req, res) => {
  const b = z.object({
    email: z.string().email(), name: z.string().trim().min(1), password: z.string().min(8),
    role: z.enum(["owner", "manager", "staff"]).default("staff"),
  }).parse(req.body);
  const row = await one("INSERT INTO users(email,name,password_hash,role) VALUES ($1,$2,$3,$4) RETURNING id,email,name,role",
    [b.email.toLowerCase(), b.name, await hashPassword(b.password), b.role]);
  res.status(201).json(row);
}));

r.delete("/:id", requireRole("owner"), h(async (req, res) => {
  if (id(req) === req.user!.id) throw new HttpError(400, "You can't remove yourself");
  await q("DELETE FROM users WHERE id=$1", [id(req)]);
  res.json({ ok: true });
}));

r.post("/me/password", h(async (req, res) => {
  const b = z.object({ current: z.string(), next: z.string().min(8) }).parse(req.body);
  const u = await one("SELECT password_hash FROM users WHERE id=$1", [req.user!.id]);
  if (!u || !(await bcrypt.compare(b.current, u.password_hash))) throw new HttpError(400, "Current password is wrong");
  await q("UPDATE users SET password_hash=$2 WHERE id=$1", [req.user!.id, await hashPassword(b.next)]);
  res.json({ ok: true });
}));

export default r;
