// The edge device's camera side:
//   * cameras: fetched from the server every 15 s (set up on the website); a change applies within seconds
//   * snapshots: a still of every camera every few seconds (camera / NVR snapshot address, the running AI, or ffmpeg
//     from the RTSP stream), pushed to the server while someone looks at it (else once a minute)
//   * AI: one engine process per camera the website switched AI on for (+ its sync process), at most max_ai,
//     memory permitting; restarted when it crashes or its settings change
//   * live view: while someone watches a camera's AI view on the website, its frames are pushed ~4 per second
//   * live video: while someone looks at a camera that has a video stream (RTSP), ffmpeg reads it and its pictures
//     replace the slow snapshots: a fresh still every second for the camera grid, every frame (EDGE_LIVE_FPS) while
//     the camera is open in the live viewer. Stopped once nobody looks. At most EDGE_LIVE_MAX cameras at once.
//   * heartbeat every 20 s
import { ChildProcess, execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import sharp from "sharp";
import { errText, fileLog, sleep } from "../common/log";
import { DATA, ENGINE, ENV, IS_WIN, LOGS, VERSION, pythonPath, engineScript } from "../common/paths";
import * as server from "../common/server";
import { type Cam, localCams, writeSlot } from "./cameras";
import { DigestClient } from "./digest";

const log = fileLog("gateway", path.join(LOGS, "edge.log"));
type Snap = { jpg: Buffer | null; t: number; err: string | null; pushed: number };
const SNAP_EVERY = Number(ENV.EDGE_SNAP_EVERY || 5) * 1000;
const SNAP_WIDTH = Number(ENV.EDGE_SNAP_WIDTH || 640);
const FRAME_FPS = Number(ENV.EDGE_FRAME_FPS || 4);
const MIN_FREE_MB = Number(ENV.EDGE_MIN_FREE_MB || 500);
const LIVE_FPS = Number(ENV.EDGE_LIVE_FPS || 6);
const LIVE_MAX = Number(ENV.EDGE_LIVE_MAX || 12);
const GRID_EVERY = 1000;                                            // grid still from live video: at most one a second
type Live = { proc: ChildProcess; full: boolean; sending: boolean; pending: Buffer | null; sentSnap: number };

/** Available memory in MB. */
export const memAvailableMb = () => Math.floor(os.freemem() / 2 ** 20);

export class Gateway {
  cfg: server.EdgeConfig | null = null;
  cams: Cam[] = [];
  private byId = new Map<string, Cam>();
  private snaps = new Map<string, Snap>();
  private clients = new Map<string, DigestClient>();
  private procs = new Map<string, { monitor?: ChildProcess; sync?: ChildProcess; hash: string }>();
  private watch = new Set<string>();
  private liveFull = new Set<string>();
  private lives = new Map<string, Live>();
  private liveFails = new Map<string, number>();                     // camera -> earliest retry after ffmpeg failed
  private noFfmpeg = false;
  private streaming = new Set<string>();
  private stopping = false;
  private applying: Promise<void> = Promise.resolve();
  private configErr: string | null = null;
  private crashes = new Map<string, { n: number; next: number }>();   // camera -> crash count, earliest restart

  /** Cameras by local key (reports and notifications use these). */
  byKey(key: string) { return this.cams.find((c) => c.key === key); }
  /** Is the AI process of this camera running? */
  aiRunning(c: Cam) { const p = this.procs.get(c.id)?.monitor; return !!p && p.exitCode === null && p.signalCode === null; }
  aiState(): Record<string, boolean> { return Object.fromEntries(this.cams.map((c) => [c.key, this.aiRunning(c)])); }

  async start() {
    void this.configLoop();
    void this.snapshotLoop();
    void this.stateLoop();
    void this.heartbeatLoop();
    void this.commandLoop();
    void this.watchdog();
  }

  /** Fetch the camera list now (after a timed session changed the AI selection). */
  refresh() { return this.loadConfig(); }

  // ------------------------------------------------------------------ cameras from the server
  private async configLoop() {
    while (!this.stopping) {
      await this.loadConfig();
      await sleep(15_000);
    }
  }

  private async loadConfig() {
    try {
      const cfg = await server.getConfig();
      const cams = localCams(cfg).filter((c) => c.enabled);
      const before = JSON.stringify(this.cams.map((c) => [c.id, c.name, c.ai_on, c.slotHash]));
      this.cfg = cfg;
      this.cams = cams;
      this.byId = new Map(cams.map((c) => [c.id, c]));
      for (const c of cams) if (!this.snaps.has(c.id)) this.snaps.set(c.id, { jpg: null, t: 0, err: null, pushed: 0 });
      if (this.configErr) log.info("connected to the server again");
      this.configErr = null;
      if (before !== JSON.stringify(cams.map((c) => [c.id, c.name, c.ai_on, c.slotHash]))) {
        log.info(`cameras: ${cams.map((c) => `${c.key} ${c.name}${c.ai_on ? " [AI]" : ""}`).join(", ") || "none"}`);
        this.applyAi();
      } else if (cams.some((c) => c.ai_on && c.canAi && !this.procs.has(c.id))) {
        this.applyAi();                                               // retry what could not start (memory, crash)
      }
    } catch (e) {
      const m = errText(e);
      if (m !== this.configErr) log.warn(`cannot get the camera list from the server: ${m}`);
      this.configErr = m;
    }
  }

  // ------------------------------------------------------------------ AI processes
  /** Start / stop / restart AI processes to match the website's choice. One change at a time. */
  private applyAi() {
    const run = async () => {
      if (!this.cfg) return;
      const want = this.cams.filter((c) => c.ai_on && c.canAi).slice(0, this.cfg.edge.max_ai);
      const wantIds = new Set(want.map((c) => c.id));
      for (const [id] of this.procs) if (!wantIds.has(id) || this.procs.get(id)!.hash !== this.byId.get(id)?.slotHash) await this.stopAi(id);
      for (const c of want) {
        if (this.procs.has(c.id)) continue;
        if (memAvailableMb() < MIN_FREE_MB) { log.warn(`not starting AI on ${c.name}: only ${memAvailableMb()} MB free`); continue; }
        this.startAi(c);
        await sleep(8000);                                        // let it load its models before the next one
      }
    };
    this.applying = this.applying.then(run, run).catch((e) => log.warn(`AI: ${errText(e)}`));
  }

  private spawnPy(c: Cam, script: string, dir: string, logName: string) {
    const out = fs.openSync(path.join(dir, logName), "a");
    const p = spawn(pythonPath(), [engineScript(script)], {
      cwd: dir, stdio: ["ignore", out, out], windowsHide: true, detached: !IS_WIN,
      env: { ...process.env, PYTHONUNBUFFERED: "1", CABIN_HOME: dir, CLOUD_CFG: path.join(dir, "cloud.yaml"), STAFF_DIR: path.join(DATA, "staff") },
    });
    fs.closeSync(out);
    p.on("error", (e) => log.warn(`${c.name} ${script}: ${errText(e)}`));
    return p;
  }

  private startAi(c: Cam) {
    if (!this.cfg) return;
    const dir = writeSlot(c, this.cfg);
    const monitor = this.spawnPy(c, "cabin_monitor.py", dir, "run.log");
    const sync = this.spawnPy(c, "cabin_sync.py", dir, "sync.log");
    this.procs.set(c.id, { monitor, sync, hash: c.slotHash });
    log.info(`AI started on ${c.name} (${c.key}, port ${c.port}, pid ${monitor.pid})`);
  }

  private async stopAi(id: string) {
    const p = this.procs.get(id);
    this.procs.delete(id);
    for (const proc of [p?.sync, p?.monitor]) await killTree(proc);
    log.info(`AI stopped on ${this.byId.get(id)?.name ?? id}`);
  }

  /** Restart AI processes that died (like systemd Restart=on-failure), waiting longer after each crash in a row
   *  (10 s, 20 s, 40 s ... at most 5 min) so a camera that cannot work does not restart forever every few seconds. */
  private async watchdog() {
    while (!this.stopping) {
      await sleep(5_000);
      for (const [id, p] of [...this.procs]) {
        const c = this.byId.get(id);
        const alive = this.aiRunning(c ?? ({ id } as Cam)) && p.sync?.exitCode === null;
        const cr = this.crashes.get(id) ?? { n: 0, next: 0 };
        if (alive) {                                                  // running a while: forget earlier crashes
          if (cr.n && Date.now() - cr.next > 10 * 60_000) this.crashes.delete(id);
          continue;
        }
        if (cr.next > Date.now()) continue;
        const wait = Math.min(300_000, 10_000 * 2 ** cr.n);
        log.warn(`AI on ${c?.name ?? id} stopped (exit ${p.monitor?.exitCode ?? p.sync?.exitCode}); restart ${cr.n ? `#${cr.n + 1} ` : ""}now, next wait ${wait / 1000}s (see ${c?.key ?? id}/run.log)`);
        this.crashes.set(id, { n: cr.n + 1, next: Date.now() + wait });
        await this.stopAi(id);
        if (c) this.startAi(c);
      }
    }
  }

  // ------------------------------------------------------------------ snapshots
  private async grab(c: Cam): Promise<Buffer> {
    if (this.aiRunning(c)) {                                       // the AI already reads the camera: ask it
      const r = await fetch(`http://127.0.0.1:${c.port}/frame.jpg`, { signal: AbortSignal.timeout(5000) });
      if (r.ok) return Buffer.from(await r.arrayBuffer());
    }
    const s = c.source;
    if (s.snapshot_url) {
      let cl = this.clients.get(c.id);
      if (!cl || !cl.same(s.username ?? "", s.password ?? "")) { cl = new DigestClient(s.username ?? "", s.password ?? ""); this.clients.set(c.id, cl); }
      return cl.fetch(s.snapshot_url, 8000);
    }
    if (s.rtsp_url) return ffmpegFrame(["-rtsp_transport", "tcp", "-i", s.rtsp_url.replace("{password}", encodeURIComponent(s.password ?? ""))]);
    if (s.webcam !== null && s.webcam !== undefined) throw new Error("webcam preview while its AI runs");
    throw new Error("no picture source");
  }

  private async snapOne(c: Cam) {
    const snap = this.snaps.get(c.id)!;
    try {
      const data = await this.grab(c);
      const img = sharp(data);
      const meta = await img.metadata();
      if (!meta.width) throw new Error("not an image");
      snap.jpg = await (meta.width > SNAP_WIDTH ? img.resize({ width: SNAP_WIDTH }) : img).jpeg({ quality: 72 }).toBuffer();
      snap.t = Date.now();
      snap.err = null;
      if (this.watch.has(c.id) || Date.now() - snap.pushed > 60_000) {
        await server.putSnap(c.id, snap.jpg);
        snap.pushed = Date.now();
      }
    } catch (e) {
      snap.err = errText(e, 120);                                  // keep the last good picture, report the error
    }
  }

  private async snapshotLoop() {
    while (!this.stopping) {
      const t0 = Date.now();
      const cams = this.cams.filter((c) => !this.lives.has(c.id));   // live video keeps those fresh already
      for (let i = 0; i < cams.length; i += 3) await Promise.all(cams.slice(i, i + 3).map((c) => this.snapOne(c)));
      await sleep(Math.max(1000, SNAP_EVERY - (Date.now() - t0)));
    }
  }

  // ------------------------------------------------------------------ state + live AI view
  private async stateLoop() {
    while (!this.stopping) {
      try {
        const now = Date.now();
        const watch = await server.putState(this.cams.map((c) => {
          const s = this.snaps.get(c.id);
          return { key: c.id, ai: this.aiRunning(c), can_ai: c.canAi, can_live: this.canLive(c),
            has_snap: !!s?.jpg || !!c.source.snapshot_url || !!c.source.rtsp_url,
            snap_age: s?.t ? Math.round((now - s.t) / 100) / 10 : null, snap_err: s?.err ?? null };
        }), memAvailableMb());
        this.watch = new Set(watch.watch);
        this.liveFull = new Set(watch.live);
        this.syncLive();
        for (const id of watch.watch) {
          const c = this.byId.get(id);
          if (c && this.aiRunning(c) && !this.streaming.has(id)) void this.streamAi(c);
          const s = this.snaps.get(id);                        // someone opened it: send the newest still at once
          if (s?.jpg && s.pushed < s.t) { server.putSnap(id, s.jpg).then(() => { s.pushed = Date.now(); }, () => undefined); }
        }
      } catch { /* server unreachable: the config loop reports it */ }
      await sleep(this.watch.size ? 1000 : 2000);
    }
  }

  // ------------------------------------------------------------------ live video (no AI)
  private canLive(c: Cam) { return !!c.source.rtsp_url && !this.noFfmpeg; }

  /** Start live video for watched cameras, stop it for the rest. */
  private syncLive() {
    for (const [id, l] of this.lives) {
      const c = this.byId.get(id);
      const want = !!c && this.watch.has(id) && (this.liveFull.has(id) || !this.aiRunning(c));
      if (!want) { this.lives.delete(id); void killTree(l.proc); }
      else l.full = this.liveFull.has(id);
    }
    // the open live viewer first, then the grid
    const ids = [...this.liveFull, ...this.watch].filter((id, i, a) => a.indexOf(id) === i);
    for (const id of ids) {
      if (this.lives.size >= LIVE_MAX) break;
      const c = this.byId.get(id);
      if (!c || this.lives.has(id) || !this.canLive(c) || (this.liveFails.get(id) ?? 0) > Date.now()) continue;
      if (!this.liveFull.has(id) && this.aiRunning(c)) continue;      // the AI already gives its stills
      this.startLive(c);
    }
  }

  private startLive(c: Cam) {
    const url = c.source.rtsp_url!.replace("{password}", encodeURIComponent(c.source.password ?? ""));
    const input = /^rtsps?:/i.test(url) ? ["-rtsp_transport", "tcp", "-i", url] : ["-i", url];
    const proc = spawn(ENV.FFMPEG || "ffmpeg", ["-hide_banner", "-loglevel", "error", ...input, "-an",
      "-vf", `fps=${LIVE_FPS},scale='min(${SNAP_WIDTH},iw)':-2`, "-q:v", "6", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"],
      { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: !IS_WIN });
    const l: Live = { proc, full: this.liveFull.has(c.id), sending: false, pending: null, sentSnap: 0 };
    this.lives.set(c.id, l);
    let buf: Buffer = Buffer.alloc(0), stderr = "";
    proc.stdout!.on("data", (d: Buffer) => {
      buf = buf.length ? Buffer.concat([buf, d]) : d;
      for (;;) {                                                     // one JPEG = FFD8 ... FFD9
        const start = buf.indexOf(Buffer.from([0xff, 0xd8]));
        if (start < 0) { buf = Buffer.alloc(0); return; }
        const end = buf.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
        if (end < 0) { if (start) buf = buf.subarray(start); return; }
        this.liveFrame(c, l, Buffer.from(buf.subarray(start, end + 2)));
        buf = buf.subarray(end + 2);
      }
    });
    proc.stderr!.on("data", (d: Buffer) => { stderr = (stderr + d.toString()).slice(-300); });
    proc.on("error", (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") { this.noFfmpeg = true; log.warn("ffmpeg is not installed: no live video, snapshots only"); }
    });
    proc.on("exit", (code) => {
      if (this.lives.get(c.id) !== l) return;                        // stopped on purpose
      this.lives.delete(c.id);
      this.liveFails.set(c.id, Date.now() + 10_000);
      const snap = this.snaps.get(c.id);
      if (snap) snap.err = stderr.trim().split("\n").pop()?.replace(url, "rtsp://...") || `live video stopped (${code})`;
      log.warn(`live video of ${c.name} stopped (exit ${code}); retry in 10 s`);
    });
  }

  private liveFrame(c: Cam, l: Live, jpg: Buffer) {
    const snap = this.snaps.get(c.id);
    if (snap) { snap.jpg = jpg; snap.t = Date.now(); snap.err = null; }
    if (!l.full && Date.now() - l.sentSnap < GRID_EVERY) return;
    if (l.sending) { l.pending = jpg; return; }                      // send only the newest, never queue up
    void this.sendLive(c, l, jpg);
  }

  private async sendLive(c: Cam, l: Live, jpg: Buffer) {
    l.sending = true;
    try {
      for (let next: Buffer | null = jpg; next && this.lives.get(c.id) === l; ) {
        l.pending = null;
        if (l.full) { if (!(await server.putLive(c.id, next))) l.full = false; }
        else { await server.putSnap(c.id, next); }
        const snap = this.snaps.get(c.id);
        if (snap) snap.pushed = Date.now();
        l.sentSnap = Date.now();
        next = l.full ? l.pending : null;
      }
    } catch { /* server busy: the next frame tries again */ }
    finally { l.sending = false; }
  }

  /** Push the AI view of one camera while someone watches it. */
  private async streamAi(c: Cam) {
    this.streaming.add(c.id);
    let last: Buffer | null = null, quiet = 0;
    try {
      while (!this.stopping && this.aiRunning(c) && quiet < 3) {
        const t0 = Date.now();
        try {
          const r = await fetch(`http://127.0.0.1:${c.port}/view.jpg`, { signal: AbortSignal.timeout(3000) });
          if (r.ok) {
            const jpg = Buffer.from(await r.arrayBuffer());
            if (!last || !jpg.equals(last)) {
              last = jpg;
              quiet = (await server.putFrame(c.id, jpg)) ? 0 : quiet + 1;
            }
          }
        } catch { /* AI starting or server busy */ }
        if (!this.watch.has(c.id)) quiet++;
        await sleep(Math.max(50, 1000 / FRAME_FPS - (Date.now() - t0)));
      }
    } finally {
      this.streaming.delete(c.id);
    }
  }

  // ------------------------------------------------------------------ heartbeat + commands
  private async heartbeatLoop() {
    while (!this.stopping) {
      try {
        await server.heartbeat({ hostname: os.hostname(), os: `${os.platform()} ${os.release()}`, arch: os.arch(), version: VERSION,
          mem_free_mb: memAvailableMb(), cpus: os.cpus().length, cameras: this.cams.length,
          ai: this.cams.filter((c) => this.aiRunning(c)).map((c) => c.id), error: this.configErr });
      } catch { /* reported by the config loop */ }
      await sleep(20_000);
    }
  }

  private async commandLoop() {
    while (!this.stopping) {
      try {
        const cmd = await server.claimCommand();
        if (cmd) await server.finishCommand(cmd.id, "failed", { error: `unknown command ${cmd.kind}` });
      } catch { /* server unreachable */ }
      await sleep(10_000);
    }
  }

  /** Local status for `edge status`. */
  status() {
    return {
      server: ENV.EDGE_SERVER, error: this.configErr, edge: this.cfg?.edge ?? null, mem_free_mb: memAvailableMb(),
      cameras: this.cams.map((c) => {
        const s = this.snaps.get(c.id);
        return { key: c.key, id: c.id, name: c.name, kind: c.kind, ai_wanted: c.ai_on, ai_running: this.aiRunning(c),
          picture_age_s: s?.t ? Math.round((Date.now() - s.t) / 1000) : null, picture_error: s?.err ?? null };
      }),
    };
  }

  async stop() {
    this.stopping = true;
    for (const [id, l] of [...this.lives]) { this.lives.delete(id); await killTree(l.proc); }
    for (const id of [...this.procs.keys()]) await this.stopAi(id);
  }
}

/** Stop a process and everything it started (a venv python is a launcher with a child). */
export async function killTree(p?: ChildProcess) {
  if (!p || p.exitCode !== null || p.signalCode !== null || !p.pid) return;
  const exited = new Promise<void>((r) => p.once("exit", () => r()));
  if (IS_WIN) await new Promise<void>((r) => execFile("taskkill", ["/PID", String(p.pid), "/T", "/F"], { windowsHide: true }, () => r()));
  else { try { process.kill(-p.pid, "SIGTERM"); } catch { p.kill("SIGTERM"); } }
  await Promise.race([exited, sleep(10_000)]);
  if (!IS_WIN && p.exitCode === null) { try { process.kill(-p.pid, "SIGKILL"); } catch { /* gone */ } }
}

/** One picture from a stream with ffmpeg (FFMPEG in edge/.env, else ffmpeg on the PATH). */
function ffmpegFrame(input: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const bin = ENV.FFMPEG || "ffmpeg";
    execFile(bin, ["-hide_banner", "-loglevel", "error", ...input, "-frames:v", "1", "-q:v", "5", "-f", "image2pipe", "-vcodec", "mjpeg", "-"],
      { encoding: "buffer", timeout: 12_000, maxBuffer: 20 * 1024 * 1024, windowsHide: true }, (err, out, errOut) => {
        if (out?.length) resolve(out);
        else if ((err as NodeJS.ErrnoException)?.code === "ENOENT") reject(new Error("ffmpeg is not installed (needed for RTSP-only cameras)"));
        else reject(new Error(String(errOut || err?.message || "no picture").trim().split("\n").pop()));
      });
  });
}
