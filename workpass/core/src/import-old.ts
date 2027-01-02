import { cpSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { cleanLines } from "./cameras.ts";
import type { Context } from "./context.ts";
import { fail, timeOf } from "./util.ts";

/** Copies the data of the first WorkPass ("NetraIQ Offline") into an empty new one. The old data is only read.
 *  reveal: opens an old saved password (only the Windows app can); without it the passwords are asked for again. */
export function importOld(c: Context, oldDir: string, reveal: (sealed: Uint8Array) => string | null = () => null) {
  const file = path.join(oldDir, "netraiq.db"), db = c.db;
  if (!existsSync(file)) fail("No WorkPass data in that folder.");
  for (const t of ["passes", "staff", "cameras", "recorders", "departments"]) if (db.one(`select 1 from ${t} limit 1`)) fail("Import works only into an empty WorkPass.", 409);
  const old = new DatabaseSync(file, { readOnly: true });
  try {
    old.exec("begin");                              // one moment of the old data, also while the old app is running
    const has = new Set(old.prepare("select name from sqlite_master where type = 'table'").all().map((x) => x.name as string));
    const rows = (t: string, order = "rowid") => (has.has(t) ? (old.prepare(`select * from ${t} order by ${order}`).all() as Record<string, any>[]) : []);
    const settings = Object.fromEntries(rows("settings").map((r) => [r.key, JSON.parse(r.value)]));
    const local = (utc: string) => timeOf(new Date(`${utc.replace(" ", "T")}Z`)), seal = (b: Uint8Array | null) => (b ? c.vault.seal(reveal(b)) : null);
    const photosOld = path.join(oldDir, "photos");
    for (const [from, to] of [["staff", "staff"], ["faces", "faces"], ["crossings", "passes"]])
      if (existsSync(path.join(photosOld, from))) cpSync(path.join(photosOld, from), path.join(c.photos, to), { recursive: true, filter: (f) => !/index\.json(\.tmp)?$/.test(f) });
    const there = (rel: string) => existsSync(path.join(c.photos, rel));

    db.tx(() => {
      for (const [k, v] of Object.entries({ stream: settings.stream, tray: settings.keep_in_tray, office: settings.office, pin: settings.pin_hash }))
        if (v != null) db.run("insert or replace into settings (key, value) values (?, ?)", k, JSON.stringify(v));
      for (const h of rows("hubs")) db.insert("recorders", { id: h.id, name: h.name, brand: ["dahua", "hikvision"].includes(h.brand) ? h.brand : "generic", host: h.host, https: h.https, http_port: h.http_port, rtsp_port: h.rtsp_port,
        username: h.username, secret: seal(h.password_enc), channels: h.channels, video_pattern: h.rtsp_template, picture_pattern: h.snapshot_template, created_at: local(h.created_at) });
      const depts = rows("departments");
      for (const d of depts) db.insert("departments", { id: d.id, name: d.name, created_at: local(d.created_at) });
      const io = settings.inout ?? {};
      for (const k of rows("cameras")) {
        const s = JSON.parse(k.settings || "{}"), src = JSON.parse(k.source || "{}"), dept = depts.some((d) => d.id === s.dept_id) ? s.dept_id : null;
        db.insert("cameras", { id: k.id, name: k.name, kind: k.kind === "nvr" ? "recorder" : k.kind, recorder_id: k.hub_id, channel: k.channel, video_url: src.rtsp_url ?? null, picture_url: src.snapshot_url ?? null,
          username: src.username ?? null, secret: seal(k.secret_enc), device: k.kind === "webcam" ? String(src.index ?? 0) : null, hint: k.hint, enabled: k.enabled, ai: k.ai_on, sort: k.sort, dept_id: dept,
          door: ["in", "out"].includes(s.door) && dept ? s.door : !io.dept && io.in === k.id ? "in" : !io.dept && io.out === k.id ? "out" : null, lines: JSON.stringify(cleanLines(s.counter?.lines)), created_at: local(k.created_at) });
      }
      const names = new Map<string, string | null>();       // a name that two people share does not tell who it was
      for (const s of rows("staff")) { db.insert("staff", { id: s.id, name: s.name, role: s.role, created_at: local(s.created_at) }); names.set(s.name, names.has(s.name) ? null : s.id); }
      const learned = new Set(rows("staff_autolearn").map((x) => x.photo));
      for (const p of rows("staff_photos")) if (there(`staff/${p.file}`)) db.insert("staff_photos", { staff_id: p.staff_id, file: `staff/${p.file}`, source: learned.has(p.camera_face) ? "learned" : p.camera_face ? "camera" : "upload",
        from_face: p.camera_face ? `faces/${p.camera_face}` : null, created_at: local(p.created_at) });
      if (there("staff/confirmed")) for (const f of readdirSync(path.join(c.photos, "staff/confirmed")).sort()) {
        const id = f.split("~")[0];
        if (f.endsWith(".jpg") && db.one("select 1 from staff where id = ?", id)) db.insert("staff_photos", { staff_id: id, file: `staff/confirmed/${f}`, source: "confirmed", created_at: timeOf(c.now()) });
      }
      for (const x of rows("crossings")) {
        const staff = x.name ? names.get(x.name) ?? null : null, photo = (p: string | null) => (p && there(`passes/${p}`) ? `passes/${p}` : null);
        db.insert("passes", { id: x.id, camera_id: x.camera_id, dept_id: x.dept_id ?? null, at: String(x.at).slice(0, 19).replace("T", " "), day: x.day, dir: x.dir, line: x.line_name, track: x.pid, staff_id: staff, name: staff ? null : x.name,
          checked: ["ok", "wrong", "named"].includes(x.checked) ? x.checked : null, photo: photo(x.photo), scene: photo(x.frame) });
      }
      for (const x of rows("crossings_deleted")) db.insert("passes_deleted", { id: x.id, at: x.at });
      for (const f of rows("face_sightings")) {
        const photos = (JSON.parse(f.photos) as string[]).map((p) => `faces/${p}`).filter(there);
        if (photos.length) db.insert("faces", { id: f.id, camera_id: f.camera_id ?? "", at: timeOf(new Date(f.ts * 1000)), photos: JSON.stringify(photos), vec: f.vec ? Buffer.from(Float32Array.from(JSON.parse(f.vec)).buffer) : null,
          model: f.model, name: f.name, score: f.score, hidden: f.hidden });
      }
    });
    const n = (t: string) => db.one(`select count(*) n from ${t}`)!.n as number;
    return { recorders: n("recorders"), cameras: n("cameras"), staff: n("staff"), staff_photos: n("staff_photos"), departments: n("departments"), passes: n("passes"), faces: n("faces"),
      passwords_missing: n("recorders where secret is null") + n("cameras where kind = 'ip' and secret is null and username is not null") };
  } finally {
    old.close();
  }
}
