// SQLite on the client PC (adapted from the Postgres schema in db/migrations and web/server). Migrations run at start.
import Database from "better-sqlite3";
import * as os from "node:os";
import { DB_FILE } from "./paths";

const MIGRATIONS: string[] = [
  `create table settings (key text primary key, value text not null);
   create table hubs (
     id text primary key, name text not null, brand text not null default 'dahua', host text not null,
     https integer not null default 0, http_port integer not null default 80, rtsp_port integer not null default 554,
     username text not null default 'admin', password_enc blob, channels integer not null default 8,
     rtsp_template text, snapshot_template text, created_at text not null default (datetime('now')));
   create table cameras (
     id text primary key, name text not null, kind text not null check (kind in ('nvr','ip','webcam')),
     hub_id text references hubs(id) on delete cascade, channel integer,
     source text not null default '{}', secret_enc blob, enabled integer not null default 1, ai_on integer not null default 0,
     sort integer not null default 0, hint text, settings text not null default '{}',
     created_at text not null default (datetime('now')));
   create table staff (id text primary key, name text not null, role text, consent integer not null default 1,
     created_at text not null default (datetime('now')));
   create table staff_photos (id integer primary key, staff_id text not null references staff(id) on delete cascade,
     file text not null, camera_face text, created_at text not null default (datetime('now')));
   create table face_sightings (id text primary key, camera_id text, camera text, ts real not null, at text not null,
     photos text not null, vec text, model text, name text, score real, hidden integer not null default 0);
   create index face_sightings_ts on face_sightings(ts);
   create table samples (id integer primary key, camera_id text not null, t integer not null, n integer not null,
     sitting integer not null, standing integer not null, working integer not null, phone integer not null,
     eating integer not null, talking integer not null, people text not null, objects text not null);
   create index samples_cam_t on samples(camera_id, t);
   create table daily_summaries (day text not null, camera_id text not null, samples integer not null, people_avg real not null,
     peak integer not null, person_samples integer not null, working integer not null, sitting integer not null,
     standing integer not null, phone integer not null, eating integer not null, talking integer not null,
     primary key (day, camera_id));`,
  // 2: no fixed limit on AI cameras (0 = no limit); the free-memory check still protects the PC
  `update settings set value = '0' where key = 'max_ai';`,
  // 3: people counter: every time someone crosses a counting line (kept, like the daily summaries)
  `create table crossings (id text primary key, camera_id text not null, at text not null, day text not null, hour integer not null,
     dir text not null check (dir in ('in', 'out')), line text, line_name text, pid integer, name text);
   create index crossings_day on crossings (day, camera_id);`,
  // 4: crossing pictures (person close-up + whole view) and the user's check of the name ('ok' | 'wrong' | 'named')
  `alter table crossings add column photo text;
   alter table crossings add column frame text;
   alter table crossings add column checked text;`,
  // 5: "seen" records (everyone a counting camera saw, also without crossing a line): widen the direction check
  `create table crossings_new (id text primary key, camera_id text not null, at text not null, day text not null, hour integer not null,
     dir text not null check (dir in ('in', 'out', 'seen')), line text, line_name text, pid integer, name text, photo text, frame text, checked text);
   insert into crossings_new select id, camera_id, at, day, hour, dir, line, line_name, pid, name, photo, frame, checked from crossings;
   drop table crossings;
   alter table crossings_new rename to crossings;
   create index crossings_day on crossings (day, camera_id);`,
  // 6: entries the user deleted: the engine's own copy of the day still has them, so the import must skip them for good
  `create table crossings_deleted (id text primary key, at text not null default (datetime('now', 'localtime')));`,
];

export let db: Database.Database;

export function openDb() {
  db = new Database(DB_FILE);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  const v = db.pragma("user_version", { simple: true }) as number;
  for (let i = v; i < MIGRATIONS.length; i++) {
    db.transaction(() => { db.exec(MIGRATIONS[i]); db.pragma(`user_version = ${i + 1}`); })();
  }
  return db;
}
export function closeDb() { try { db?.close(); } catch { /* closed */ } }

// ------------------------------------------------------------------ app settings
export type Settings = {
  max_ai: number; ai_level: "light" | "standard" | "full"; retention_days: number; keep_in_tray: boolean;
  office: { from: string; to: string; days: string[] }; pin_hash: string | null;
};
export const DEFAULTS: Settings = {
  max_ai: 0, ai_level: "standard", retention_days: 30, keep_in_tray: false,
  office: { from: "09:00", to: "19:00", days: ["mon", "tue", "wed", "thu", "fri", "sat"] }, pin_hash: null,
};
/** How many cameras may run AI at once: max_ai, or no limit when it is 0. */
export const aiCap = (s: Settings = getSettings()) => (s.max_ai > 0 ? s.max_ai : Infinity);
export function getSettings(): Settings {
  const out: Record<string, unknown> = { ...DEFAULTS };
  for (const r of db.prepare("select key, value from settings").all() as { key: string; value: string }[]) {
    try { out[r.key] = JSON.parse(r.value); } catch { /* bad row */ }
  }
  return out as Settings;
}
export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]) {
  db.prepare("insert into settings(key, value) values (?, ?) on conflict(key) do update set value = excluded.value").run(k, JSON.stringify(v));
}
