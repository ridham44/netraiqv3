// AI reports and questions: files written by the company's edge device (requests/ are picked up by it).
// Notifications and enrolled staff. Routes: app/api/{ai-reports,ai-ask,notifications,staff}.
import "server-only";
import { one } from "../db";
import { randomBytes } from "node:crypto";
import { getFile, getJson, listFiles, putFile, putJson, removeFiles, removePrefix } from "../files";
import { bytes, fail, param, route } from "../http";

// GET /api/ai-reports -> {reports: [...index], status, today, days, pending};  GET /api/ai-reports?id=<id> -> the full report
export const reports = route({}, async ({ co, query }) => {
  const id = query.get("id");
  if (id) {
    if (!/^[\w-]{6,40}$/.test(id)) fail("bad id", 400);
    const [rep, c] = await Promise.all([getJson<Record<string, unknown> | null>(co, `reports/${id}.json`, null),
      one<{ gujarati: string }>("select gujarati from companies where id = $1", [co])]);
    if (!rep) fail("not found", 404);
    return { ...rep, gujarati_mode: c?.gujarati ?? "auto" };   // auto | on_request | off (super-admin panel)
  }
  const [index, status, today, days, pending] = await Promise.all([
    getJson(co, "index.json", null), getJson(co, "status.json", null),
    getJson(co, "today.json", null), getJson(co, "days.json", null),
    listFiles(co, "requests/", 20).then((r) => r.filter((o) => o.name.endsWith(".json")).length),
  ]);
  return { reports: index ?? [], status, today, days: days ?? {}, pending };
});

// POST /api/ai-reports {"window": "30m" | "today" | "lunch" | "conference"} -> asks the edge device to make a report now
//                      {"translate": "<id>"}                              -> asks for the Gujarati version of one report
export const requestReport = route({}, async ({ co, body: b }) => {
  if (typeof b.translate === "string") {
    if (!/^[\w-]{6,40}$/.test(b.translate)) fail("bad id", 400);
    const c = await one<{ gujarati: string }>("select gujarati from companies where id = $1", [co]);
    if (c?.gujarati === "off") fail("Gujarati versions are turned off for this company.", 409);
    await putJson(co, `requests/tr-${b.translate}.json`, { type: "translate", id: b.translate });
    return { ok: true };
  }
  const window = ["today", "lunch", "conference"].includes(String(b.window)) ? String(b.window) : "30m";
  await putJson(co, `requests/${Date.now()}.json`, { window, at: new Date().toISOString() });
  return { ok: true, window };
});

// GET /api/ai-ask -> recent questions and answers (newest first)
export const questions = route({}, async ({ co }) => {
  const qa = await getJson<unknown>(co, "qa.json", null);
  return { qa: Array.isArray(qa) ? qa : [] };
});

// POST /api/ai-ask {"question": "..."} -> the edge device answers from the camera data within ~30 s
export const ask = route({}, async ({ co, body: b }) => {
  const question = String(b.question ?? "").trim().slice(0, 500);
  if (question.length < 3) fail("Please type a question.", 400);
  const id = `q${Date.now()}`;
  await putJson(co, `requests/${id}.json`, { type: "ask", id, question, lang: b.lang === "gu" ? "gu" : "en", at: new Date().toISOString() });
  return { ok: true, id };
});

// ------------------------------------------------------------------ notifications (written by the edge app)
const INDEX = "alerts/index.json";
const ALERT_ID = /^\d{8}-\d{6}-[a-z_]+-[0-9a-f]{4}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function image(co: string, path: string) {
  const f = await getFile(co, path);
  if (!f) fail("not found", 404);
  return bytes(f.content, "image/jpeg", "private, max-age=86400");
}

async function removeAlertFiles(co: string, ids: string[]) {
  await removeFiles(co, ids.flatMap((id) => {
    const day = `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}`;
    return [`alerts/${day}/${id}.json`, `alerts/${day}/${id}.jpg`];
  }));
}

// GET /api/notifications -> {notifications: [...newest first]}  (?kind=fall|unknown_person|smoking|fire, ?day=YYYY-MM-DD)
export const notifications = route({}, async ({ co, query }) => {
  const kind = query.get("kind"), day = query.get("day");
  let all = await getJson<{ id: string; kind: string; at: string }[]>(co, INDEX, []);
  if (kind) all = all.filter((a) => a.kind === kind);
  if (day && DAY.test(day)) all = all.filter((a) => a.id.startsWith(day.replace(/-/g, "")));
  return { notifications: all };
});

