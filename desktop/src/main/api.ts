// The window's API, over Electron IPC (no HTTP): the same route names the v2 website used, so the pages copied from web/
// need few changes. Staff / faces logic adapted from web/server/api/reports.ts, setup from web/server/api/manage.ts.
import { BrowserWindow, dialog } from "electron";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type Cam, type CountLine, type Hub, cams, countLines, decrypt, encrypt, hubChannelSource, hubs } from "./cameras";
import { DEFAULTS, aiCap, closeDb, db, getSettings, openDb, setSetting, type Settings } from "./db";
import { DigestClient } from "./digest";
import { engines, grabFrame, grabPicture } from "./engine";
import { CROSS_DIR, DATA, DB_FILE, FACES_DIR, PHOTOS, STAFF_DIR } from "./paths";
import { health } from "./health";

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }
const fail = (msg: string, status = 400): never => { throw new ApiError(status, msg); };
type Ctx = { params: Record<string, string>; body: any; query: URLSearchParams };
type Handler = (c: Ctx) => unknown | Promise<unknown>;
const routes: { method: string; re: RegExp; keys: string[]; fn: Handler }[] = [];
function route(spec: string, fn: Handler) {
  const [method, p] = spec.split(" ");
  const keys: string[] = [];
  const re = new RegExp("^" + p.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([\\w.-]+)"; }) + "$");
  routes.push({ method, re, keys, fn });
}

// ------------------------------------------------------------------ PIN lock (optional, set in Setup)
export let locked = false;
export const lockAtStart = () => { locked = !!getSettings().pin_hash; };
const hashPin = (pin: string, salt = randomBytes(16).toString("hex")) => `${salt}:${scryptSync(pin, salt, 32).toString("hex")}`;
function pinOk(pin: string): boolean {
  const h = getSettings().pin_hash;
  if (!h) return true;
  const [salt, want] = h.split(":");
  const got = scryptSync(String(pin), salt, 32);
  return timingSafeEqual(got, Buffer.from(want, "hex"));
}
let pinFails = 0, pinWait = 0;
const OPEN = new Set(["GET /api/lock", "POST /api/unlock", "GET /api/app"]);

export async function handle(method: string, url: string, body: unknown): Promise<{ status: number; data: unknown }> {
  const u = new URL(url, "app://x");
  const key = `${method} ${u.pathname}`;
  if (locked && !OPEN.has(key)) return { status: 423, data: { error: "locked" } };
  for (const r of routes) {
    const m = r.method === method ? r.re.exec(u.pathname) : null;
    if (!m) continue;
    try {
      const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
      const data = await r.fn({ params, body: body ?? {}, query: u.searchParams });
      return { status: 200, data: data ?? { ok: true } };
    } catch (e) {
      if (e instanceof ApiError) return { status: e.status, data: { error: e.message } };
      return { status: 500, data: { error: String((e as Error)?.message ?? e).slice(0, 300) } };
    }
  }
  return { status: 404, data: { error: "not found" } };
}

route("GET /api/lock", () => ({ locked, has_pin: !!getSettings().pin_hash }));
route("POST /api/unlock", ({ body }) => {
  if (Date.now() < pinWait) fail("Too many wrong tries. Wait a minute.", 429);
  if (!pinOk(String(body.pin ?? ""))) { if (++pinFails >= 5) { pinWait = Date.now() + 60_000; pinFails = 0; } fail("Wrong PIN", 403); }
  pinFails = 0; locked = false;
  return { ok: true };
});
route("POST /api/lock", () => { if (getSettings().pin_hash) locked = true; return { locked }; });

// ------------------------------------------------------------------ helpers
const str = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const int = (v: unknown, lo: number, hi: number, what: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) fail(`${what} must be a whole number from ${lo} to ${hi}.`);
  return n;
};
const HOST = /^[A-Za-z0-9.-]{1,253}$/;
const newId = (p: string) => `${p}-${randomBytes(5).toString("hex")}`;
function camOrFail(id: string): Cam { return cams().find((c) => c.id === id) ?? fail("Camera not found", 404); }

// ------------------------------------------------------------------ cameras page + camera analysis
route("GET /api/cameras", () => {
  const s = getSettings();
  return {
    max_ai: s.max_ai,
    cameras: cams().filter((c) => c.enabled).map((c) => {
      const sn = engines.snaps.get(c.id);
      return { key: c.id, id: c.id, name: c.name, hint: c.hint ?? (c.kind === "nvr" ? `Channel ${c.channel}` : c.kind === "ip" ? "IP camera" : "Webcam"),
        kind: c.kind, ai_on: !!c.ai_on, can_ai: c.canAi, ai: engines.running(c.id), area: c.settings.area ?? "work",
        has_snap: !!sn?.jpg, snap_age: sn?.t ? Math.round((Date.now() - sn.t) / 1000) : null, snap_err: sn?.err ?? null,
        can_live: !!(c.src.rtsp_url || c.src.webcam !== null) };
    }),
  };
});

route("POST /api/ai-cameras", async ({ body }) => {
  const want: string[] = Array.isArray(body.cams) ? body.cams.map(String) : fail("cams missing");
  const max = aiCap();
  if (want.length > max) fail(`At most ${max} cameras can run AI at once (change it in Setup).`);
  db.transaction(() => {
    db.prepare("update cameras set ai_on = 0").run();
    const on = db.prepare("update cameras set ai_on = 1 where id = ?");
    for (const id of want) on.run(id);
  })();
  await engines.apply();
  return { ok: true };
});

