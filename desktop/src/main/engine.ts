// The camera AI: one engine process (engine/cabin_monitor.py) per AI camera, up to `max_ai` (0 = no limit), restarted when it crashes
// (backoff copied from edge/src/gateway/gateway.service.ts), stopped when AI is turned off. Plus, every 20 s, a sample of
// each AI camera into SQLite, the face photos the engines took, and still pictures of the other cameras.
import { ChildProcess, execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { type Cam, cams, slotHash, writeSlot } from "./cameras";
import { aiCap, db, getSettings } from "./db";
import { DigestClient } from "./digest";
import { errText, fileLog, sleep } from "./log";
import { CROSS_DIR, ENGINE, FACES_DIR, LOGS, SLOTS, STAFF_DIR, pythonPath } from "./paths";

const log = fileLog("engine", path.join(LOGS, "app.log"));
export const ENGINE_TOKEN = randomBytes(18).toString("hex");
type Proc = { p: ChildProcess; port: number; hash: string; started: number };

const freePort = () => new Promise<number>((res, rej) => {
  const s = net.createServer();
  s.listen(0, "127.0.0.1", () => { const a = s.address() as net.AddressInfo; s.close(() => res(a.port)); });
  s.on("error", rej);
});

export async function killTree(p?: ChildProcess) {
  if (!p || p.exitCode !== null || p.signalCode !== null || !p.pid) return;
  const exited = new Promise<void>((r) => p.once("exit", () => r()));
  await new Promise<void>((r) => execFile("taskkill", ["/PID", String(p.pid), "/T", "/F"], { windowsHide: true }, () => r()));
  await Promise.race([exited, sleep(5000)]);
}

/** GET from a running engine (JSON or bytes). */
export function engineGet(port: number, p: string, timeout = 5000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: p, headers: { "X-Engine-Token": ENGINE_TOKEN }, timeout }, (res) => {
      const ch: Buffer[] = [];
      res.on("data", (c) => ch.push(c));
      res.on("end", () => (res.statusCode === 200 ? resolve(Buffer.concat(ch)) : reject(new Error(`HTTP ${res.statusCode}`))));
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
  });
}

// ------------------------------------------------------------------ what a person is doing (from edge/src/reports/samples.ts)
const CATS: [string, string[]][] = [
  ["working", ["laptop", "typing", "keyboard", "computer", "monitor", "screen", "writ", "read"]],
  ["phone", ["phone"]], ["eating", ["eat", "drink"]], ["talking", ["talk", "discuss", "meeting"]],
];
export function category(p: { doing?: string; near?: string[]; talking?: boolean }): string {
  const text = [p.doing ?? "", ...(p.near ?? [])].join(" ").toLowerCase();
  for (const [name, words] of CATS) if (words.some((w) => text.includes(w))) return name;
  return p.talking ? "talking" : "other";
}

class EngineManager {
  procs = new Map<string, Proc>();
  crashes = new Map<string, { n: number; next: number }>();
  snaps = new Map<string, { jpg: Buffer | null; t: number; err: string | null }>();
  cabin = new Map<string, { t: number; d: any }>();
  private clients = new Map<string, DigestClient>();
  private stopping = false;
  private applying: Promise<void> = Promise.resolve();
  private faceSeen = new Map<string, number>();

  start() {
    void this.loop(5_000, () => this.watchdog());
    void this.loop(20_000, () => this.sample());
    void this.loop(15_000, () => this.importFaces());
    void this.loop(15_000, () => this.importCounts());
    void this.loop(5_000, () => this.snapshots());
    this.apply();
  }
  private async loop(ms: number, fn: () => Promise<void> | void) {
    await sleep(2000);
    while (!this.stopping) { try { await fn(); } catch (e) { log.warn(errText(e)); } await sleep(ms); }
  }

  running(id: string) { const x = this.procs.get(id); return !!x && x.p.exitCode === null && x.p.signalCode === null; }
  portOf(id: string) { return this.running(id) ? this.procs.get(id)!.port : null; }

