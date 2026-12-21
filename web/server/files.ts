// Each company's files (AI reports, notifications and their pictures, staff photos) in the `files` table.
// Paths look like "reports/<id>.json" or "alerts/2026-12-12/<id>.jpg".
import "server-only";
import { exec, many, one } from "./db";

export function validPath(p: string) {
  return typeof p === "string" && p.length > 0 && p.length <= 300 && !p.startsWith("/") && !p.includes("..")
    && /^[\w./@-]+$/.test(p);
}

export async function getFile(company: string, path: string): Promise<{ content: Buffer; content_type: string; updated_at: string } | null> {
  return one("select content, content_type, updated_at from files where company_id = $1 and path = $2", [company, path]);
}

export async function getJson<T>(company: string, path: string, fallback: T): Promise<T> {
  const f = await getFile(company, path);
  if (!f) return fallback;
  try { return JSON.parse(f.content.toString("utf-8")) as T; } catch { return fallback; }
}

export async function putFile(company: string, path: string, content: Buffer, contentType = "application/octet-stream") {
  await exec(
    `insert into files (company_id, path, content, content_type, updated_at) values ($1, $2, $3, $4, now())
     on conflict (company_id, path) do update set content = excluded.content, content_type = excluded.content_type, updated_at = now()`,
    [company, path, content, contentType]);
}

export const putJson = (company: string, path: string, value: unknown) =>
  putFile(company, path, Buffer.from(JSON.stringify(value), "utf-8"), "application/json");

const likePrefix = (prefix: string) => prefix.replace(/[\\%_]/g, (c) => `\\${c}`) + "%";

/** Files directly or deeper under a prefix such as "requests/" (names relative to the prefix), oldest name first. */
export async function listFiles(company: string, prefix: string, limit = 1000): Promise<{ name: string; size: number; updated_at: string }[]> {
  const rows = await many<{ path: string; size: number; updated_at: string }>(
    "select path, size, updated_at from files where company_id = $1 and path like $2 order by path limit $3",
    [company, likePrefix(prefix), limit]);
  return rows.map((r) => ({ name: r.path.slice(prefix.length), size: r.size, updated_at: r.updated_at }));
}

export async function removeFiles(company: string, paths: string[]) {
  if (paths.length) await exec("delete from files where company_id = $1 and path = any($2::text[])", [company, paths]);
}

export async function removePrefix(company: string, prefix: string) {
  await exec("delete from files where company_id = $1 and path like $2", [company, likePrefix(prefix)]);
}
