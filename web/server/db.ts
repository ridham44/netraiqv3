// PostgreSQL: one connection pool for the whole server. Applies db/migrations once at start-up (instrumentation.ts),
// and every API route waits for that (ready()).
import "server-only";
import * as fs from "node:fs";
import * as path from "node:path";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { env, singleton } from "./config";

type Queryable = Pick<PoolClient, "query">;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export const pool: Pool = singleton("pool", () => {
  const p = new Pool({
    connectionString: env.databaseUrl,
    ssl: env.databaseSsl === "disable" ? undefined : { rejectUnauthorized: env.databaseSsl === "verify" },
    max: Number(process.env.DATABASE_POOL || 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  p.on("error", (e) => console.warn(`[db] idle connection: ${e.message}`));
  return p;
});

/** Rows of a query. Use $1, $2... placeholders, never string concatenation of values. */
export async function many<T extends QueryResultRow = Row>(sql: string, params: unknown[] = [], c: Queryable = pool): Promise<T[]> {
  return (await c.query<T>(sql, params)).rows;
}

/** The first row, or null. */
export async function one<T extends QueryResultRow = Row>(sql: string, params: unknown[] = [], c: Queryable = pool): Promise<T | null> {
  return (await c.query<T>(sql, params)).rows[0] ?? null;
}

/** Number of rows changed. */
export async function exec(sql: string, params: unknown[] = [], c: Queryable = pool): Promise<number> {
  return (await c.query(sql, params)).rowCount ?? 0;
}

/** Runs fn in one transaction: all or nothing. */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** Applies every db/migrations/*.sql not applied yet, in name order, each in its own transaction. Several server
 *  copies starting at once wait for each other (advisory lock). */
async function migrate() {
  if (!env.databaseUrl) throw new Error("DATABASE_URL is not set (see .env.example)");
  const dir = env.migrationsDir;
  if (!fs.existsSync(dir)) throw new Error(`migrations folder not found: ${dir} (set MIGRATIONS_DIR)`);
  const files = fs.readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  const c = await pool.connect();
  try {
    await c.query("select pg_advisory_lock(424242)");
    await c.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
    const done = new Set((await c.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name));
    for (const f of files.filter((x) => !done.has(x))) {
      const sql = fs.readFileSync(path.join(dir, f), "utf-8");
      try {
        await c.query("begin");
        await c.query(sql);
        await c.query("insert into schema_migrations (name) values ($1)", [f]);
        await c.query("commit");
        console.log(`[db] applied ${f}`);
      } catch (e) {
        await c.query("rollback").catch(() => undefined);
        throw new Error(`migration ${f} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    await c.query("select pg_advisory_unlock(424242)").catch(() => undefined);
    c.release();
  }
}

const state = singleton("migrations", () => ({ done: null as Promise<void> | null }));

/** Resolves once the database is migrated. A failure (database down) is retried on the next call. */
export function ready(): Promise<void> {
  state.done ??= migrate().catch((e) => {
    state.done = null;
    console.error(`[db] ${(e as Error).message}`);
    throw e;
  });
  return state.done;
}