  /** Start / stop / restart engines to match the cameras' AI switches. One change at a time. */
  apply() {
    const run = async () => {
      if (this.stopping) return;
      const max = aiCap();
      const want = cams().filter((c) => c.enabled && c.ai_on && c.canAi).slice(0, max);
      const hashes = new Map(want.map((c) => [c.id, slotHash(c)]));
      for (const [id, x] of [...this.procs]) if (hashes.get(id) !== x.hash) await this.stop(id);
      for (const c of want) {
        if (this.procs.has(c.id)) continue;
        if (os.freemem() / 2 ** 20 < 500) { log.warn(`not starting AI on ${c.name}: low memory`); continue; }
        await this.startOne(c, hashes.get(c.id)!);
        await sleep(3000);
      }
    };
    this.applying = this.applying.then(run, run).catch((e) => log.warn(`AI: ${errText(e)}`));
    return this.applying;
  }

  private async startOne(c: Cam, hash: string) {
    const dir = writeSlot(c), port = await freePort();
    const out = fs.openSync(path.join(dir, "run.log"), "a");
    const script = fs.existsSync(path.join(ENGINE, "cabin_monitor.py")) ? path.join(ENGINE, "cabin_monitor.py") : path.join(ENGINE, "cabin_monitor.pyc");
    const p = spawn(pythonPath(), [script], {
      cwd: dir, stdio: ["ignore", out, out], windowsHide: true,
      env: { ...process.env, PYTHONUNBUFFERED: "1", PYTHONNOUSERSITE: "1", CABIN_HOME: dir, STAFF_DIR, ENGINE_HOST: "127.0.0.1",
        ENGINE_PORT: String(port), ENGINE_TOKEN, ID_SHARED_DIR: path.join(SLOTS, "_identity"),
        YOLO_OFFLINE: "true", YOLO_AUTOINSTALL: "false", YOLO_CONFIG_DIR: path.join(SLOTS, "_ultralytics") },
    });
    fs.closeSync(out);
    p.on("error", (e) => log.warn(`${c.name}: ${errText(e)}`));
    this.procs.set(c.id, { p, port, hash, started: Date.now() });
    log.info(`AI started on ${c.name} (port ${port}, pid ${p.pid})`);
  }

  async stop(id: string) {
    const x = this.procs.get(id);
    this.procs.delete(id);
    this.cabin.delete(id);
    await killTree(x?.p);
    if (x) log.info(`AI stopped on ${id}`);
  }

  private async watchdog() {
    for (const [id, x] of [...this.procs]) {
      const cr = this.crashes.get(id) ?? { n: 0, next: 0 };
      if (this.running(id)) { if (cr.n && Date.now() - cr.next > 600_000) this.crashes.delete(id); continue; }
      if (cr.next > Date.now()) continue;
      const wait = Math.min(300_000, 10_000 * 2 ** cr.n);
      log.warn(`AI on ${id} stopped (exit ${x.p.exitCode}); restarting, next wait ${wait / 1000}s (see slots/${id}/run.log)`);
      this.crashes.set(id, { n: cr.n + 1, next: Date.now() + wait });
      this.procs.delete(id);
    }
    if ([...this.procs.keys()].length < cams().filter((c) => c.enabled && c.ai_on && c.canAi).slice(0, aiCap()).length) await this.apply();
  }

  /** The engine's live state (/api/cabin), at most 1.5 s old. */
  async live(id: string): Promise<any | null> {
    const port = this.portOf(id);
    if (!port) return null;
    const c = this.cabin.get(id);
    if (c && Date.now() - c.t < 1500) return c.d;
    try {
      const d = JSON.parse((await engineGet(port, "/api/cabin", 4000)).toString("utf-8"));
      this.cabin.set(id, { t: Date.now(), d });
      return d;
    } catch { return c?.d ?? null; }
  }

