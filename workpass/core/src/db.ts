import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const MIGRATIONS = [`
  create table settings (key text primary key, value text not null) strict;
  create table recorders (
    id text primary key, name text not null, brand text not null check (brand in ('dahua', 'hikvision', 'generic')),
    host text not null, https integer not null default 0, http_port integer not null default 80,
    rtsp_port integer not null default 554, username text not null default 'admin', secret blob,
    channels integer not null default 8, video_pattern text, picture_pattern text, created_at text not null) strict;
  create table departments (id text primary key, name text not null collate nocase unique, created_at text not null) strict;
  create table cameras (
    id text primary key, name text not null, kind text not null check (kind in ('recorder', 'ip', 'webcam')),
    recorder_id text references recorders(id) on delete cascade, channel integer,
    video_url text, picture_url text, username text, secret blob, device text, hint text,
    enabled integer not null default 1, ai integer not null default 0, sort integer not null default 0,
    dept_id text references departments(id) on delete set null, door text check (door in ('in', 'out')),
    lines text not null default '[]', created_at text not null,
    unique (recorder_id, channel)) strict;
  create table staff (id text primary key, name text not null, role text, created_at text not null) strict;
  create table staff_photos (
    id integer primary key, staff_id text not null references staff(id) on delete cascade, file text not null unique,
    source text not null check (source in ('upload', 'camera', 'learned', 'confirmed')), from_face text,
    created_at text not null) strict;
  create index staff_photos_staff on staff_photos(staff_id);

  -- everybody who crossed a line (in, out) or was only seen by a counting camera (seen)
  create table passes (
    id text primary key, camera_id text not null, dept_id text, at text not null, day text not null,
    dir text not null check (dir in ('in', 'out', 'seen')), line text, track integer,
    staff_id text references staff(id) on delete set null, name text, score real,
    checked text check (checked in ('ok', 'wrong', 'named')), photo text, scene text) strict;
  create index passes_day on passes(day, camera_id);
  create index passes_dept on passes(dept_id, day);
  create index passes_staff on passes(staff_id, at);
  create index passes_name on passes(name collate nocase, at) where name is not null;
  create table pass_changes (id integer primary key, pass_id text not null, at text not null, what text not null,
    before text, after text) strict;
  create index pass_changes_pass on pass_changes(pass_id);
  create table passes_deleted (id text primary key, at text not null) strict;

  -- faces the cameras took, for "Seen by the cameras"
  create table faces (
    id text primary key, camera_id text not null, at text not null, track integer, photos text not null, vec blob, model text,
    name text, score real, hidden integer not null default 0) strict;
  create index faces_at on faces(at);
  create table camera_events (id integer primary key, camera_id text not null, at text not null, what text not null,
    seconds real, reason text) strict;
  create index camera_events_at on camera_events(at);
`];

type Row = Record<string, any>;

/** A small layer over node:sqlite: statements are prepared once, and changes that belong together are saved together. */
export class Db {
  raw: DatabaseSync;
  #cache = new Map<string, ReturnType<DatabaseSync["prepare"]>>();
  #depth = 0;

  constructor(file: string) {
    this.raw = new DatabaseSync(file);
    this.raw.exec("pragma journal_mode = wal; pragma synchronous = normal; pragma foreign_keys = on; pragma busy_timeout = 5000;");
    const have = Number(this.one("pragma user_version")!.user_version);
    if (have > MIGRATIONS.length) {
      this.raw.close();
      throw new Error("This data belongs to a newer version of WorkPass.");
    }
    for (let i = have; i < MIGRATIONS.length; i++) this.tx(() => this.raw.exec(`${MIGRATIONS[i]}; pragma user_version = ${i + 1}`));
  }
  #prep(sql: string) {
    let s = this.#cache.get(sql);
    if (!s) this.#cache.set(sql, (s = this.raw.prepare(sql)));
    return s;
  }
  all<T = Row>(sql: string, ...a: SQLInputValue[]): T[] { return this.#prep(sql).all(...a) as T[]; }
  one<T = Row>(sql: string, ...a: SQLInputValue[]): T | undefined { return this.#prep(sql).get(...a) as T | undefined; }
  /** Returns the number of changed rows. */
  run(sql: string, ...a: SQLInputValue[]): number { return Number(this.#prep(sql).run(...a).changes); }
  insert(table: string, row: Record<string, SQLInputValue>, or = ""): number {
    const k = Object.keys(row);
    return this.run(`insert ${or} into ${table} (${k.join(", ")}) values (${k.map(() => "?").join(", ")})`, ...k.map((x) => row[x]));
  }
  update(table: string, id: string, row: Record<string, SQLInputValue>): number {
    const k = Object.keys(row);
    if (!k.length) return this.one(`select 1 from ${table} where id = ?`, id) ? 1 : 0;
    return this.run(`update ${table} set ${k.map((x) => `${x} = ?`).join(", ")} where id = ?`, ...k.map((x) => row[x]), id);
  }
  tx<T>(work: () => T): T {
    if (this.#depth) return work();
    this.raw.exec("begin immediate");
    this.#depth++;
    try {
      const r = work();
      this.raw.exec("commit");
      return r;
    } catch (e) {
      this.raw.exec("rollback");
      throw e;
    } finally {
      this.#depth--;
    }
  }
  close() { this.#cache.clear(); this.raw.close(); }
}