// GET /api/notifications/image?path=alerts/<day>/<id>.jpg -> the notification's picture
export const notificationImage = route({}, async ({ co, query }) => {
  const p = query.get("path") ?? "";
  if (!/^alerts\/\d{4}-\d{2}-\d{2}\/\d{8}-\d{6}-[a-z_]+-[0-9a-f]{4}\.jpg$/.test(p)) fail("bad path", 400);
  return image(co, p);
});

// DELETE /api/notifications/<id> -> clears one notification: its record and its snapshot
export const clearNotification = route({}, async (c) => {
  const id = param(c, "id");
  if (!ALERT_ID.test(id)) fail("bad id", 400);
  const all = await getJson<{ id: string }[]>(c.co, INDEX, []);
  await removeAlertFiles(c.co, [id]);
  await putJson(c.co, INDEX, all.filter((a) => a.id !== id));
  return { ok: true };
});

// DELETE /api/notifications (?kind=..., ?day=YYYY-MM-DD) -> clears all notifications (or those of one kind / day),
// records and snapshots
export const clearNotifications = route({}, async ({ co, query }) => {
  const kind = query.get("kind"), day = query.get("day");
  const d = day && DAY.test(day) ? day.replace(/-/g, "") : "";
  const all = await getJson<{ id: string; kind: string }[]>(co, INDEX, []);
  const hit = (a: { id: string; kind: string }) => (!kind || a.kind === kind) && (!d || a.id.startsWith(d));
  const gone = all.filter(hit);
  await removeAlertFiles(co, gone.map((a) => a.id).filter((id) => ALERT_ID.test(id)));
  if (!kind && !d) {                                     // also anything older than the list (it keeps the newest 500)
    const keep = await getFile(co, INDEX);
    await removePrefix(co, "alerts/");
    if (keep) await putFile(co, INDEX, keep.content, keep.content_type);
  }
  await putJson(co, INDEX, all.filter((a) => !hit(a)));
  return { ok: true, cleared: gone.length };
});

// ------------------------------------------------------------------ staff (face enrollment)
type Staff = { id: string; name: string; role?: string; photos: string[]; added: string; consent: boolean; camera_faces?: string[] };
const STAFF = "staff/index.json";
const FACES = "faces/index.json";                    // best face photo of each person the cameras saw (edge app)
const FACES_HIDDEN = "faces/hidden.json";
const MAX_PHOTOS = 40;                                // photos per staff member: more camera photos = steadier recognition
type FacePhoto = { id: string; camera: string; at: string; ts: number; image: string; photos?: string[]; vec?: number[]; model?: string;
  name?: string | null; score?: number | null };
const PHOTO = /^faces\/\d{4}-\d{2}-\d{2}\/[\w.-]{1,90}\.jpg$/;      // a camera face photo (path in the company's files)
const SAME_PERSON = 0.5;                              // face templates this close = one person (AuraFace, set on office footage)

// GET /api/staff -> {staff: [{id, name, role, photos, added}]}
export const staff = route({}, async ({ co }) => ({ staff: await getJson<Staff[]>(co, STAFF, []) }));

// GET /api/staff/photo?f=<file> -> one enrolled face photo
export const staffPhoto = route({}, async ({ co, query }) => {
  const f = query.get("f") ?? "";
  if (!/^[0-9a-f]{12}-\d{1,2}\.jpg$/.test(f)) fail("bad file", 400);
  return image(co, `staff/photos/${f}`);
});

/** A "data:image/jpeg;base64,..." photo from the browser, checked. */
function jpeg(p: unknown): Buffer {
  const m = typeof p === "string" ? /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(p) : null;
  if (!m) fail("Photos must be JPEG", 400);
  const buf = Buffer.from(m[1], "base64");
  if (buf.length > 1_500_000 || buf[0] !== 0xff || buf[1] !== 0xd8) fail("A photo is too big or not a JPEG", 400);
  return buf;
}

/** Name, role and consent of a new person, checked. */
function newPerson(b: Record<string, unknown>) {
  const name = String(b.name ?? "").trim().slice(0, 80);
  const role = String(b.role ?? "").trim().slice(0, 80);
  if (!name) fail("Name is required", 400);
  if (b.consent !== true) fail("The person's consent is required before enrolling their face", 400);
  return { name, role };
}

