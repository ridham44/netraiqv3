// Notifications and staff, between this device's camera AI and the server (the company's files):
//   up:   every 5 s, new notifications from each running camera AI (GET :<port>/api/alerts?since=...) and their
//         pictures go to alerts/<YYYY-MM-DD>/<id>.json|.jpg; alerts/index.json keeps the newest 500 for the website.
//   up:   the best face photo of each person the camera AI saw (GET :<port>/api/faces?since=...) goes to
//         faces/<YYYY-MM-DD>/<id>.jpg; faces/index.json keeps the newest 300 for the website's "who is this?"
//         (an admin can add such a photo to a staff member: camera photos match the camera far better than portraits)
//   down: every 60 s, the staff the admin enrolled on the website (staff/index.json + staff/photos/*.jpg) is
//         mirrored to data/staff/, where the camera AI's face check (engine/alerts.py) reads it.
import * as fs from "node:fs";
import * as path from "node:path";
import { errText, fileLog, sleep } from "../common/log";
import { DATA, LOGS } from "../common/paths";
import { getBytes, getJson, putBytes, putJson } from "../common/server";
import type { Gateway } from "../gateway/gateway.service";

const log = fileLog("alerts", path.join(LOGS, "edge.log"));
const STATE = path.join(DATA, "alerts_sent.json");
const STAFF_DIR = path.join(DATA, "staff");
const INDEX = "alerts/index.json";
const KEEP = 500;
const FACES = "faces/index.json";
const KEEP_FACES = 300;
export type FacePhoto = { id: string; camera: string; ts: number; image: string; photos?: string[]; vec?: number[];
  name?: string | null; score?: number | null; key?: string; [k: string]: unknown };

export type Alert = { id: string; kind: string; camera: string; title: string; detail: string; at: string; ts: number; image?: string;
  key?: string; [k: string]: unknown };
type StaffEntry = { id: string; name: string; role?: string; photos: string[] };

export class AlertsService {
  private stopping = false;
  private since: Record<string, number> = {};        // camera key -> newest notification time already sent
  private staffSig = "";

  constructor(private readonly gw: Gateway) {}