/** Today's figures of a camera from the 20 s samples (within office hours when set). */
export function today(camId: string, day = new Date()) {
  const s = getSettings(), d0 = new Date(day); d0.setHours(0, 0, 0, 0);
  const [fh, fm] = s.office.from.split(":").map(Number), [th, tm] = s.office.to.split(":").map(Number);
  const a = new Date(d0), b = new Date(d0);
  a.setHours(fh || 0, fm || 0); b.setHours(th || 23, tm || 59);
  const r = db.prepare(`select count(*) samples, coalesce(avg(n),0) avg, coalesce(max(n),0) peak, coalesce(sum(n),0) ps,
      coalesce(sum(working),0) working, coalesce(sum(sitting),0) sitting, coalesce(sum(standing),0) standing,
      coalesce(sum(phone),0) phone, coalesce(sum(eating),0) eating, coalesce(sum(talking),0) talking
      from samples where camera_id = ? and t >= ? and t < ?`).get(camId, Math.floor(a.getTime() / 1000), Math.floor(b.getTime() / 1000)) as any;
  const pct = (x: number) => (r.ps ? Math.round((1000 * x) / r.ps) / 10 : 0);
  return { samples: r.samples, people_avg: Math.round(r.avg * 10) / 10, peak: r.peak, person_samples: r.ps,
    working_pct: pct(r.working), sitting_pct: pct(r.sitting), standing_pct: pct(r.standing),
    phone_pct: pct(r.phone), eating_pct: pct(r.eating), talking_pct: pct(r.talking),
    raw: { working: r.working, sitting: r.sitting, standing: r.standing, phone: r.phone, eating: r.eating, talking: r.talking } };
}

route("GET /api/live", async () => {
  const out = [];
  for (const c of cams().filter((x) => engines.running(x.id))) {
    const d = await engines.live(c.id);
    out.push({ id: c.id, name: c.name, area: c.settings.area ?? "work", live: d && {
      in_cabin: d.in_cabin, peak_today: d.peak_today, fps: d.fps, camera_error: d.camera_error, objects: d.objects?.current ?? {},
      people: (d.people ?? []).map((p: any) => ({ id: p.id, person_no: p.person_no, name: p.name ?? null, posture: p.posture,
        doing: p.doing, action: p.action, near: p.near ?? [], talking: !!p.talking, minutes: p.minutes, idle: !!p.idle, seen_ago: p.seen_ago })),
    }, today: today(c.id) });
  }
  return { cameras: out, starting: cams().filter((c) => c.ai_on && c.enabled && !engines.running(c.id)).map((c) => c.name) };
});

// ------------------------------------------------------------------ staff (face enrolment)
const MAX_PHOTOS = 40;
type StaffRow = { id: string; name: string; role: string | null; created_at: string };
function staffList() {
  const ph = db.prepare("select staff_id, file, camera_face from staff_photos order by id").all() as { staff_id: string; file: string; camera_face: string | null }[];
  return (db.prepare("select * from staff order by name collate nocase").all() as StaffRow[]).map((s) => ({
    id: s.id, name: s.name, role: s.role ?? undefined, added: s.created_at.replace(" ", "T") + "Z",
    photos: ph.filter((p) => p.staff_id === s.id).map((p) => p.file),
    camera_faces: ph.filter((p) => p.staff_id === s.id && p.camera_face).map((p) => p.camera_face!) }));
}
/** staff/index.json for the engines' face check (engine/alerts.py reads it, reloads when it changes). */
export function writeStaffIndex() {
  const idx = staffList().filter((s) => s.photos.length).map((s) => ({ id: s.id, name: s.name, photos: s.photos }));
  fs.writeFileSync(path.join(STAFF_DIR, "index.json.tmp"), JSON.stringify(idx));
  fs.renameSync(path.join(STAFF_DIR, "index.json.tmp"), path.join(STAFF_DIR, "index.json"));
}
function jpeg(p: unknown): Buffer {
  const m = typeof p === "string" ? /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(p) : null;
  if (!m) fail("Photos must be JPEG");
  const buf = Buffer.from(m![1], "base64");
  if (buf.length > 3_000_000 || buf[0] !== 0xff || buf[1] !== 0xd8) fail("A photo is too big or not a JPEG");
  return buf;
}
function addPhotos(staffId: string, bufs: Buffer[], cameraFaces: string[] = []) {
  const have = (db.prepare("select file from staff_photos where staff_id = ?").all(staffId) as { file: string }[]).map((x) => x.file);
  if (have.length + bufs.length + cameraFaces.length > MAX_PHOTOS) fail(`At most ${MAX_PHOTOS} photos per person: remove some first.`, 409);
  let n = Math.max(-1, ...have.map((p) => Number(/-(\d+)\.jpg$/.exec(p)?.[1] ?? -1))) + 1;
  const ins = db.prepare("insert into staff_photos (staff_id, file, camera_face) values (?, ?, ?)");
  for (const face of cameraFaces) {
    const src = path.resolve(FACES_DIR, face);
    if (!src.startsWith(path.resolve(FACES_DIR) + path.sep) || !fs.existsSync(src)) fail("That camera photo is no longer available", 404);
    const f = `${staffId}-${n++}.jpg`;
    fs.copyFileSync(src, path.join(STAFF_DIR, f));
    ins.run(staffId, f, face);
  }
  for (const b of bufs) { const f = `${staffId}-${n++}.jpg`; fs.writeFileSync(path.join(STAFF_DIR, f), b); ins.run(staffId, f, null); }
}
function newPerson(b: any) {
  const name = str(b.name, 80), role = str(b.role, 80);
  if (!name) fail("Name is required");
  if (b.consent !== true) fail("The person's consent is required before enrolling their face");
  const id = randomBytes(6).toString("hex");
  db.prepare("insert into staff (id, name, role) values (?, ?, ?)").run(id, name, role || null);
  return id;
}