/** The next free photo number of a person (<id>-<n>.jpg), after the photos they already have. */
const nextPhoto = (have: string[]) => Math.max(-1, ...have.map((p) => Number(/-(\d+)\.jpg$/.exec(p)?.[1] ?? -1))) + 1;

/** Saves uploaded photos as <id>-<n>.jpg after the person's existing ones; returns the file names. */
async function savePhotos(co: string, id: string, have: string[], photos: Buffer[]) {
  const files: string[] = [];
  let n = nextPhoto(have);
  for (const buf of photos) {
    const f = `${id}-${n++}.jpg`;
    await putFile(co, `staff/photos/${f}`, buf, "image/jpeg");
    files.push(f);
  }
  return files;
}

// POST /api/staff {name, role?, consent: true, photos?: ["data:image/jpeg;base64,...", ...], faces?: [camera photo paths]}
// -> enrolls a person
export const addStaff = route({}, async ({ co, body: b }) => {
  const { name, role } = newPerson(b);
  const photos: unknown[] = Array.isArray(b.photos) ? b.photos : [];
  const camera: string[] = Array.isArray(b.faces) ? b.faces.filter((f: unknown): f is string => typeof f === "string" && PHOTO.test(f)) : [];
  if (photos.length + camera.length < 1 || photos.length > 5 || camera.length > MAX_PHOTOS) fail("Add 1 to 5 face photos", 400);
  const bufs = photos.map(jpeg);
  const known = await knownPhotos(co);
  const id = randomBytes(6).toString("hex");
  const files: string[] = [];
  for (const ph of camera) files.push(await copyFace(co, known, ph, `${id}-${files.length}.jpg`));
  files.push(...await savePhotos(co, id, files, bufs));
  const list = await getJson<Staff[]>(co, STAFF, []);
  const entry: Staff = { id, name, role: role || undefined, photos: files, added: new Date().toISOString(), consent: true,
    camera_faces: camera.length ? camera : undefined };
  await putJson(co, STAFF, [...list, entry]);
  return { ok: true, staff: entry };
});

// POST /api/notifications/<id> -> "this unknown person is ...": adds the face (cropped from the alert's snapshot in the
// browser) to a staff member, so the camera AI knows them from now on, and marks the notification as identified.
//   {photo: "data:image/jpeg;base64,...", staff_id: "<id>"}                       an enrolled person
//   {photo: "data:image/jpeg;base64,...", name, role?, consent: true}             a new person
export const identifyNotification = route({}, async (c) => {
  const { co, body: b, s } = c;
  const id = param(c, "id");
  if (!ALERT_ID.test(id)) fail("bad id", 400);
  const index = await getJson<{ id: string; kind: string }[]>(co, INDEX, []);
  const alert = index.find((a) => a.id === id);
  if (!alert) fail("not found", 404);
  if (alert.kind !== "unknown_person") fail("Only unknown-person notifications can be identified", 400);
  const photo = jpeg(b.photo);

  const list = await getJson<Staff[]>(co, STAFF, []);
  let person: Staff;
  if (typeof b.staff_id === "string" && b.staff_id) {
    const found = list.find((x) => x.id === b.staff_id);
    if (!found) fail("That staff member no longer exists", 404);
    if (found.photos.length >= MAX_PHOTOS) fail(`${found.name} already has ${MAX_PHOTOS} face photos: remove some on the Staff page first`, 409);
    const files = await savePhotos(co, found.id, found.photos, [photo]);
    person = { ...found, photos: [...found.photos, ...files] };
    await putJson(co, STAFF, list.map((x) => x.id === found.id ? person : x));
  } else {
    const { name, role } = newPerson(b);
    const sid = randomBytes(6).toString("hex");
    const files = await savePhotos(co, sid, [], [photo]);
    person = { id: sid, name, role: role || undefined, photos: files, added: new Date().toISOString(), consent: true };
    await putJson(co, STAFF, [...list, person]);
  }

  const identified = { staff_id: person.id, name: person.name, by: s.user, at: new Date().toISOString() };
  const day = `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}`;
  const rec = await getJson<Record<string, unknown> | null>(co, `alerts/${day}/${id}.json`, null);
  if (rec) await putJson(co, `alerts/${day}/${id}.json`, { ...rec, identified });
  // re-read just before writing: the edge device may have added new notifications meanwhile
  const now = await getJson<{ id: string }[]>(co, INDEX, []);
  await putJson(co, INDEX, now.map((a) => a.id === id ? { ...a, identified } : a));
  return { ok: true, identified, staff: person };
});

