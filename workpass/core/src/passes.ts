import type { Context } from "./context.ts";
import type { Staff } from "./staff.ts";
import { dayOf, fail, isDay, isTime, msOf, text, timeOf, type Body } from "./util.ts";

export type Dir = "in" | "out" | "seen";
export interface Pass { id: string; camera_id: string; dept_id: string | null; at: string; day: string; dir: Dir; staff_id: string | null; name: string | null; score: number | null; checked: string | null; photo: string | null; scene: string | null }
/** The name shown: that of the staff member today, or the name written on the entry. */
const SELECT = `select p.id, p.camera_id, p.dept_id, p.at, p.day, p.dir, p.staff_id, coalesce(s.name, p.name) name, p.score, p.checked, p.photo, p.scene,
  coalesce(c.name, 'Removed camera') camera from passes p left join staff s on s.id = p.staff_id left join cameras c on c.id = p.camera_id`;

export class Passes {
  #c: Context;
  #staff: Staff;
  constructor(c: Context, staff: Staff) { this.#c = c; this.#staff = staff; }

  /** From the vision service. The same one twice, or one the user deleted, is ignored. Returns true when it is new. */
  add(b: Body): boolean {
    const db = this.#c.db, id = text(b.id, 120), cam = db.one("select id, dept_id, door from cameras where id = ?", text(b.camera_id, 60)) ?? fail("unknown camera");
    const at = isTime(b.at) ? b.at.slice(0, 19) : fail("bad time"), dir = b.dir as Dir;
    if (!/^[\w:.-]+$/.test(id) || !["in", "out", "seen"].includes(dir)) fail("bad entry");
    const staff_id = b.staff_id && db.one("select 1 from staff where id = ?", String(b.staff_id)) ? String(b.staff_id) : null;
    const track = Number.isInteger(b.track) ? Number(b.track) : null, file = (v: unknown) => (typeof v === "string" && v.startsWith("passes/") && this.#c.photo(v) ? v : null);
    const added = db.tx(() => {
      if (db.one("select 1 from passes_deleted where id = ?", id)) return false;
      if (!db.insert("passes", { id, camera_id: cam.id, dept_id: cam.door ? cam.dept_id : null, at, day: at.slice(0, 10), dir, line: text(b.line, 40) || null, track, staff_id, name: null,
        score: typeof b.score === "number" ? b.score : null, photo: file(b.photo), scene: file(b.scene) }, "or ignore")) return false;
      // the same person was only "seen" a moment before: the real entry replaces that
      if (dir === "in" && track !== null) for (const s of db.all("select id, at from passes where camera_id = ? and day = ? and dir = 'seen' and track = ?", cam.id, at.slice(0, 10), track))
        if (Math.abs(msOf(s.at) - msOf(at)) <= 600_000) this.#drop(s.id);
      return true;
    });
    if (added) this.#c.changed("passes", { id, day: at.slice(0, 10), dir, camera_id: cam.id });
    return added;
  }

  list(q: { day?: string; camera?: string; dept?: string; dir?: string; limit?: number }): Pass[] {
    const w = ["p.day = ?"], a: (string | number)[] = [isDay(q.day) ? q.day : dayOf(this.#c.now())];
    if (q.camera) { w.push("p.camera_id = ?"); a.push(q.camera); }
    if (q.dept) { w.push("p.dept_id = ?"); a.push(q.dept); }
    if (q.dir) { w.push("p.dir = ?"); a.push(q.dir); } else w.push("p.dir <> 'seen'");
    return this.#c.db.all<Pass>(`${SELECT} where ${w.join(" and ")} order by p.at desc, p.id limit ?`, ...a, Math.min(1000, q.limit || 200));
  }
  /** One person over all days and cameras. */
  search(q: { text: string; from?: string; to?: string; limit?: number }): Pass[] {
    const t = text(q.text, 80) || fail("Write a name."), like = `%${t.replace(/[\\%_]/g, "\\$&")}%`;
    return this.#c.db.all<Pass>(`${SELECT} where (s.name like ? escape '\\' or (p.staff_id is null and p.name like ? escape '\\')) and p.dir <> 'seen' and p.day between ? and ?
      order by p.at desc, p.id limit ?`, like, like, isDay(q.from) ? q.from : "0000-00-00", isDay(q.to) ? q.to : "9999-99-99", Math.min(1000, q.limit || 200));
  }
  #row(id: string) { return this.#c.db.one(`${SELECT} where p.id = ?`, id) ?? fail("not found", 404); }
  #note(id: string, what: string, before: unknown, after: unknown) {
    this.#c.db.insert("pass_changes", { pass_id: id, at: timeOf(this.#c.now()), what, before: before == null ? null : String(before), after: after == null ? null : String(after) });
  }

  /** ok: the name is right; wrong: it is not, and nobody knows who; named: it is staff_id. */
  check(id: string, b: Body) {
    const p = this.#row(id), v = b.verdict;
    if (v === "ok") this.#c.db.run("update passes set checked = 'ok' where id = ?", id);
    else if (v === "wrong" || v === "named") {
      const s = v === "named" ? this.#staff.get(String(b.staff_id ?? "")) : null;
      this.#c.db.tx(() => {
        this.#c.db.run("update passes set checked = ?, staff_id = ?, name = null where id = ?", v as string, s?.id ?? null, id);
        if ((p.name ?? null) !== (s?.name ?? null)) this.#note(id, "name", p.name, s?.name);
      });
    } else fail("verdict: ok, wrong or named");
    this.#c.changed("passes", { id, day: p.day });
  }
  /** "Yes, correct (don't train)": keeps up to 4 camera faces of this entry for matching only. */
  confirm(id: string, b: Body) {
    const s = this.#staff.get(String(b.staff_id ?? "")), p = this.#row(id);
    if (p.staff_id !== s.id) fail("This entry has another name. Choose the right person first.", 409);
    this.#staff.addPhotos(s.id, (Array.isArray(b.faces) ? b.faces : []).slice(0, 4).map((f) => ({ face: String(f) })), "confirmed");
    this.check(id, { verdict: "ok" });
  }
  /** Correct a count: In instead of Out or the other way round. */
  turn(id: string, dir: unknown) {
    if (dir !== "in" && dir !== "out") fail("Direction: in or out.");
    const p = this.#row(id);
    if (p.dir === dir) return;
    this.#c.db.tx(() => { this.#c.db.run("update passes set dir = ? where id = ?", dir as string, id); this.#note(id, "direction", p.dir, dir); });
    this.#c.changed("passes", { id, day: p.day });
  }
  history(id: string) { return this.#c.db.all("select at, what, before, after from pass_changes where pass_id = ? order by id", id); }

  #drop(id: string) {
    const db = this.#c.db;
    db.run("insert or ignore into passes_deleted (id, at) values (?, ?)", id, timeOf(this.#c.now()));
    return db.run("delete from passes where id = ?", id);
  }
  remove(ids: unknown) {
    const list = (Array.isArray(ids) ? ids : []).slice(0, 1000).map(String), files: string[] = [];
    const n = this.#c.db.tx(() => list.reduce((sum, id) => {
      const p = this.#c.db.one("select photo, scene from passes where id = ?", id);
      if (!p) return sum;
      files.push(p.photo, p.scene);
      this.#c.db.run("delete from pass_changes where pass_id = ?", id);
      return sum + this.#drop(id);
    }, 0));
    this.#c.dropPhotos(...files);                 // only after the database has really let them go
    if (n) this.#c.changed("passes");
    return n;
  }
  /** Camera faces of the person of this entry, for "Yes, correct" and for a new person. */
  faces(id: string) {
    const p = this.#c.db.one("select camera_id, track, at from passes where id = ?", id) ?? fail("not found", 404), photos: string[] = [];
    let guess: string | null = null;
    if (p.track !== null) for (const f of this.#c.db.all("select photos, name, at from faces where camera_id = ? and track = ? order by at desc", p.camera_id, p.track)) {
      if (Math.abs(msOf(f.at) - msOf(p.at)) > 3_600_000) continue;
      photos.push(...JSON.parse(f.photos));
      guess ??= f.name;
    }
    return { photos: photos.slice(0, 8), guess };
  }
  /** In and out of every camera on a day, for the camera grid. */
  perCamera(day: string) {
    const by: Record<string, { in: number; out: number; last: string }> = {};
    for (const r of this.#c.db.all("select camera_id, dir, count(*) n, max(at) last from passes where day = ? and dir <> 'seen' group by 1, 2", day)) {
      const x = (by[r.camera_id] ??= { in: 0, out: 0, last: "" });
      x[r.dir as "in" | "out"] = r.n;
      if (r.last > x.last) x.last = r.last;
    }
    return by;
  }
  /** Counts of a day per hour and door, for the counter and the camera grid. */
  counts(day: string, by: { camera?: string; dept?: string } = {}) {
    const hours = Array.from({ length: 24 }, (_, h) => ({ h, in: 0, out: 0, staff_in: 0, staff_out: 0 }));
    for (const r of this.#c.db.all(`select cast(substr(at, 12, 2) as integer) h, dir, sum(staff_id is not null or name is not null) known, count(*) n from passes
      where day = ? and dir <> 'seen' and (? = '' or camera_id = ?) and (? = '' or dept_id = ?) group by 1, 2`, day, by.camera ?? "", by.camera ?? "", by.dept ?? "", by.dept ?? "")) {
      const x = hours[r.h], d = r.dir as "in" | "out";
      x[d] += r.n; x[`staff_${d}`] += r.known;
    }
    const sum = (k: "in" | "out" | "staff_in" | "staff_out") => hours.reduce((a, x) => a + x[k], 0);
    return { day, hours, in: sum("in"), out: sum("out"), staff_in: sum("staff_in"), staff_out: sum("staff_out") };
  }
}