route("GET /api/staff", () => ({ staff: staffList() }));
route("POST /api/staff", ({ body: b }) => {
  const photos: unknown[] = Array.isArray(b.photos) ? b.photos : [];
  const faces: string[] = Array.isArray(b.faces) ? b.faces.map(String) : [];
  if (photos.length + faces.length < 1) fail("Add at least one face photo");
  const bufs = photos.map(jpeg);
  let id = "";
  db.transaction(() => { id = newPerson(b); addPhotos(id, bufs, faces); })();
  writeStaffIndex();
  return { ok: true, staff: staffList().find((s) => s.id === id) };
});
route("PATCH /api/staff/:id", ({ params, body: b }) => {
  const name = str(b.name, 80);
  if (!name) fail("Name is required");
  if (!db.prepare("update staff set name = ?, role = ? where id = ?").run(name, str(b.role, 80) || null, params.id).changes) fail("not found", 404);
  writeStaffIndex();
  return { ok: true };
});
route("DELETE /api/staff/:id", ({ params }) => {
  const files = db.prepare("select file from staff_photos where staff_id = ?").all(params.id) as { file: string }[];
  if (!db.prepare("delete from staff where id = ?").run(params.id).changes) fail("not found", 404);
  for (const f of files) fs.rmSync(path.join(STAFF_DIR, f.file), { force: true });
  writeStaffIndex();
  return { ok: true };
});
route("POST /api/staff/:id/photos", ({ params, body }) => {
  if (!db.prepare("select 1 from staff where id = ?").get(params.id)) fail("not found", 404);
  addPhotos(params.id, (Array.isArray(body.photos) ? body.photos : [body.photo]).map(jpeg));
  writeStaffIndex();
  return { ok: true, staff: staffList().find((s) => s.id === params.id) };
});
route("DELETE /api/staff/:id/photos/:file", ({ params }) => {
  const n = db.prepare("select count(*) n from staff_photos where staff_id = ?").get(params.id) as { n: number };
  if (n.n <= 1) fail("A person needs at least one photo. Delete the person instead.");
  if (!db.prepare("delete from staff_photos where staff_id = ? and file = ?").run(params.id, params.file).changes) fail("not found", 404);
  fs.rmSync(path.join(STAFF_DIR, params.file), { force: true });
  writeStaffIndex();
  return { ok: true };
});

/** "Identify unknown person" from Camera analysis: a face cropped in the window -> an existing or a new staff member. */
route("POST /api/identify", ({ body: b }) => {
  const photo = jpeg(b.photo);
  let id = String(b.staff_id ?? "");
  db.transaction(() => {
    if (id) { if (!db.prepare("select 1 from staff where id = ?").get(id)) fail("That staff member no longer exists", 404); }
    else id = newPerson(b);
    addPhotos(id, [photo]);
  })();
  writeStaffIndex();
  const s = staffList().find((x) => x.id === id)!;
  return { ok: true, identified: { staff_id: s.id, name: s.name }, staff: s };
});

// people the cameras saw (last 3 days), grouped by face template: groupFaces() from web/server/api/reports.ts
const SAME_PERSON = 0.5;
route("GET /api/staff/faces", () => {
  const used = new Set(staffList().flatMap((s) => s.camera_faces));
  const since = Date.now() / 1000 - 3 * 86400;
  const rows = db.prepare("select * from face_sightings where hidden = 0 and ts >= ? order by ts desc limit 600").all(since) as any[];
  const unit = (v: number[]) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
  const dot = (a: number[], b: number[]) => a.reduce((t, x, i) => t + x * (b[i] ?? 0), 0);
  const groups: any[] = [];
  for (const f of rows) {
    const photos = (JSON.parse(f.photos) as string[]).filter((p) => !used.has(p));
    if (!photos.length) continue;
    const v = f.vec ? unit(JSON.parse(f.vec)) : null;
    let g = v ? groups.find((x) => x.sum && x.model === f.model && dot(unit(x.sum), v) >= SAME_PERSON) : undefined;
    if (!g) { g = { key: f.id, records: [], photos: [], cameras: [], first: f.at, last: f.at, sum: v ? [...v] : undefined, model: f.model, names: new Map() }; groups.push(g); }
    else if (v && g.sum) g.sum = g.sum.map((x: number, i: number) => x + v[i]);
    g.records.push(f.id);
    for (const p of photos) g.photos.push({ path: p, camera: f.camera, at: f.at });
    if (!g.cameras.includes(f.camera)) g.cameras.push(f.camera);
    if (f.at < g.first) g.first = f.at;
    if (f.at > g.last) g.last = f.at;
    if (f.name) g.names.set(f.name, Math.max(g.names.get(f.name) ?? 0, f.score ?? 0));
  }
  return { groups: groups.slice(0, 60).map(({ sum: _s, model: _m, names, ...g }) => {
    const best = [...names.entries()].sort((a: any, b: any) => b[1] - a[1])[0];
    return { ...g, photos: g.photos.slice(0, 12), guess: best ? { name: best[0], score: best[1] || null } : null };
  }) };
});
route("POST /api/staff/faces", ({ body: b }) => {
  const photos: string[] = Array.isArray(b.photos) ? b.photos.map(String) : [];
  const recs: string[] = Array.isArray(b.records) ? b.records.map(String) : [];
  if (b.delete === true || b.hide === true) {
    if (!recs.length && !photos.length) fail("Nothing selected");
    let deleted = 0;
    const drop = new Set(photos);
    for (const r of db.prepare(`select id, photos from face_sightings where id in (${recs.map(() => "?").join(",") || "''"})`).all(...recs) as any[])
      for (const p of JSON.parse(r.photos)) drop.add(p);
    if (b.hide === true) { db.prepare(`update face_sightings set hidden = 1 where id in (${recs.map(() => "?").join(",") || "''"})`).run(...recs); return { ok: true }; }
    for (const r of db.prepare("select id, photos from face_sightings").all() as any[]) {
      const all: string[] = JSON.parse(r.photos), left = all.filter((p) => !drop.has(p));
      if (recs.includes(r.id) || !left.length) db.prepare("delete from face_sightings where id = ?").run(r.id);
      else if (left.length !== all.length) db.prepare("update face_sightings set photos = ? where id = ?").run(JSON.stringify(left), r.id);
    }
    for (const p of drop) { const f = path.resolve(FACES_DIR, p); if (f.startsWith(path.resolve(FACES_DIR) + path.sep) && fs.existsSync(f)) { fs.rmSync(f); deleted++; } }
    return { ok: true, deleted };
  }
  if (!photos.length) fail("Select at least one photo");
  const sid = String(b.staff ?? "");
  if (!db.prepare("select 1 from staff where id = ?").get(sid)) fail("Pick a staff member");
  addPhotos(sid, [], photos.slice(0, MAX_PHOTOS));
  writeStaffIndex();
  return { ok: true, added: photos.length, skipped: 0 };
});

