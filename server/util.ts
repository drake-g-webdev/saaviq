import type { Request, Response, NextFunction, RequestHandler } from "express";
import { z, ZodError } from "zod";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Wrap async route handlers so thrown errors hit the error middleware. */
export const h = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => { fn(req, res).catch(next); };

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
  }
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err?.code === "23505") return res.status(409).json({ error: "That already exists: " + (err.detail ?? "") });
  if (err?.code === "23503") return res.status(409).json({ error: "It's still in use elsewhere. " + (err.detail ?? "") });
  console.error(err);
  res.status(500).json({ error: "Something went wrong" });
}

export const id = (req: Request) => {
  const n = Number(req.params.id);
  if (!Number.isInteger(n)) throw new HttpError(400, "Bad id");
  return n;
};

// Zod helpers for loose form input
export const num = z.coerce.number();
export const optNum = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.coerce.number().nullable());
export const optStr = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.string().nullable());
export const optDate = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable());
