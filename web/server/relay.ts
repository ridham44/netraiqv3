// Live pictures from the edge devices, kept in memory and handed to browsers. The edge device pushes its camera list
// (every few seconds), a still per camera (every few seconds) and, only while someone is watching, live video
// (the camera's own stream, or the AI view) and person crops. Browsers never connect to the edge device, so it can sit behind any router.
// In memory = one server process: run the website as one `next start` / Docker container, not serverless.
import "server-only";
import { singleton } from "./config";

/** One camera's state as reported by its edge device. */
export type GwCam = { key: string; ai: boolean; can_ai: boolean; can_live: boolean; snap_age: number | null; snap_err: string | null; has_snap: boolean };
type Pic = { jpg: Buffer; t: number };
type Viewer = { ctrl: ReadableStreamDefaultController<Uint8Array>; closed: boolean };

const BOUNDARY = "netraiqframe";
const VIEW_TTL = 15_000;           // a camera counts as "watched" this long after its last picture request
const MAX_QUEUED = 4 * 1024 * 1024;  // a slow viewer skips frames once this much is waiting for it
const LIVE = "|live";                // stream key suffix of a camera's own live video (no AI)

class Relay {
  private readonly state = new Map<string, { cams: GwCam[]; mem_free_mb: number | null; max_ai: number; t: number }>();
  private readonly snaps = new Map<string, Pic>();
  private readonly frames = new Map<string, Pic>();
  private readonly persons = new Map<string, Pic>();                      // "<camera>/<person id>"
  private readonly viewers = new Map<string, Set<Viewer>>();             // camera -> open MJPEG streams
  private readonly wanted = new Map<string, number>();                    // camera -> last picture request

  constructor() {
    setInterval(() => this.sweep(), 30_000).unref();
  }

  // ------------------------------------------------------------------ from edge devices
  /** Stores an edge device's camera list; returns the cameras someone is watching (keep their pictures fresh) and
   *  those open in the live viewer (send every live frame). */
  putState(pc: string, cams: GwCam[], mem: number | null, maxAi: number): { watch: string[]; live: string[] } {
    this.state.set(pc, { cams, mem_free_mb: mem, max_ai: maxAi, t: Date.now() });
    const keys = cams.map((c) => c.key);
    return { watch: this.watched(keys), live: this.liveWatched(keys) };
  }

  watched(keys: string[]): string[] {
    const now = Date.now();
    return keys.filter((k) => this.viewing(k) || this.viewing(k + LIVE) || now - (this.wanted.get(k) ?? 0) < VIEW_TTL);
  }

  liveWatched(keys: string[]): string[] { return keys.filter((k) => this.viewing(k + LIVE)); }

  private viewing(key: string) { return (this.viewers.get(key)?.size ?? 0) > 0; }

  putSnap(cam: string, jpg: Buffer) { this.snaps.set(cam, { jpg, t: Date.now() }); }
  putPerson(cam: string, person: string, jpg: Buffer) { this.persons.set(`${cam}/${person}`, { jpg, t: Date.now() }); }

  putFrame(cam: string, jpg: Buffer) {
    this.frames.set(cam, { jpg, t: Date.now() });
    for (const v of this.viewers.get(cam) ?? []) this.writePart(cam, v, jpg);
  }

  /** One frame of the camera's own live video; it is also the camera's newest still. */
  putLive(cam: string, jpg: Buffer) {
    this.putSnap(cam, jpg);
    this.putFrame(cam + LIVE, jpg);
  }