// ------------------------------------------------------------------ people counter
const DAY = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-\d{2}$/;
const localDay = (d = new Date()) => d.toLocaleDateString("en-CA");          // YYYY-MM-DD in this PC's time zone
/** Which cameras count (cam = one id, or all). */
function camFilter(q: URLSearchParams): { sql: string; args: string[] } {
  const cam = q.get("cam");
  return cam && cam !== "all" ? { sql: " and camera_id = ?", args: [cam] } : { sql: "", args: [] };
}
route("GET /api/counter", ({ query: q }) => {
  const day = DAY.test(q.get("day") ?? "") ? q.get("day")! : localDay(), f = camFilter(q);
  const rows = db.prepare(`select hour, dir, name is not null as staff, count(*) as n from crossings where day = ? and dir in ('in', 'out')${f.sql} group by hour, dir, staff`)
    .all(day, ...f.args) as { hour: number; dir: "in" | "out"; staff: number; n: number }[];
  const hours = Array.from({ length: 24 }, (_, h) => ({ h, in: 0, out: 0, staff_in: 0, visitors_in: 0, staff_out: 0, visitors_out: 0 }));
  for (const r of rows) {
    const x = hours[r.hour] as Record<string, number>;
    x[r.dir] += r.n;
    x[`${r.staff ? "staff" : "visitors"}_${r.dir}`] += r.n;
  }
  const sum = (k: string) => hours.reduce((a, x) => a + (x as Record<string, number>)[k], 0);
  const totals = { in: sum("in"), out: sum("out"), staff_in: sum("staff_in"), visitors_in: sum("visitors_in"), staff_out: sum("staff_out"), visitors_out: sum("visitors_out") };
  const events = db.prepare(`select c.at, c.dir, c.name, c.line_name, coalesce(k.name, c.camera_id) as camera from crossings c left join cameras k on k.id = c.camera_id
    where c.day = ? and c.dir in ('in', 'out')${f.sql.replace("camera_id", "c.camera_id")} order by c.at desc limit 100`).all(day, ...f.args);
  const staff = db.prepare(`select name, min(case when dir = 'in' then at end) as first_in, max(case when dir = 'out' then at end) as last_out,
    sum(dir = 'in') as ins, sum(dir = 'out') as outs from crossings where day = ? and name is not null and dir in ('in', 'out')${f.sql} group by name order by first_in`).all(day, ...f.args);
  const counting = cams().filter((c) => c.enabled && countLines(c).length)
    .map((c) => ({ id: c.id, name: c.name, lines: countLines(c).length, ai_on: !!c.ai_on, ai: engines.running(c.id) }));
  return { day, today: localDay(), hours, totals, inside_now: day === localDay() ? Math.max(0, totals.in - totals.out) : null, events, staff, counting,
    cameras: cams().filter((c) => c.enabled).map((c) => ({ id: c.id, name: c.name, lines: countLines(c).length, ai_on: !!c.ai_on, can_ai: c.canAi })) };
});
route("GET /api/counter/month", ({ query: q }) => {
  const month = MONTH.test(q.get("month") ?? "") ? q.get("month")! : localDay().slice(0, 7), f = camFilter(q);
  const days = db.prepare(`select day, sum(dir = 'in') as "in", sum(dir = 'out') as out, sum(dir = 'in' and name is not null) as staff_in
    from crossings where day like ?${f.sql} group by day order by day`).all(`${month}-%`, ...f.args);
  return { month, today: localDay(), days };
});
route("GET /api/counter/lines/:id", ({ params }) => {
  const c = cams().find((x) => x.id === params.id) ?? fail("not found", 404);
  return { id: c.id, name: c.name, lines: countLines(c), ai_on: !!c.ai_on, ai: engines.running(c.id), can_ai: c.canAi };
});
route("PUT /api/counter/lines/:id", async ({ params, body: b }) => {
  const row = db.prepare("select settings from cameras where id = ?").get(params.id) as { settings: string } | undefined ?? fail("not found", 404);
  const xy = (v: unknown): [number, number] => {
    const a = Array.isArray(v) ? v.map(Number) : [];
    if (a.length !== 2 || a.some((n) => !Number.isFinite(n) || n < 0 || n > 1)) fail("A line point is outside the picture.");
    return [Math.round(a[0] * 1e4) / 1e4, Math.round(a[1] * 1e4) / 1e4];
  };
  const lines: CountLine[] = (Array.isArray(b.lines) ? b.lines : []).slice(0, 8).map((l: any, i: number) => ({
    id: str(l.id, 20) || `l${i + 1}`, name: str(l.name, 40) || `Line ${i + 1}`, a: xy(l.a), b: xy(l.b), in: Number(l.in) === -1 ? -1 : 1 }));
  const settings = JSON.parse(row.settings || "{}");
  settings.counter = { ...(settings.counter ?? {}), lines };
  db.prepare("update cameras set settings = ? where id = ?").run(JSON.stringify(settings), params.id);
  if (b.ai === true) db.prepare("update cameras set ai_on = 1 where id = ?").run(params.id);
  await engines.apply();
  return { ok: true, lines };
});