/** Every camera face photo path the edge devices reported (faces/index.json). */
async function knownPhotos(co: string): Promise<Set<string>> {
  const faces = await getJson<FacePhoto[]>(co, FACES, []);
  return new Set(faces.flatMap((f) => f.photos?.length ? f.photos : [f.image]));
}

/** A camera face photo (faces/<day>/<file>.jpg) copied into staff/photos/<file>; returns the file name. */
async function copyFace(co: string, known: Set<string>, photo: string, file: string): Promise<string> {
  if (!PHOTO.test(photo) || !known.has(photo)) fail("That camera photo is no longer available", 404);
  const img = await getFile(co, photo);
  if (!img) fail("That camera photo is no longer available", 404);
  await putFile(co, `staff/photos/${file}`, img.content, "image/jpeg");
  return file;
}

type FaceGroup = { key: string; records: string[]; photos: { path: string; camera: string; at: string }[]; cameras: string[];
  first: string; last: string; guess: { name: string; score: number | null } | null };

/** The camera face photos of the last 3 days, grouped by person: records (one person seen once by one camera, with up to
 *  6 photos and the person's face template) whose templates match are one group, even across cameras and visits. */
function groupFaces(faces: FacePhoto[], used: Set<string>, hidden: Set<string>): FaceGroup[] {
  const since = Date.now() / 1000 - 3 * 86400;
  const unit = (v: number[]) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
  const dot = (a: number[], b: number[]) => a.reduce((t, x, i) => t + x * (b[i] ?? 0), 0);
  const groups: (FaceGroup & { sum?: number[]; model?: string; names: Map<string, number> })[] = [];
  for (const f of faces.filter((x) => x.ts >= since && !hidden.has(x.id)).sort((a, b) => b.ts - a.ts)) {
    const photos = (f.photos?.length ? f.photos : [f.image]).filter((p) => !used.has(p) && !hidden.has(p));
    if (!photos.length) continue;
    const v = f.vec?.length ? unit(f.vec) : null;
    let g = v ? groups.find((x) => x.sum && x.model === f.model && dot(unit(x.sum), v) >= SAME_PERSON) : undefined;
    if (!g) {
      g = { key: f.id, records: [], photos: [], cameras: [], first: f.at, last: f.at, guess: null, sum: v ? [...v] : undefined,
        model: f.model, names: new Map() };
      groups.push(g);
    } else if (v && g.sum) g.sum = g.sum.map((x, i) => x + v[i]);
    g.records.push(f.id);
    for (const p of photos) g.photos.push({ path: p, camera: f.camera, at: f.at });
    if (!g.cameras.includes(f.camera)) g.cameras.push(f.camera);
    if (f.at < g.first) g.first = f.at;
    if (f.at > g.last) g.last = f.at;
    if (f.name) g.names.set(f.name, Math.max(g.names.get(f.name) ?? 0, f.score ?? 0));
  }
  return groups.slice(0, 60).map(({ sum: _s, model: _m, names, ...g }) => {
    const best = [...names.entries()].sort((a, b) => b[1] - a[1])[0];
    return { ...g, photos: g.photos.slice(0, 12), guess: best ? { name: best[0], score: best[1] || null } : null };
  });
}

// GET /api/staff/faces -> {groups: [...]}: the people the cameras saw in the last 3 days (newest first), each with their
// face photos and the AI's guess; photos already given to someone, and hidden ones, are left out
export const staffFaces = route({}, async ({ co }) => {
  const [faces, list, hidden] = await Promise.all([getJson<FacePhoto[]>(co, FACES, []), getJson<Staff[]>(co, STAFF, []),
    getJson<string[]>(co, FACES_HIDDEN, [])]);
  return { groups: groupFaces(faces, new Set(list.flatMap((s) => s.camera_faces ?? [])), new Set(hidden)) };
});

// GET /api/staff/faces/photo?p=faces/<day>/<file>.jpg -> one camera face photo
export const staffFacePhoto = route({}, async ({ co, query }) => {
  const p = query.get("p") ?? "";
  if (!PHOTO.test(p)) fail("bad photo", 400);
  return image(co, p);
});