  // ------------------------------------------------------------------ to browsers
  /** Camera list for a company's cameras, merged over its edge devices. */
  cams(keys: Set<string>) {
    const now = Date.now(), out: GwCam[] = [];
    let mem: number | null = null, maxAi = 0;
    for (const s of this.state.values()) {
      if (now - s.t > 60_000) continue;                                  // edge device gone quiet
      const mine = s.cams.filter((c) => keys.has(c.key));
      if (!mine.length) continue;
      maxAi += s.max_ai;
      if (s.mem_free_mb !== null) mem = mem === null ? s.mem_free_mb : Math.min(mem, s.mem_free_mb);
      for (const c of mine) {
        const p = this.snaps.get(c.key);
        out.push({ ...c, snap_age: p ? Math.round((now - p.t) / 100) / 10 : c.snap_age });
      }
    }
    return { cams: out, max_ai: maxAi, mem_free_mb: mem };
  }

  snap(cam: string): Buffer | null {
    this.wanted.set(cam, Date.now());
    const p = this.snaps.get(cam);
    return p && Date.now() - p.t < 120_000 ? p.jpg : null;
  }

  person(cam: string, person: string): Buffer | null {
    this.wanted.set(cam, Date.now());
    const p = this.persons.get(`${cam}/${person}`);
    return p && Date.now() - p.t < 60_000 ? p.jpg : null;
  }

  /** The camera's AI view (or with live, its own video) as an MJPEG response that runs until the browser goes away. */
  stream(camera: string, signal: AbortSignal, live = false): Response {
    const cam = live ? camera + LIVE : camera;
    let viewer: Viewer | null = null;
    const drop = () => {
      if (!viewer || viewer.closed) return;
      viewer.closed = true;
      try { viewer.ctrl.close(); } catch { /* already closed */ }
      this.removeViewer(cam, viewer);
    };
    const body = new ReadableStream<Uint8Array>({
      start: (ctrl) => {
        viewer = { ctrl, closed: false };
        ctrl.enqueue(Buffer.from("\r\n"));     // multipart preamble: starts the body at once, so proxies pass the headers on
        const set = this.viewers.get(cam) ?? new Set<Viewer>();
        set.add(viewer);
        this.viewers.set(cam, set);
        this.wanted.set(camera, Date.now());
        const last = this.frames.get(cam) ?? (live ? this.snaps.get(camera) : undefined);   // live: start with the newest still
        if (last && Date.now() - last.t < (live ? 120_000 : 10_000)) this.writePart(cam, viewer, last.jpg);
      },
      cancel: () => { if (viewer) { viewer.closed = true; this.removeViewer(cam, viewer); } },
    }, new ByteLengthQueuingStrategy({ highWaterMark: 1024 * 1024 }));
    signal.addEventListener("abort", drop, { once: true });
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": `multipart/x-mixed-replace; boundary=${BOUNDARY}`,
        "Cache-Control": "no-store, no-cache", "X-Accel-Buffering": "no",
      },
    });
  }

  private removeViewer(cam: string, v: Viewer) {
    const set = this.viewers.get(cam);
    if (!set) return;
    set.delete(v);
    if (!set.size) this.viewers.delete(cam);
  }

  private writePart(cam: string, v: Viewer, jpg: Buffer) {
    if (v.closed) return;
    if ((v.ctrl.desiredSize ?? 0) < -MAX_QUEUED) return;                 // slow viewer: skip frames, never queue up
    try {
      v.ctrl.enqueue(Buffer.concat([
        Buffer.from(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\n\r\n`), jpg, Buffer.from("\r\n"),
      ]));
    } catch {
      v.closed = true;
      this.removeViewer(cam, v);
    }
  }

  private sweep() {
    const now = Date.now();
    for (const [k, p] of this.persons) if (now - p.t > 60_000) this.persons.delete(k);
    for (const [k, p] of this.frames) if (now - p.t > 60_000) this.frames.delete(k);
    for (const [k, p] of this.snaps) if (now - p.t > 600_000) this.snaps.delete(k);
    for (const [k, t] of this.wanted) if (now - t > VIEW_TTL) this.wanted.delete(k);
    for (const [k, s] of this.state) if (now - s.t > 600_000) this.state.delete(k);
  }
}

export const relay: Relay = singleton("relay", () => new Relay());