// ------------------------------------------------------------------ camera selection: one AI camera, who crossed its lines
route("GET /api/camview", ({ query: q }) => {
  const list = cams().filter((c) => c.enabled && c.canAi)
    .map((c) => ({ id: c.id, name: c.name, ai_on: !!c.ai_on, ai: engines.running(c.id), lines: countLines(c).length }));
  const cam0 = list.find((c) => c.id === q.get("cam")) ?? list.find((c) => c.ai_on) ?? list[0] ?? null;
  const day = DAY.test(q.get("day") ?? "") ? q.get("day")! : localDay(), dir = q.get("dir") ?? "in";
  if (!cam0) return { cameras: list, cam: null, day, today: localDay(), entries: [], totals: { in: 0, out: 0 } };
  // how fast its AI works (pictures analysed a second) and this computer's free memory: counting needs about 5 a second
  const fps = cam0.ai ? engines.cabin.get(cam0.id)?.d?.fps ?? null : null;
  const cam = { ...cam0, count_lines: countLines(cams().find((c) => c.id === cam0.id)!),
    speed: { fps: typeof fps === "number" ? fps : null, free_mb: Math.round(os.freemem() / 2 ** 20), total_mb: Math.round(os.totalmem() / 2 ** 20) } };
  const totals = db.prepare("select coalesce(sum(dir = 'in'), 0) as \"in\", coalesce(sum(dir = 'out'), 0) as out from crossings where camera_id = ? and day = ?").get(cam.id, day);
  const rows = db.prepare(`select id, at, dir, name, line_name, photo, frame, checked, pid from crossings where camera_id = ? and day = ?
    ${["in", "out", "seen"].includes(dir) ? "and dir = ?" : ""} order by at desc limit 200`).all(cam.id, day, ...(["in", "out", "seen"].includes(dir) ? [dir] : [])) as any[];
  // the face photos the camera AI took of the same person (same tracking number, close in time): better for training
  const faces = db.prepare("select at, photos, name from face_sightings where camera_id = ? and at like ? and hidden = 0").all(cam.id, `${day}%`) as { at: string; photos: string; name: string | null }[];
  const entries = rows.map(({ pid, ...e }) => {
    const t = Date.parse(e.at.replace(" ", "T"));
    let best: { photos: string[]; name: string | null; gap: number } | null = null;
    for (const f of faces) {
      const ph = (JSON.parse(f.photos) as string[]).filter((x) => new RegExp(`-${cam.id}-${pid}-\\d+\\.jpg$`).test(x));
      const gap = Math.abs(Date.parse(f.at) - t);
      if (ph.length && pid != null && gap < 10 * 60_000 && (!best || gap < best.gap)) best = { photos: ph, name: f.name, gap };
    }
    return { ...e, faces: best ? best.photos.slice(0, 4) : [], face_name: best?.name ?? null };
  });
  return { cameras: list, cam, day, today: localDay(), totals, entries };
});
/** Delete a crossing (a false count, or one not wanted): the row, its pictures, and so its place in the counts. */
route("POST /api/counter/delete", ({ body: b }) => {
  const id = str(b.id, 200);
  const r = db.prepare("select photo, frame from crossings where id = ?").get(id) as { photo: string | null; frame: string | null } | undefined ?? fail("not found", 404);
  for (const f of [r.photo, r.frame]) if (f && /^\d{8}\/[\w-]+\.jpg$/.test(f)) fs.rmSync(path.join(CROSS_DIR, f), { force: true });
  db.transaction(() => {
    db.prepare("insert or ignore into crossings_deleted (id) values (?)").run(id);   // never imported again
    db.prepare("delete from crossings where id = ?").run(id);
  })();
  return { ok: true };
});
/** The user checked the name of a crossing: "ok" (right person), "wrong" (not that person: now a visitor), "named" (given a name). */
route("POST /api/counter/check", ({ body: b }) => {
  const id = str(b.id, 200), verdict = String(b.verdict);
  if (!["ok", "wrong", "named"].includes(verdict)) fail("verdict: ok, wrong or named");
  const name = verdict === "named" ? str(b.name, 80) || fail("Name is required.") : null;
  const ch = verdict === "ok" ? db.prepare("update crossings set checked = 'ok' where id = ?").run(id)
    : db.prepare("update crossings set checked = ?, name = ? where id = ?").run(verdict, name, id);
  if (!ch.changes) fail("not found", 404);
  return { ok: true };
});