  // ------------------------------------------------------------------ 20 s samples -> SQLite
  private async sample() {
    const ins = db.prepare(`insert into samples (camera_id, t, n, sitting, standing, working, phone, eating, talking, people, objects)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const id of [...this.procs.keys()]) {
      const d = await this.live(id);
      if (!d || d.camera_error) continue;
      const people = (d.people ?? []).filter((p: any) => (p.seen_ago ?? 0) < 10);
      const cat = people.map(category);
      const k = (x: string) => cat.filter((c: string) => c === x).length;
      ins.run(id, Math.round(Date.now() / 1000), people.length,
        people.filter((p: any) => p.posture === "sitting").length, people.filter((p: any) => p.posture === "standing").length,
        k("working"), k("phone"), k("eating"), k("talking"),
        JSON.stringify(people.map((p: any) => ({ no: p.person_no ?? null, name: p.name ?? null, post: p.posture, doing: p.doing, cat: category(p) }))),
        JSON.stringify(d.objects?.current ?? {}));
    }
  }

  // ------------------------------------------------------------------ face photos (for "Identify unknown person")
  private async importFaces() {
    const ins = db.prepare(`insert into face_sightings (id, camera_id, camera, ts, at, photos, vec, model, name, score)
      values (@id, @camera_id, @camera, @ts, @at, @photos, @vec, @model, @name, @score)
      on conflict(id) do update set photos = excluded.photos, vec = excluded.vec, name = excluded.name, score = excluded.score, ts = excluded.ts`);
    for (const id of fs.readdirSync(SLOTS)) {
      const dir = path.join(SLOTS, id, "faces");
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
        const file = path.join(dir, f), m = fs.statSync(file).mtimeMs;
        if ((this.faceSeen.get(file) ?? 0) >= m) continue;
        this.faceSeen.set(file, m);
        try {
          const r = JSON.parse(fs.readFileSync(file, "utf-8"));
          const day = String(r.id).slice(0, 8);
          fs.mkdirSync(path.join(FACES_DIR, day), { recursive: true });
          const photos: string[] = [];
          for (const ph of r.photos ?? [r.image]) {
            const src = path.join(dir, ph);
            if (!fs.existsSync(src)) continue;
            fs.copyFileSync(src, path.join(FACES_DIR, day, ph));
            photos.push(`${day}/${ph}`);
          }
          if (photos.length) ins.run({ id: r.id, camera_id: id, camera: r.camera ?? id, ts: r.ts, at: r.at, photos: JSON.stringify(photos),
            vec: r.vec ? JSON.stringify(r.vec) : null, model: r.model ?? null, name: r.name ?? null, score: r.score ?? null });
        } catch { /* half-written: next round */ }
      }
    }
  }

  /** People counter: crossings the engines wrote to slots/<camera>/counts/YYYYMMDD.jsonl (older files are removed). */
  private countSeen = new Map<string, number>();
  private async importCounts() {
    const ins = db.prepare(`insert or ignore into crossings (id, camera_id, at, day, hour, dir, line, line_name, pid, name, photo, frame)
      values (@id, @camera_id, @at, @day, @hour, @dir, @line, @line_name, @pid, @name, @photo, @frame)`);
    // already imported, or deleted by the user: skip (and do not copy its pictures again)
    const known = db.prepare("select 1 from crossings where id = ? union all select 1 from crossings_deleted where id = ? limit 1");
    const old = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10).replace(/-/g, "");
    for (const id of fs.readdirSync(SLOTS)) {
      const dir = path.join(SLOTS, id, "counts");
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".jsonl"))) {
        const file = path.join(dir, f), m = fs.statSync(file).mtimeMs;
        if ((this.countSeen.get(file) ?? 0) >= m) {
          if (f.slice(0, 8) < old) {                                    // done: remove the engine's copy (the app keeps its own)
            fs.rmSync(file, { force: true });
            for (const j of fs.readdirSync(dir).filter((x) => x.endsWith(".jpg"))) {
              if (fs.statSync(path.join(dir, j)).mtimeMs < Date.now() - 3 * 86_400_000) fs.rmSync(path.join(dir, j), { force: true });
            }
          }
          continue;
        }
        const rows = fs.readFileSync(file, "utf-8").split("\n").filter(Boolean);
        db.transaction(() => {
          for (const line of rows) {
            try {
              const r = JSON.parse(line), day = String(r.at).slice(0, 10), folder = day.replace(/-/g, "");
              if (known.get(`${id}:${r.id}`, `${id}:${r.id}`)) continue;
              let photo: string | null = null, frame: string | null = null;
              if (r.photo && /^[\w-]+$/.test(String(r.id))) {                 // copy the pictures next to the app's other photos
                const src = path.join(dir, `${r.id}.jpg`), full = path.join(dir, `${r.id}_f.jpg`);
                fs.mkdirSync(path.join(CROSS_DIR, folder), { recursive: true });
                if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(CROSS_DIR, folder, `${id}_${r.id}.jpg`)); photo = `${folder}/${id}_${r.id}.jpg`; }
                if (fs.existsSync(full)) { fs.copyFileSync(full, path.join(CROSS_DIR, folder, `${id}_${r.id}_f.jpg`)); frame = `${folder}/${id}_${r.id}_f.jpg`; }
              }
              ins.run({ id: `${id}:${r.id}`, camera_id: id, at: r.at, day, hour: Number(String(r.at).slice(11, 13)),
                dir: r.dir === "out" ? "out" : r.dir === "seen" ? "seen" : "in", line: r.line ?? null, line_name: r.line_name ?? null, pid: r.pid ?? null, name: r.name ?? null,
                photo, frame });
            } catch { /* half-written line: next round */ }
          }
        })();
        this.countSeen.set(file, m);
      }
    }
  }

  // ------------------------------------------------------------------ still pictures for the Cameras page
  private async snapshots() {
    const list = cams().filter((c) => c.enabled && !this.running(c.id));
    for (let i = 0; i < list.length; i += 3) await Promise.all(list.slice(i, i + 3).map((c) => this.snapOne(c)));
  }
  private async snapOne(c: Cam) {
    const s = this.snaps.get(c.id) ?? { jpg: null, t: 0, err: null };
    this.snaps.set(c.id, s);
    if (Date.now() - s.t < (s.jpg ? 5000 : 15000) && s.t) return;
    try {
      s.jpg = await grabPicture(c, this.clients);
      s.err = null;
    } catch (e) { s.err = errText(e, 120); }
    s.t = Date.now();
  }

  async stopAll() {
    this.stopping = true;
    await this.applying.catch(() => undefined);
    for (const id of [...this.procs.keys()]) await this.stop(id);
  }
}
export const engines = new EngineManager();

/** One picture of a camera: its snapshot address (NVR / camera, Digest login), else one frame of its RTSP stream. */
export async function grabPicture(c: Cam, clients?: Map<string, DigestClient>): Promise<Buffer> {
  const s = c.src;
  if (s.snapshot_url) {
    let cl = clients?.get(c.id);
    if (!cl || !cl.same(s.username ?? "", s.password ?? "")) { cl = new DigestClient(s.username ?? "", s.password ?? ""); clients?.set(c.id, cl); }
    return cl.fetch(s.snapshot_url.replace("{password}", encodeURIComponent(s.password ?? "")), 8000);
  }
  if (s.rtsp_url) return grabFrame(s.rtsp_url.replace("{password}", encodeURIComponent(s.password ?? "")));
  if (s.webcam !== null) return grabFrame(String(s.webcam));
  throw new Error("no picture source");
}

/** One JPEG from a stream / webcam with the bundled Python + OpenCV (engine/grab.py): no ffmpeg needed. */
export function grabFrame(url: string, timeoutMs = 15000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(pythonPath(), [path.join(ENGINE, "grab.py"), url], { encoding: "buffer", timeout: timeoutMs, maxBuffer: 20 << 20, windowsHide: true,
      env: { ...process.env, PYTHONNOUSERSITE: "1" } }, (err, out, errOut) => {
      if (out?.length && out[0] === 0xff) resolve(out);
      else reject(new Error(String(errOut || err?.message || "no picture").trim().split("\n").pop()));
    });
  });
}
