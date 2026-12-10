import pg from "pg";
import fs from "node:fs";
import path from "node:path";

// Return NUMERIC as JS numbers and DATE as 'YYYY-MM-DD' strings.
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(20, (v) => Number(v));

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");

const isLocal = /localhost|127\.0\.0\.1|\.railway\.internal/.test(process.env.DATABASE_URL);
// All "today" / CURRENT_DATE logic runs in the shop's local time zone.
export const BUSINESS_TZ = process.env.BUSINESS_TZ || "America/Anchorage";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  options: `-c timezone=${BUSINESS_TZ}`,
  ssl: isLocal ? false : { rejectUnauthorized: false },
  max: 10,
});


/** Today's date (YYYY-MM-DD) in the business time zone. */
export function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export async function q<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []) {
  const res = await pool.query<T>(text, params);
  return res.rows;
}

export async function one<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []) {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function migrate() {
  await pool.query(`CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const dir = path.resolve(process.cwd(), "server/migrations");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set((await q<{ name: string }>("SELECT name FROM _migrations")).map((r) => r.name));
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    await tx(async (c) => {
      await c.query(sql);
      await c.query("INSERT INTO _migrations(name) VALUES ($1)", [f]);
    });
    console.log(`[db] applied migration ${f}`);
  }
}