// ------------------------------------------------------------------ setup: hubs (NVR / DVR), cameras, settings
route("GET /api/manage", () => ({
  hubs: hubs().map(({ password_enc, ...h }) => ({ ...h, https: !!h.https, has_password: !!password_enc })),
  cameras: (db.prepare("select * from cameras order by sort, created_at").all() as any[]).map(({ secret_enc, source, settings, ...c }) => ({
    ...c, enabled: !!c.enabled, ai_on: !!c.ai_on, has_password: !!secret_enc, source: JSON.parse(source || "{}"),
    settings: JSON.parse(settings || "{}"), running: engines.running(c.id) })),
  settings: { ...getSettings(), pin_hash: undefined, has_pin: !!getSettings().pin_hash },
  defaults: { max_ai: DEFAULTS.max_ai }, cpus: os.cpus().length, mem_gb: Math.round(os.totalmem() / 2 ** 30),
  data_dir: DATA,
}));

function hubFields(b: any, creating: boolean) {
  const f: Record<string, unknown> = {};
  const has = (k: string) => creating || b[k] !== undefined;
  if (has("name")) { f.name = str(b.name, 80); if (!f.name) fail("Name is required."); }
  if (has("brand")) f.brand = ["dahua", "hikvision", "generic"].includes(String(b.brand)) ? b.brand : "dahua";
  if (has("host")) { f.host = str(b.host, 253); if (!HOST.test(f.host as string)) fail("Address: an IP address, e.g. 192.168.0.200"); }
  if (has("https")) f.https = b.https === true || b.https === "true" ? 1 : 0;
  if (has("http_port")) f.http_port = b.http_port === undefined || b.http_port === "" ? (f.https ? 443 : 80) : int(b.http_port, 1, 65535, "Web port");
  if (has("rtsp_port")) f.rtsp_port = b.rtsp_port === undefined || b.rtsp_port === "" ? 554 : int(b.rtsp_port, 1, 65535, "RTSP port");
  if (has("username")) f.username = str(b.username, 60) || "admin";
  if (has("channels")) f.channels = int(b.channels ?? 8, 1, 128, "Channels");
  if (b.rtsp_template !== undefined) f.rtsp_template = str(b.rtsp_template, 500) || null;
  if (b.snapshot_template !== undefined) f.snapshot_template = str(b.snapshot_template, 500) || null;
  if (b.password !== undefined) f.password_enc = encrypt(String(b.password ?? "").slice(0, 200));
  return f;
}
function syncChannels(hubId: string, names: Record<number, string> = {}) {
  const h = db.prepare("select * from hubs where id = ?").get(hubId) as Hub;
  const have = new Set((db.prepare("select channel from cameras where hub_id = ?").all(hubId) as { channel: number }[]).map((r) => r.channel));
  const ins = db.prepare("insert into cameras (id, name, kind, hub_id, channel, sort, enabled) values (?, ?, 'nvr', ?, ?, ?, 1)");
  for (let ch = 1; ch <= h.channels; ch++) if (!have.has(ch)) ins.run(newId("cam"), names[ch] || `${h.name} ch ${ch}`, hubId, ch, ch);
  db.prepare("delete from cameras where hub_id = ? and channel > ?").run(hubId, h.channels);
}
route("POST /api/manage/hubs", async ({ body: b }) => {
  const f = hubFields(b, true), id = newId("hub");
  if (f.brand === "generic" && !f.rtsp_template && !f.snapshot_template) fail("Generic recorders need an RTSP or snapshot address pattern with {channel}.");
  const cols = Object.keys(f);
  db.prepare(`insert into hubs (id, ${cols.join(", ")}) values (?, ${cols.map(() => "?").join(", ")})`).run(id, ...cols.map((k) => f[k]));
  const names: Record<number, string> = {};
  for (const x of (Array.isArray(b.found) ? b.found : []) as { channel: number; name: string }[]) names[Number(x.channel)] = str(x.name, 80);
  syncChannels(id, names);
  await engines.apply();
  return { ok: true, id };
});
route("PATCH /api/manage/hubs/:id", async ({ params, body: b }) => {
  const f = hubFields(b, false), cols = Object.keys(f);
  if (cols.length && !db.prepare(`update hubs set ${cols.map((c) => `${c} = ?`).join(", ")} where id = ?`).run(...cols.map((k) => f[k]), params.id).changes) fail("not found", 404);
  syncChannels(params.id);
  await engines.apply();
  return { ok: true };
});
route("DELETE /api/manage/hubs/:id", async ({ params }) => {
  if (!db.prepare("delete from hubs where id = ?").run(params.id).changes) fail("not found", 404);
  await engines.apply();
  return { ok: true };
});

