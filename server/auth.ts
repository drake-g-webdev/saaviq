import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { one, q } from "./db.js";

const SECRET = process.env.JWT_SECRET;
if (!SECRET) throw new Error("JWT_SECRET is not set");
const COOKIE = "saaviq_session";

export interface SessionUser { id: number; email: string; name: string; role: "owner" | "manager" | "staff" }
declare global {
  namespace Express { interface Request { user?: SessionUser } }
}

export function setSession(res: Response, user: SessionUser) {
  const token = jwt.sign(user, SECRET!, { expiresIn: "30d" });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 30 * 24 * 3600 * 1000,
  });
}

export function clearSession(res: Response) {
  res.clearCookie(COOKIE);
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  if (!token) return res.status(401).json({ error: "Not signed in" });
  try {
    const p = jwt.verify(token, SECRET!) as SessionUser;
    req.user = { id: p.id, email: p.email, name: p.name, role: p.role };
    next();
  } catch {
    res.status(401).json({ error: "Session expired" });
  }
}

export function requireRole(...roles: SessionUser["role"][]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: "Not allowed" });
    next();
  };
}

export async function login(email: string, password: string): Promise<SessionUser | null> {
  const u = await one("SELECT * FROM users WHERE lower(email)=lower($1)", [email]);
  if (!u || !(await bcrypt.compare(password, u.password_hash))) return null;
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

export async function ensureOwner() {
  const [{ n }] = await q<{ n: number }>("SELECT count(*)::int AS n FROM users");
  if (n > 0) return;
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    console.warn("[auth] No users exist and ADMIN_EMAIL/ADMIN_PASSWORD are not set; nobody can sign in yet.");
    return;
  }
  await q("INSERT INTO users(email,name,password_hash,role) VALUES ($1,$2,$3,'owner')", [
    email, "Owner", await bcrypt.hash(password, 10),
  ]);
  console.log(`[auth] Created owner account ${email}`);
}

export const hashPassword = (p: string) => bcrypt.hash(p, 10);
