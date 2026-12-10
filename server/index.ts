import express from "express";
import cookieParser from "cookie-parser";
import path from "node:path";
import fs from "node:fs";
import { z } from "zod";
import { migrate, pool } from "./db.js";
import { ensureOwner, login, requireAuth, setSession, clearSession } from "./auth.js";
import { h, errorHandler, HttpError } from "./util.js";
import items, { counts } from "./routes/items.js";
import suppliers from "./routes/suppliers.js";
import orders from "./routes/orders.js";
import recipes from "./routes/recipes.js";
import packages from "./routes/packages.js";
import receipts from "./routes/receipts.js";
import { sales, payroll } from "./routes/finance.js";
import reports from "./routes/reports.js";
import users from "./routes/users.js";
import { startTrackingLoop } from "./services/tracking.js";
import { startEmailLoop } from "./services/emailInbox.js";

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "5mb" }));
app.use(cookieParser());

app.get("/api/health", h(async (_req, res) => {
  await pool.query("SELECT 1");
  res.json({ ok: true });
}));

// Simple in-memory throttle on sign-in attempts per IP
const attempts = new Map<string, { n: number; until: number }>();
app.post("/api/auth/login", h(async (req, res) => {
  const ip = req.ip ?? "?";
  const a = attempts.get(ip);
  if (a && a.n >= 10 && a.until > Date.now()) throw new HttpError(429, "Too many attempts — wait a few minutes");
  const b = z.object({ email: z.string(), password: z.string() }).parse(req.body);
  const user = await login(b.email.trim(), b.password);
  if (!user) {
    attempts.set(ip, { n: (a && a.until > Date.now() ? a.n : 0) + 1, until: Date.now() + 10 * 60_000 });
    throw new HttpError(401, "Wrong email or password");
  }
  attempts.delete(ip);
  setSession(res, user);
  res.json(user);
}));
app.post("/api/auth/logout", (_req, res) => { clearSession(res); res.json({ ok: true }); });
app.get("/api/auth/me", requireAuth, (req, res) => res.json(req.user));

const api = express.Router();
api.use(requireAuth);
api.use("/items", items);
api.use("/counts", counts);
api.use("/suppliers", suppliers);
api.use("/orders", orders);
api.use("/recipes", recipes);
api.use("/packages", packages);
api.use("/receipts", receipts);
api.use("/sales", sales);
api.use("/payroll", payroll);
api.use("/reports", reports);
api.use("/users", users);
app.use("/api", api);
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));

// Serve the built web app
const webDir = path.resolve(process.cwd(), "dist/web");
if (fs.existsSync(webDir)) {
  app.use(express.static(webDir, { index: false, maxAge: "1h" }));
  app.get(/.*/, (_req, res) => res.sendFile(path.join(webDir, "index.html")));
}

app.use(errorHandler);

const port = Number(process.env.PORT) || 3000;
await migrate();
await ensureOwner();
app.listen(port, () => console.log(`[saaviq] listening on :${port}`));
startTrackingLoop();
startEmailLoop();
