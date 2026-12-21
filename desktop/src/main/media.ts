// Pictures for the window (<img> tags): 127.0.0.1 only, a random free port, and a per-launch token (?k=) on every request.
//   /ai/<cam>/video      live AI view with boxes (MJPEG from the camera's engine)
//   /ai/<cam>/person/<id>.jpg   a person's live crop (for "Identify")
//   /live/<cam>          live video of a camera without AI (MJPEG via engine/grab.py)
//   /snap/<cam>.jpg      latest still picture
//   /staff/<file>        staff photo;  /faces/<day>/<file>  face photo a camera took;  /crossings/<day>/<file>  people counter
import { ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { cams } from "./cameras";
import { ENGINE_TOKEN, engines, killTree } from "./engine";
import { CROSS_DIR, ENGINE, FACES_DIR, STAFF_DIR, pythonPath } from "./paths";

export const MEDIA_TOKEN = randomBytes(18).toString("hex");
export let mediaPort = 0;
const ID = /^[\w-]{1,64}$/;
const lives = new Map<string, { proc: ChildProcess; viewers: Set<http.ServerResponse>; last: Buffer | null }>();

function file(res: http.ServerResponse, dir: string, rel: string) {
  const f = path.resolve(dir, rel);
  if (!f.startsWith(path.resolve(dir) + path.sep) || !/\.jpg$/i.test(f) || !fs.existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "max-age=3600" });
  fs.createReadStream(f).pipe(res);
}

function proxy(res: http.ServerResponse, req: http.IncomingMessage, port: number, p: string) {
  const up = http.get({ host: "127.0.0.1", port, path: p, headers: { "X-Engine-Token": ENGINE_TOKEN } }, (r) => {
    res.writeHead(r.statusCode ?? 502, { "Content-Type": r.headers["content-type"] ?? "application/octet-stream", "Cache-Control": "no-store" });
    r.pipe(res);
  });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  req.on("close", () => up.destroy());
}

const part = (jpg: Buffer) => Buffer.concat([Buffer.from(`--f\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\n\r\n`), jpg, Buffer.from("\r\n")]);

/** Live video of a camera without AI: one grab.py --stream per camera, shared by everyone watching it. */
function live(res: http.ServerResponse, req: http.IncomingMessage, id: string) {
  const c = cams().find((x) => x.id === id);
  const url = c?.src.rtsp_url?.replace("{password}", encodeURIComponent(c.src.password ?? "")) ?? (c?.src.webcam != null ? String(c.src.webcam) : null);
  if (!c || !url) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": "multipart/x-mixed-replace; boundary=f", "Cache-Control": "no-store" });
  let l = lives.get(id);
  if (!l) {
    const proc = spawn(pythonPath(), [path.join(ENGINE, "grab.py"), url, "--stream", "6"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const ll: { proc: ChildProcess; viewers: Set<http.ServerResponse>; last: Buffer | null } = { proc, viewers: new Set(), last: null };
    l = ll;
    lives.set(id, ll);
    let buf = Buffer.alloc(0);
    proc.stdout!.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const s = buf.indexOf(Buffer.from([0xff, 0xd8])), e = s < 0 ? -1 : buf.indexOf(Buffer.from([0xff, 0xd9]), s + 2);
        if (s < 0) { buf = Buffer.alloc(0); return; }
        if (e < 0) { buf = buf.subarray(s); return; }
        ll.last = Buffer.from(buf.subarray(s, e + 2));
        buf = buf.subarray(e + 2);
        for (const v of ll.viewers) v.write(part(ll.last));
      }
    });
    proc.on("exit", () => { if (lives.get(id) === ll) lives.delete(id); for (const v of ll.viewers) v.end(); });
  }
  l.viewers.add(res);
  if (l.last) res.write(part(l.last));
  req.on("close", () => {
    l!.viewers.delete(res);
    if (!l!.viewers.size) { lives.delete(id); void killTree(l!.proc); }
  });
}

export function startMedia(): Promise<number> {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (u.searchParams.get("k") !== MEDIA_TOKEN || req.method !== "GET") { res.writeHead(403).end(); return; }
    const p = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (p[0] === "ai" && ID.test(p[1] ?? "")) {
      const port = engines.portOf(p[1]);
      if (!port) { res.writeHead(404).end(); return; }
      if (p[2] === "video") return proxy(res, req, port, "/video");
      if (p[2] === "frame.jpg") return proxy(res, req, port, "/frame.jpg");
      if (p[2] === "person" && /^\d+\.jpg$/.test(p[3] ?? "")) return proxy(res, req, port, `/person/${p[3]}`);
    }
    if (p[0] === "live" && ID.test(p[1] ?? "")) return live(res, req, p[1]);
    if (p[0] === "snap" && /^[\w-]{1,64}\.jpg$/.test(p[1] ?? "")) {
      const s = engines.snaps.get(p[1].slice(0, -4));
      if (!s?.jpg) { res.writeHead(404).end(); return; }
      res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "no-store" }).end(s.jpg);
      return;
    }
    if (p[0] === "staff" && p.length === 2) return file(res, STAFF_DIR, p[1]);
    if (p[0] === "faces" && p.length === 3) return file(res, FACES_DIR, path.join(p[1], p[2]));
    if (p[0] === "crossings" && p.length === 3) return file(res, CROSS_DIR, path.join(p[1], p[2]));
    res.writeHead(404).end();
  });
  return new Promise((resolve) => srv.listen(0, "127.0.0.1", () => { mediaPort = (srv.address() as { port: number }).port; resolve(mediaPort); }));
}
export function stopLives() { for (const [, l] of lives) void killTree(l.proc); lives.clear(); }
