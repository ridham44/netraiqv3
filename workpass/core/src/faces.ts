import type { Context } from "./context.ts";
import type { Staff } from "./staff.ts";
import { fail, isTime, text, timeOf, type Body } from "./util.ts";

const SAME_PERSON = 0.5;
/** Self-learning only from very sure matches, and only a little of each person per day. */
const LEARN = { score: 0.55, margin: 0.15, faces: 3, perDay: 2, total: 20 };

export class Faces {
  #c: Context;
  #staff: Staff;
  constructor(c: Context, staff: Staff) { this.#c = c; this.#staff = staff; }

  /** From the vision service; the same id again means better photos of the same person. */
  add(b: Body) {
    const id = text(b.id, 120), at = isTime(b.at) ? b.at.slice(0, 19) : fail("bad time");
    const photos = (Array.isArray(b.photos) ? b.photos : []).map(String).filter((p) => p.startsWith("faces/") && this.#c.photo(p));
    if (!/^[\w:.-]+$/.test(id) || !photos.length) fail("bad face record");
    const vec = Array.isArray(b.vec) ? Buffer.from(Float32Array.from(b.vec as number[]).buffer) : null, num = (v: unknown) => (typeof v === "number" ? v : null);
    this.#c.db.run(`insert into faces (id, camera_id, at, track, photos, vec, model, name, score) values (?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict (id) do update set at = excluded.at, photos = excluded.photos, vec = excluded.vec, name = excluded.name, score = excluded.score`,
      id, text(b.camera_id, 60), at, num(b.track), JSON.stringify(photos), vec, text(b.model, 40) || null, text(b.name, 80) || null, num(b.score));
    if (b.staff_id) this.#learn(String(b.staff_id), photos[0], b, at);
    this.#c.changed("faces", { id });
  }
  #learn(staff: string, face: string, b: Body, at: string) {
    if (!(Number(b.score) >= LEARN.score && Number(b.margin) >= LEARN.margin && Number(b.seen) >= LEARN.faces)) return;
    const n = this.#c.db.one("select count(*) total, coalesce(sum(substr(created_at, 1, 10) = ?), 0) today, coalesce(sum(from_face = ?), 0) same from staff_photos where staff_id = ? and source = 'learned'", at.slice(0, 10), face, staff)!;
    if (n.total >= LEARN.total || n.today >= LEARN.perDay || n.same) return;
    try { this.#staff.addPhotos(staff, [{ face }], "learned"); } catch { /* full, or the person was deleted a moment ago */ }
  }

  /** "Seen by the cameras": the last 3 days, photos of one person together, most recent first. */
  groups(limit = 60) {
    const used = new Set(this.#c.db.all("select from_face f from staff_photos where from_face is not null").map((x) => x.f));
    const since = timeOf(new Date(this.#c.now().getTime() - 3 * 86_400_000)), names = new Map(this.#c.db.all("select id, name from cameras").map((x) => [x.id, x.name]));
    type G = { key: string; records: string[]; photos: { file: string; camera: string; at: string }[]; cameras: string[]; first: string; last: string; names: Map<string, number>; sum?: Float32Array; model: string | null };
    const out: G[] = [];
    for (const f of this.#c.db.all("select * from faces where hidden = 0 and at >= ? order by at desc limit 600", since)) {
      const photos = (JSON.parse(f.photos) as string[]).filter((p) => !used.has(p)), camera = names.get(f.camera_id) ?? "Removed camera";
      if (!photos.length) continue;
      const v = f.vec ? unit(new Float32Array(Uint8Array.from(f.vec as Uint8Array).buffer)) : undefined;
      let g = v && out.find((x) => x.sum && x.model === f.model && x.sum.length === v.length && dot(unit(x.sum), v) >= SAME_PERSON);
      if (!g) out.push(g = { key: f.id, records: [], photos: [], cameras: [], first: f.at, last: f.at, names: new Map(), sum: v?.slice(), model: f.model });
      else g.sum = g.sum!.map((x, i) => x + v![i]);
      g.records.push(f.id);
      g.photos.push(...photos.map((file) => ({ file, camera, at: f.at })));
      if (!g.cameras.includes(camera)) g.cameras.push(camera);
      if (f.at < g.first) g.first = f.at;
      if (f.name) g.names.set(f.name, Math.max(g.names.get(f.name) ?? 0, f.score ?? 0));
    }
    return out.slice(0, limit).map(({ sum, model, names: n, ...g }) => {
      const best = [...n].sort((a, b) => b[1] - a[1])[0];
      return { ...g, photos: g.photos.slice(0, 12), guess: best ? { name: best[0], score: best[1] || null } : null };
    });
  }
  hide(ids: string[]) { this.#c.db.tx(() => ids.forEach((id) => this.#c.db.run("update faces set hidden = 1 where id = ?", id))); this.#c.changed("faces"); }
  /** Deletes records with every photo of them, so a person can be forgotten completely. */
  remove(ids: string[]) {
    const files: string[] = [];
    this.#c.db.tx(() => ids.forEach((id) => {
      const r = this.#c.db.one("select photos from faces where id = ?", id);
      if (r) { files.push(...JSON.parse(r.photos)); this.#c.db.run("delete from faces where id = ?", id); }
    }));
    this.#c.dropPhotos(...files, ...files.map((f) => f.replace(/\.jpg$/, "_f.jpg")));
    this.#c.changed("faces");
  }
}
function unit(v: Float32Array) { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); }
function dot(a: Float32Array, b: Float32Array) { let t = 0; for (let i = 0; i < a.length; i++) t += a[i] * b[i]; return t; }
