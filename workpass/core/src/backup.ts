import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { cp } from "node:fs/promises";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import type { Context } from "./context.ts";
import { fail, timeOf } from "./util.ts";

const APP = "NetraIQ WorkPass 2";

/** Database and photos into a new folder inside `to`. Counting goes on meanwhile. Camera passwords stay sealed in it. */
export async function makeBackup(c: Context, to: string): Promise<string> {
  const at = timeOf(c.now()), dest = path.join(to, `WorkPass-backup-${at.replace(" ", "-").replaceAll(":", "")}`);
  if (!existsSync(to)) fail("That folder does not exist.");
  if (path.resolve(to, ".").startsWith(path.resolve(c.photos))) fail("Choose a folder outside the WorkPass data.");
  if (existsSync(dest)) fail("There is already a backup of this second.", 409);
  mkdirSync(dest);
  await backup(c.db.raw, path.join(dest, "workpass.db"));
  await cp(c.photos, path.join(dest, "photos"), { recursive: true });                       // not at once: entries keep coming in
  writeFileSync(path.join(dest, "backup.json"), JSON.stringify({ app: APP, at }));          // last: marks a complete backup
  return dest;
}

/** Puts a backup in place of the present data. The service must be closed. The present data is kept beside it, as before-restore. */
export function restore(dir: string, from: string): string {
  let ok = false;
  try { ok = JSON.parse(readFileSync(path.join(from, "backup.json"), "utf8")).app === APP; } catch { /* not ours */ }
  if (!ok || !existsSync(path.join(from, "workpass.db"))) fail("That folder is not a complete WorkPass backup.");
  const db = new DatabaseSync(path.join(from, "workpass.db"), { readOnly: true });
  try { if ((db.prepare("pragma quick_check").get() as any)?.quick_check !== "ok") fail("The database in this backup is damaged."); } finally { db.close(); }
  const fresh = path.join(dir, "restoring"), old = path.join(dir, "before-restore"), parts = ["workpass.db", "workpass.db-wal", "workpass.db-shm", "photos"];
  rmSync(fresh, { recursive: true, force: true });
  mkdirSync(fresh, { recursive: true });
  copyFileSync(path.join(from, "workpass.db"), path.join(fresh, "workpass.db"));
  if (existsSync(path.join(from, "photos"))) cpSync(path.join(from, "photos"), path.join(fresh, "photos"), { recursive: true });
  rmSync(old, { recursive: true, force: true });                                            // the one before the last restore
  mkdirSync(old);
  for (const p of parts) if (existsSync(path.join(dir, p))) renameSync(path.join(dir, p), path.join(old, p));
  for (const p of parts) if (existsSync(path.join(fresh, p))) renameSync(path.join(fresh, p), path.join(dir, p));
  rmSync(fresh, { recursive: true, force: true });
  return old;
}