  start() {
    try { this.since = JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { /* first run */ }
    void this.upLoop();
    void this.staffLoop();
  }

  private async upLoop() {
    while (!this.stopping) {
      try { await this.collect(); } catch (e) { log.warn(`notifications: ${errText(e)}`); }
      try { await this.collectFaces(); } catch (e) { log.warn(`face photos: ${errText(e)}`); }
      await sleep(5000);
    }
  }

  private async collect() {
    const fresh: Alert[] = [];
    for (const c of this.gw.cams) {
      if (!this.gw.aiRunning(c)) continue;
      let r: Response;
      try {
        r = await fetch(`http://127.0.0.1:${c.port}/api/alerts?since=${this.since[c.key] ?? 0}`, { signal: AbortSignal.timeout(5000) });
      } catch { continue; }                              // camera AI starting or busy: next round
      if (!r.ok) continue;
      const list = ((await r.json()) as { alerts?: Alert[] }).alerts ?? [];
      for (const a of list.sort((x, y) => x.ts - y.ts)) {
        const day = a.id.slice(0, 4) + "-" + a.id.slice(4, 6) + "-" + a.id.slice(6, 8);
        const rec: Alert = { ...a, key: c.id, camera: a.camera || c.name };
        if (a.image) {
          try {
            const img = await fetch(`http://127.0.0.1:${c.port}/alerts/${a.image}`, { signal: AbortSignal.timeout(10_000) });
            if (img.ok) {
              await putBytes(`alerts/${day}/${a.image}`, Buffer.from(await img.arrayBuffer()));
              rec.image = `alerts/${day}/${a.image}`;
            } else delete rec.image;
          } catch { delete rec.image; }
        }
        await putJson(`alerts/${day}/${a.id}.json`, rec);
        fresh.push(rec);
        this.since[c.key] = Math.max(this.since[c.key] ?? 0, a.ts);
        log.info(`notification sent: ${a.kind} at ${rec.camera}: ${a.title}`);
      }
    }
    if (!fresh.length) return;
    const index = (await getJson<Alert[]>(INDEX, [])) ?? [];
    const ids = new Set(index.map((a) => a.id));
    const merged = [...fresh.filter((a) => !ids.has(a.id)), ...index].sort((x, y) => y.ts - x.ts).slice(0, KEEP);
    await putJson(INDEX, merged);
    fs.writeFileSync(STATE, JSON.stringify(this.since));
  }

  /** New / better face photos from each running camera AI -> faces/<day>/ and faces/index.json. */
  private async collectFaces() {
    const fresh: FacePhoto[] = [];
    for (const c of this.gw.cams) {
      if (!this.gw.aiRunning(c)) continue;
      const k = `faces:${c.key}`;
      let r: Response;
      try {
        r = await fetch(`http://127.0.0.1:${c.port}/api/faces?since=${this.since[k] ?? 0}`, { signal: AbortSignal.timeout(5000) });
      } catch { continue; }
      if (!r.ok) continue;                               // an older camera AI without face photos
      const list = ((await r.json()) as { faces?: FacePhoto[] }).faces ?? [];
      const latest = new Map<string, FacePhoto>();       // one person can improve their photo several times: keep the last
      for (const f of list.sort((x, y) => x.ts - y.ts)) latest.set(f.id, f);
      for (const f of latest.values()) {
        const day = f.id.slice(0, 4) + "-" + f.id.slice(4, 6) + "-" + f.id.slice(6, 8);
        const uploaded: string[] = [];
        for (const name of f.photos?.length ? f.photos : [f.image]) {   // up to 6 different photos of the person
          try {
            const img = await fetch(`http://127.0.0.1:${c.port}/faces/${name}`, { signal: AbortSignal.timeout(10_000) });
            if (!img.ok) continue;
            await putBytes(`faces/${day}/${name}`, Buffer.from(await img.arrayBuffer()));
            uploaded.push(`faces/${day}/${name}`);
          } catch { continue; }
        }
        if (uploaded.length) fresh.push({ ...f, key: c.id, camera: f.camera || c.name, image: uploaded[0], photos: uploaded });
      }
      if (list.length) this.since[k] = Math.max(this.since[k] ?? 0, ...list.map((f) => f.ts));
    }
    if (!fresh.length) return;
    const index = (await getJson<FacePhoto[]>(FACES, [])) ?? [];
    const ids = new Set(fresh.map((f) => f.id));
    await putJson(FACES, [...fresh, ...index.filter((f) => !ids.has(f.id))].sort((x, y) => y.ts - x.ts).slice(0, KEEP_FACES));
    fs.writeFileSync(STATE, JSON.stringify(this.since));
  }

  private async staffLoop() {
    while (!this.stopping) {
      try { await this.syncStaff(); } catch (e) { log.warn(`staff sync: ${errText(e)}`); }
      await sleep(60_000);
    }
  }

  /** Mirror the enrolled staff (names + face photos) to data/staff/; delete what was removed on the website. */
  private async syncStaff() {
    const list = (await getJson<StaffEntry[]>("staff/index.json", [])) ?? [];
    const sig = JSON.stringify(list);
    if (sig === this.staffSig && fs.existsSync(path.join(STAFF_DIR, "index.json"))) return;
    fs.mkdirSync(STAFF_DIR, { recursive: true });
    const want = new Set<string>();
    for (const s of list) {
      for (const ph of s.photos) {
        const local = path.basename(ph);
        want.add(local);
        if (fs.existsSync(path.join(STAFF_DIR, local))) continue;
        const b = await getBytes(`staff/photos/${local}`);
        if (b) fs.writeFileSync(path.join(STAFF_DIR, local), b);
      }
    }
    for (const f of fs.readdirSync(STAFF_DIR)) if (f.endsWith(".jpg") && !want.has(f)) fs.rmSync(path.join(STAFF_DIR, f));
    const local = list.map((s) => ({ id: s.id, name: s.name, photos: s.photos.map((p) => path.basename(p)) }));
    fs.writeFileSync(path.join(STAFF_DIR, "index.json.tmp"), JSON.stringify(local));
    fs.renameSync(path.join(STAFF_DIR, "index.json.tmp"), path.join(STAFF_DIR, "index.json"));
    this.staffSig = sig;
    log.info(`staff synced: ${list.length} people, ${want.size} photos`);
  }

  stop() {
    this.stopping = true;
  }
}