function urlOk(v: unknown, schemes: string[], what: string): string | null {
  const s = str(v, 500);
  if (!s) return null;
  try { if (!schemes.includes(new URL(s.replace("{password}", "x")).protocol.replace(":", ""))) throw new Error(); }
  catch { fail(`${what}: enter a full address starting with ${schemes.map((x) => `${x}://`).join(" or ")}`); }
  return s;
}
route("POST /api/manage/cameras", async ({ body: b }) => {
  const kind = String(b.kind);
  if (kind !== "ip" && kind !== "webcam") fail("Camera type: IP camera or webcam. NVR cameras come from their recorder.");
  const name = str(b.name, 80) || fail("Name is required.");
  let source: Record<string, unknown>;
  if (kind === "webcam") source = { index: /^\d+$/.test(String(b.index ?? 0)) ? Number(b.index ?? 0) : str(b.index, 120) };
  else {
    source = { rtsp_url: urlOk(b.rtsp_url, ["rtsp", "rtsps", "http", "https"], "Video stream (RTSP)"),
      snapshot_url: urlOk(b.snapshot_url, ["http", "https"], "Snapshot address"), username: str(b.username, 60) || null };
    if (!source.rtsp_url && !source.snapshot_url) fail("Enter the camera's video stream (RTSP) or snapshot address.");
  }
  const id = newId("cam");
  const n = db.prepare("select coalesce(max(sort), 0) + 1 n from cameras").get() as { n: number };
  db.prepare("insert into cameras (id, name, kind, source, secret_enc, sort, hint, settings) values (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, name, kind, JSON.stringify(source), kind === "ip" ? encrypt(String(b.password ?? "")) : null, n.n, str(b.hint, 120) || null,
      JSON.stringify(b.settings && typeof b.settings === "object" ? b.settings : {}));
  return { ok: true, id };
});
route("PATCH /api/manage/cameras/:id", async ({ params, body: b }) => {
  const cur = db.prepare("select * from cameras where id = ?").get(params.id) as any ?? fail("not found", 404);
  const set: Record<string, unknown> = {};
  if (b.name !== undefined) set.name = str(b.name, 80) || fail("Name is required.");
  if (b.enabled !== undefined) { set.enabled = b.enabled ? 1 : 0; if (!b.enabled) set.ai_on = 0; }
  if (b.hint !== undefined) set.hint = str(b.hint, 120) || null;
  if (b.settings !== undefined) {
    if (typeof b.settings !== "object" || Array.isArray(b.settings)) fail("bad settings");
    if (b.settings.area !== undefined && !["work", "meeting", "lunch", "general"].includes(String(b.settings.area))) fail("Area: work, meeting, lunch or general.");
    set.settings = JSON.stringify(b.settings);
  }
  if (cur.kind !== "nvr" && ["rtsp_url", "snapshot_url", "username", "index"].some((k) => b[k] !== undefined)) {
    const s = JSON.parse(cur.source || "{}");
    if (cur.kind === "webcam") s.index = /^\d+$/.test(String(b.index ?? 0)) ? Number(b.index ?? 0) : str(b.index, 120);
    else {
      if (b.rtsp_url !== undefined) s.rtsp_url = urlOk(b.rtsp_url, ["rtsp", "rtsps", "http", "https"], "Video stream (RTSP)");
      if (b.snapshot_url !== undefined) s.snapshot_url = urlOk(b.snapshot_url, ["http", "https"], "Snapshot address");
      if (b.username !== undefined) s.username = str(b.username, 60) || null;
    }
    set.source = JSON.stringify(s);
  }
  if (cur.kind === "ip" && b.password !== undefined) set.secret_enc = encrypt(String(b.password ?? ""));
  const cols = Object.keys(set);
  if (cols.length) db.prepare(`update cameras set ${cols.map((c) => `${c} = ?`).join(", ")} where id = ?`).run(...cols.map((k) => set[k]), params.id);
  engines.snaps.delete(params.id);
  await engines.apply();
  return { ok: true };
});
route("DELETE /api/manage/cameras/:id", async ({ params }) => {
  const cur = db.prepare("select hub_id from cameras where id = ?").get(params.id) as { hub_id: string | null } ?? fail("not found", 404);
  if (cur.hub_id) fail("This camera belongs to an NVR. Switch it off instead, or lower the recorder's channel count.");
  db.prepare("delete from cameras where id = ?").run(params.id);
  await engines.apply();
  return { ok: true };
});

// test a connection: an NVR (one channel's picture) or a single camera; returns the picture to show
const dataUrl = (b: Buffer) => `data:image/jpeg;base64,${b.toString("base64")}`;
function hubFromForm(b: any): Hub {
  const saved = b.id ? (db.prepare("select * from hubs where id = ?").get(b.id) as Hub | undefined) : undefined;
  const f = hubFields({ ...b, password: b.password === "" && saved ? undefined : b.password }, true) as any;
  return { id: "test", ...f, password_enc: f.password_enc ?? saved?.password_enc ?? null } as Hub;
}
route("POST /api/manage/hubs/test", async ({ body: b }) => {
  const h = hubFromForm(b), ch = int(b.channel ?? 1, 1, 128, "Channel");
  const src = hubChannelSource(h, ch);
  const errors: string[] = [];
  if (src.snapshot_url) {
    try { return { ok: true, via: "snapshot", picture: dataUrl(await new DigestClient(src.username ?? "", src.password ?? "").fetch(src.snapshot_url, 8000)) }; }
    catch (e) { errors.push(`Snapshot: ${(e as Error).message}`); }
  }
  if (src.rtsp_url) {
    try { return { ok: true, via: "rtsp", picture: dataUrl(await grabFrame(src.rtsp_url.replace("{password}", encodeURIComponent(src.password ?? "")))) }; }
    catch (e) { errors.push(`RTSP: ${(e as Error).message}`); }
  }
  return { ok: false, error: errors.join(" · ") || "No address to test" };
});
/** Find the recorder's channels (and their names): Dahua ChannelTitle / Hikvision ISAPI, else try each channel's snapshot. */
route("POST /api/manage/hubs/discover", async ({ body: b }) => {
  const h = hubFromForm(b), pw = decrypt(h.password_enc) ?? "", cl = new DigestClient(h.username, pw);
  const base = `${h.https ? "https" : "http"}://${h.host}:${h.http_port}`;
  const found: { channel: number; name: string }[] = [];
  try {
    if (h.brand === "dahua") {
      const t = (await cl.fetch(`${base}/cgi-bin/configManager.cgi?action=getConfig&name=ChannelTitle`, 8000)).toString("utf-8");
      for (const m of t.matchAll(/ChannelTitle\[(\d+)\]\.Name=(.*)/g)) found.push({ channel: Number(m[1]) + 1, name: m[2].trim() });
    } else if (h.brand === "hikvision") {
      for (const p of ["/ISAPI/ContentMgmt/InputProxy/channels", "/ISAPI/System/Video/inputs/channels"]) {
        try {
          const t = (await cl.fetch(`${base}${p}`, 8000)).toString("utf-8");
          for (const m of t.matchAll(/<id>(\d+)<\/id>[\s\S]*?<name>([^<]*)<\/name>/g)) found.push({ channel: Number(m[1]), name: m[2].trim() });
          if (found.length) break;
        } catch { /* try the next */ }
      }
    }
  } catch (e) { if (/401/.test(String(e))) return { ok: false, error: "The recorder refused the user name / password." }; }
  if (!found.length) {                                       // probe channel pictures
    const max = int(b.probe ?? 16, 1, 64, "Channels to try");
    const res = await Promise.all(Array.from({ length: max }, (_, i) => i + 1).map(async (ch) => {
      const s = hubChannelSource(h, ch);
      try { if (s.snapshot_url) { await new DigestClient(s.username ?? "", s.password ?? "").fetch(s.snapshot_url, 6000); return ch; } } catch { /* none */ }
      return 0;
    }));
    for (const ch of res.filter(Boolean)) found.push({ channel: ch, name: `${h.name || "NVR"} ch ${ch}` });
  }
  if (!found.length) return { ok: false, error: "No channels found. Check the address, ports, user name and password." };
  return { ok: true, channels: found.sort((a, b) => a.channel - b.channel) };
});
route("POST /api/manage/cameras/test", async ({ body: b }) => {
  const saved = b.id ? cams().find((c) => c.id === b.id) : undefined;
  const c = { id: "test", src: {
    rtsp_url: str(b.rtsp_url, 500) || null, snapshot_url: str(b.snapshot_url, 500) || null, username: str(b.username, 60) || null,
    password: b.password === "" && saved ? saved.src.password : String(b.password ?? ""),
    webcam: b.kind === "webcam" ? (/^\d+$/.test(String(b.index ?? 0)) ? Number(b.index ?? 0) : String(b.index)) : null } } as Cam;
  try { return { ok: true, picture: dataUrl(await grabPicture(c)) }; }
  catch (e) { return { ok: false, error: (e as Error).message }; }
});

route("PUT /api/settings", async ({ body: b }) => {
  const s = getSettings();
  if (b.max_ai !== undefined) setSetting("max_ai", int(b.max_ai, 0, 64, "AI cameras at once"));
  if (b.ai_level !== undefined) setSetting("ai_level", (["light", "standard", "full"].includes(b.ai_level) ? b.ai_level : fail("bad level")) as Settings["ai_level"]);
  if (b.retention_days !== undefined) setSetting("retention_days", int(b.retention_days, 1, 3650, "Days to keep detailed samples"));
  if (b.keep_in_tray !== undefined) setSetting("keep_in_tray", !!b.keep_in_tray);
  if (b.office !== undefined) {
    const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!hhmm.test(b.office.from) || !hhmm.test(b.office.to) || b.office.from >= b.office.to) fail("Office hours: from must be before to (HH:MM).");
    setSetting("office", { from: b.office.from, to: b.office.to, days: Array.isArray(b.office.days) ? b.office.days.map(String) : s.office.days });
  }
  if (b.pin !== undefined) {
    if (s.pin_hash && !pinOk(String(b.current_pin ?? ""))) fail("The current PIN is wrong.", 403);
    if (b.pin === null || b.pin === "") setSetting("pin_hash", null);
    else if (/^\d{4,8}$/.test(String(b.pin))) setSetting("pin_hash", hashPin(String(b.pin)));
    else fail("PIN: 4 to 8 digits.");
  }
  await engines.apply();
  return { ok: true };
});

route("GET /api/health", () => health());

// ------------------------------------------------------------------ backup / restore (database + photos folder)
const win = () => BrowserWindow.getAllWindows()[0];
route("POST /api/backup", async () => {
  const r = await dialog.showOpenDialog(win(), { title: "Choose where to save the backup", properties: ["openDirectory", "createDirectory"] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const dest = path.join(r.filePaths[0], `NetraIQ-backup-${stamp}`);
  fs.mkdirSync(dest, { recursive: true });
  await db.backup(path.join(dest, "netraiq.db"));
  fs.cpSync(PHOTOS, path.join(dest, "photos"), { recursive: true });
  fs.writeFileSync(path.join(dest, "backup.json"), JSON.stringify({ app: "NetraIQ Offline", at: new Date().toISOString(), host: os.hostname() }));
  return { ok: true, path: dest };
});
route("POST /api/restore", async () => {
  const r = await dialog.showOpenDialog(win(), { title: "Choose a NetraIQ backup folder", properties: ["openDirectory"] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  const src = r.filePaths[0];
  if (!fs.existsSync(path.join(src, "backup.json")) || !fs.existsSync(path.join(src, "netraiq.db"))) fail("That folder is not a NetraIQ backup (backup.json and netraiq.db missing).");
  await engines.stopAll();
  closeDb();
  for (const f of ["-wal", "-shm"]) fs.rmSync(DB_FILE + f, { force: true });
  fs.copyFileSync(path.join(src, "netraiq.db"), DB_FILE);
  fs.rmSync(PHOTOS, { recursive: true, force: true });
  if (fs.existsSync(path.join(src, "photos"))) fs.cpSync(path.join(src, "photos"), PHOTOS, { recursive: true });
  fs.mkdirSync(STAFF_DIR, { recursive: true }); fs.mkdirSync(FACES_DIR, { recursive: true });
  openDb();
  writeStaffIndex();
  setTimeout(() => { const { app } = require("electron"); app.relaunch(); app.exit(0); }, 500);  // fresh start with the restored data
  return { ok: true, restarting: true };
});