// POST /api/staff/faces {photos: [paths], staff: <id>} -> adds the selected camera photos to a staff member (camera photos
// make the face check far more reliable than a portrait); {records: [ids], photos?: [paths], hide: true} -> hides them;
// {records?: [ids], photos?: [paths], delete: true} -> deletes them for good (whole sightings and/or single photos)
export const useStaffFace = route({ roles: ["owner", "admin"] }, async ({ co, body: b }) => {
  const photos: string[] = Array.isArray(b.photos) ? b.photos.filter((p: unknown): p is string => typeof p === "string" && PHOTO.test(p)) : [];
  const recs: string[] = Array.isArray(b.records) ? b.records.filter((r: unknown): r is string => typeof r === "string" && r.length < 90) : [];
  if (b.delete === true) {
    if (!recs.length && !photos.length) fail("Nothing to delete", 400);
    return { ok: true, deleted: await deleteFaces(co, recs, photos) };
  }
  if (b.hide === true) {
    if (!recs.length && !photos.length) fail("Nothing to hide", 400);
    const hidden = await getJson<string[]>(co, FACES_HIDDEN, []);
    await putJson(co, FACES_HIDDEN, [...recs, ...photos, ...hidden.filter((x) => !recs.includes(x) && !photos.includes(x))].slice(0, 3000));
    return { ok: true };
  }
  if (!photos.length) fail("Select at least one photo", 400);
  const list = await getJson<Staff[]>(co, STAFF, []);
  const s = list.find((x) => x.id === String(b.staff ?? ""));
  if (!s) fail("Pick a staff member", 400);
  const room = MAX_PHOTOS - s.photos.length;
  if (room <= 0) fail(`${s.name} has ${MAX_PHOTOS} photos already: remove some first`, 409);
  const known = await knownPhotos(co);
  let n = Math.max(-1, ...s.photos.map((p) => Number(/-(\d+)\.jpg$/.exec(p)?.[1] ?? -1))) + 1;
  const added: string[] = [], files: string[] = [];
  for (const ph of photos.slice(0, room)) { files.push(await copyFace(co, known, ph, `${s.id}-${n++}.jpg`)); added.push(ph); }
  const entry = { ...s, photos: [...s.photos, ...files], camera_faces: [...(s.camera_faces ?? []), ...added] };
  await putJson(co, STAFF, list.map((x) => (x.id === s.id ? entry : x)));
  return { ok: true, staff: entry, added: added.length, skipped: photos.length - added.length };
});

/** Deletes camera face photos for good: whole records (every photo of that sighting) and single photos. The files are
 *  removed and faces/index.json is rewritten without them; they are also added to the hidden list, so an index the edge
 *  device writes at the same moment cannot bring them back. Photos already given to staff are copies (staff/photos/) and
 *  stay. Returns how many photo files were deleted. */
async function deleteFaces(co: string, records: string[], photos: string[]): Promise<number> {
  const drop = new Set(photos), recs = new Set(records);
  const index = await getJson<FacePhoto[]>(co, FACES, []);
  const keep: FacePhoto[] = [];
  for (const f of index) {
    const all = f.photos?.length ? f.photos : [f.image];
    if (recs.has(f.id)) { for (const p of all) drop.add(p); continue; }
    const left = all.filter((p) => !drop.has(p));
    if (!left.length) continue;
    keep.push(left.length === all.length ? f : { ...f, photos: left, image: left.includes(f.image) ? f.image : left[0] });
  }
  const files = [...drop].filter((p) => PHOTO.test(p));
  await removeFiles(co, files);
  await putJson(co, FACES, keep);
  const gone = new Set([...records, ...files]);
  const hidden = await getJson<string[]>(co, FACES_HIDDEN, []);
  await putJson(co, FACES_HIDDEN, [...gone, ...hidden.filter((x) => !gone.has(x))].slice(0, 3000));
  return files.length;
}

// DELETE /api/staff/<id> -> removes the person and their photos
export const removeStaff = route({}, async (c) => {
  const id = param(c, "id");
  if (!/^[0-9a-f]{12}$/.test(id)) fail("bad id", 400);
  const list = await getJson<Staff[]>(c.co, STAFF, []);
  const s = list.find((x) => x.id === id);
  if (!s) fail("not found", 404);
  await removeFiles(c.co, s.photos.map((f) => `staff/photos/${f}`));
  await putJson(c.co, STAFF, list.filter((x) => x.id !== id));
  return { ok: true };
});
