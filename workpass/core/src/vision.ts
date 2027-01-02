import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createInterface } from "node:readline";
import type { Context } from "./context.ts";
import type { Services } from "./server.ts";
import { fail, timeOf, UserError } from "./util.ts";

/** How to start the vision service (vision/service.py). */
export interface Launch { command: string; args: string[]; models: string; cache: string; gpu?: boolean }
export interface CameraHealth { id: string; stream: "main" | "sub" | null; graphics_card: boolean; last_picture: number | null; error: string | null; events: { at: number; what: string; [k: string]: unknown }[] }
type Log = (line: string) => void;

/** The address with its password: only ever given to the vision service, through its input. */
export function withPassword(url: string, user: string | null, password: string | null): string {
  if (url.includes("{password}")) return url.replaceAll("{password}", encodeURIComponent(password ?? ""));
  const m = /^(\w+:\/\/)([^/?#]*)(.*)$/s.exec(url);
  return m && user && !m[2].includes("@") ? `${m[1]}${encodeURIComponent(user)}:${encodeURIComponent(password ?? "")}@${m[2]}${m[3]}` : url;
}

/** Keeps the vision service running, tells it what to watch and stores what it finds. */
export class Vision {
  ready: { people: string; faces: string; chip: string | null } | null = null;
  #c: Context;
  #s: Services;
  #launch: Launch;
  #log: Log;
  #child: ChildProcessWithoutNullStreams | null = null;
  #unlisten: (() => void) | null = null;
  #timer: NodeJS.Timeout | undefined;
  #again: NodeJS.Timeout | undefined;
  #staff = true;
  #fails = 0;
  #started = 0;
  #health = new Map<string, CameraHealth>();
  #missing = new Map<string, { since: number; told: boolean }>();
  #noted = new Map<string, number>();
  #views = new Map<string, Set<(jpeg: Buffer) => void>>();
  #stills = new Map<number, (jpeg: string | null) => void>();
  #next = 1;

  constructor(c: Context, s: Services, launch: Launch, log: Log = console.error) { this.#c = c; this.#s = s; this.#launch = launch; this.#log = log; }

  start() {
    this.#unlisten ??= this.#c.listen((e) => {
      if (e.topic !== "cameras" && e.topic !== "staff" && e.topic !== "settings") return;
      if (e.topic === "staff") this.#staff = true;
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => this.#tell(), 150);                       // several changes at once: one message
    });
    this.#run();
  }
  #run() {
    const l = this.#launch;
    mkdirSync(l.cache, { recursive: true });
    const p = this.#child = spawn(l.command, l.args, { windowsHide: true, stdio: "pipe", cwd: l.cache });       // the graphics driver drops its notes into the working folder
    this.#started = Date.now();
    this.#staff = true;
    p.stdin.on("error", () => { /* it ended; "exit" below deals with it */ });
    createInterface({ input: p.stderr }).on("line", (x) => this.#log(x));
    createInterface({ input: p.stdout }).on("line", (x) => {
      try { this.#hear(JSON.parse(x)); } catch (e) { this.#log(`vision message ignored: ${e instanceof Error ? e.message : e}`); }
    });
    p.on("error", (e) => this.#log(`vision service: ${e.message}`));
    p.on("close", (code) => {
      if (this.#child !== p) return;
      this.#child = null;
      this.ready = null;
      this.#stills.forEach((f) => f(null));
      this.#fails = Date.now() - this.#started > 60_000 ? 0 : this.#fails + 1;
      const wait = Math.min(30, 2 ** this.#fails);
      this.#log(`vision service ended (${code}), again in ${wait} s`);
      this.#again = setTimeout(() => this.#run(), wait * 1000);
    });
    this.#send({ start: { models: l.models, cache: l.cache, photos: this.#c.photos, gpu: l.gpu ?? true } });
    this.#tell();
    this.#view();
  }
  #send(m: object) { if (this.#child?.stdin.writable) this.#child.stdin.write(`${JSON.stringify(m)}\n`); }

  /** All switched-on cameras, and the staff when they changed. */
  #tell() {
    const cameras = (this.#s.settings.all.watching ? this.#s.cameras.list() : []).filter((c) => c.enabled).map((c) => {
      const a = this.#s.cameras.source(c.id), full = (u: string | null) => (u ? withPassword(u, a.username, a.password) : null);
      return { id: c.id, url: a.device ?? full(a.video), sub: full(a.sub), ai: c.ai, door: c.door, lines: c.lines };
    });
    const ids = new Set(cameras.map((c) => c.id));
    for (const m of [this.#health, this.#missing, this.#noted]) for (const id of m.keys()) if (!ids.has(id)) m.delete(id);
    const staff = this.#staff ? this.#s.staff.list().map((s) => ({ id: s.id, name: s.name, photos: [...s.photos, ...s.references].map((f) => this.#c.photo(f)) })) : undefined;
    this.#send({ set: { cameras, staff } });
    if (this.#child) this.#staff = false;
  }

  #hear(m: any) {
    if (m.entry) this.#s.passes.add(m.entry);
    else if (m.faces) this.#s.faces.add(m.faces);
    else if (m.health) this.#watch(m.health);
    else if (m.live) this.#views.get(m.live)?.forEach((f) => f(Buffer.from(m.jpeg, "base64")));
    else if (m.still) this.#stills.get(m.still)?.(m.jpeg);
    else if (m.ready) { this.ready = m.ready; this.#c.changed("health"); }
  }

  /** Notes every drop, and tells the screens when a counting camera is without a picture for too long. */
  #watch(all: CameraHealth[]) {
    const now = this.#c.now().getTime(), limit = this.#s.settings.all.camera_alert_s * 1000, ai = new Map(this.#s.cameras.list().filter((c) => c.ai).map((c) => [c.id, c.name]));
    let changed = all.length !== this.#health.size;
    for (const h of all) {
      const old = this.#health.get(h.id), from = this.#noted.get(h.id) ?? 0;
      changed ||= !old || old.stream !== h.stream || old.error !== h.error;
      for (const e of h.events.filter((x) => x.at > from)) {
        this.#c.db.insert("camera_events", { camera_id: h.id, at: timeOf(new Date(e.at * 1000)), what: e.what, seconds: typeof e.seconds === "number" ? e.seconds : null, reason: (e.reason ?? e.stream ?? null) as string | null });
        this.#noted.set(h.id, e.at);
      }
      this.#health.set(h.id, h);
      if (!ai.has(h.id)) continue;
      const w = this.#missing.get(h.id) ?? { since: now, told: false };
      if (h.last_picture && h.last_picture * 1000 > w.since) w.since = h.last_picture * 1000;
      const lost = now - w.since > limit;
      if (lost !== w.told) this.#c.changed("health", { camera_id: h.id, camera: ai.get(h.id), alert: lost });
      w.told = lost;
      this.#missing.set(h.id, w);
    }
    for (const id of this.#health.keys()) if (!all.some((h) => h.id === id)) this.#health.delete(id);
    if (changed) this.#c.changed("health");
  }
  /** For the health page. */
  health() {
    return {
      running: !!this.ready, ...this.ready,
      cameras: this.#s.cameras.list().filter((c) => c.enabled).map((c) => {
        const h = this.#health.get(c.id);
        return { id: c.id, name: c.name, ai: c.ai, stream: h?.stream ?? null, graphics_card: h?.graphics_card ?? false, last_picture: h?.last_picture ? timeOf(new Date(h.last_picture * 1000)) : null, error: h?.error ?? null, alert: this.#missing.get(c.id)?.told ?? false };
      }),
    };
  }
  events(camera: string, limit = 200) { return this.#c.db.all("select at, what, seconds, reason from camera_events where camera_id = ? order by id desc limit ?", camera, limit); }

  // ---- pictures for the screens
  #view() { this.#send({ view: [...this.#views.keys()] }); }
  /** Live pictures of a camera until the returned function is called. */
  watch(camera: string, f: (jpeg: Buffer) => void) {
    const set = this.#views.get(camera) ?? new Set();
    this.#views.set(camera, set.add(f));
    if (set.size === 1) this.#view();
    return () => { if (set.delete(f) && !set.size) { this.#views.delete(camera); this.#view(); } };
  }
  async still(camera: string): Promise<Buffer> {
    if (!this.#child) fail("The camera service is starting. Try again in a moment.", 503);
    const n = this.#next++;
    const jpeg = await new Promise<string | null>((done) => {
      const t = setTimeout(() => done(null), 12_000);
      this.#stills.set(n, (j) => { clearTimeout(t); done(j); });
      this.#send({ still: n, camera });
    });
    this.#stills.delete(n);
    if (!jpeg) throw new UserError(this.#health.get(camera)?.error ?? "No picture from this camera.", 504);
    return Buffer.from(jpeg, "base64");
  }

  /** Lets it save what was counted; ends it after 8 s at the latest, and at once while it is still starting: it has counted nothing yet. */
  async stop() {
    this.#unlisten?.();
    this.#unlisten = null;
    clearTimeout(this.#timer); clearTimeout(this.#again);
    const p = this.#child, counting = !!this.ready;
    this.#child = null;
    if (!p) return;
    const ended = new Promise<void>((ok) => p.once("close", () => ok())), t = setTimeout(() => p.kill(), counting ? 8000 : 0);
    p.stdin.end(`${JSON.stringify({ stop: true })}\n`);
    await ended;
    clearTimeout(t);
  }
}
