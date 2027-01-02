import { timingSafeEqual } from "node:crypto";
import { createReadStream, statfsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, resolve, sep } from "node:path";
import { makeBackup } from "./backup.ts";
import { Cameras } from "./cameras.ts";
import type { Context } from "./context.ts";
import { Departments } from "./departments.ts";
import { Faces } from "./faces.ts";
import { Passes } from "./passes.ts";
import { Reports } from "./reports.ts";
import { SettingsStore } from "./settings.ts";
import { jpeg, Staff } from "./staff.ts";
import { dayOf, fail, isDay, text, UserError, type Body } from "./util.ts";
import type { Vision } from "./vision.ts";

/** All parts together; the HTTP server below is only one way to use them. */
export function services(c: Context) {
  const staff = new Staff(c);
  return { settings: new SettingsStore(c), cameras: new Cameras(c), departments: new Departments(c), staff, passes: new Passes(c, staff), faces: new Faces(c, staff), reports: new Reports(c) };
}
export type Services = ReturnType<typeof services>;
type Call = { id: string; q: Record<string, string>; b: Body };

function routes(c: Context, s: Services, v: Vision | null): Record<string, (x: Call) => unknown> {
  const ids = (b: Body) => (Array.isArray(b.ids) ? b.ids.map(String) : fail("Nothing selected"));
  return {
    "GET /api/lock": () => ({ locked: s.settings.locked, has_pin: s.settings.hasPin }),
    "POST /api/unlock": ({ b }) => s.settings.unlock(b.pin),
    "POST /api/lock": () => ({ locked: s.settings.lock() }),
    "GET /api/settings": () => ({ ...s.settings.all, has_pin: s.settings.hasPin }),
    "PATCH /api/settings": ({ b }) => s.settings.change(b),
    "POST /api/pin": ({ b }) => s.settings.setPin(b.pin, b.current),

    "GET /api/cameras": () => ({ recorders: s.cameras.recorders(), cameras: s.cameras.list() }),
    "POST /api/cameras": ({ b }) => ({ id: s.cameras.add(b) }),
    "PATCH /api/cameras/:id": ({ id, b }) => s.cameras.change(id, b),
    "DELETE /api/cameras/:id": ({ id }) => s.cameras.remove(id),
    "POST /api/recorders": ({ b }) => ({ id: s.cameras.addRecorder(b) }),
    "PATCH /api/recorders/:id": ({ id, b }) => s.cameras.changeRecorder(id, b),
    "DELETE /api/recorders/:id": ({ id }) => s.cameras.removeRecorder(id),

    "POST /api/recorders/find": async ({ b }) => ({ channels: await s.cameras.find(b) }),

    "GET /api/health": () => ({ ...(v?.health() ?? { running: false, cameras: [] }), disk_free: free(c.dir) }),
    "GET /api/health/:id": ({ id }) => v?.events(id) ?? [],
    "POST /api/backup": async ({ b }) => ({ folder: await makeBackup(c, text(b.folder, 500) || fail("Choose a folder.")) }),

    "GET /api/departments": () => s.departments.list(),
    "POST /api/departments": ({ b }) => ({ id: s.departments.add(b.name) }),
    "PATCH /api/departments/:id": ({ id, b }) => s.departments.rename(id, b.name),
    "DELETE /api/departments/:id": ({ id }) => s.departments.remove(id),

    "GET /api/staff": () => s.staff.list(),
    "POST /api/staff": ({ b }) => s.staff.add(b),
    "PATCH /api/staff/:id": ({ id, b }) => s.staff.change(id, b),
    "DELETE /api/staff/:id": ({ id }) => s.staff.remove(id),
    "POST /api/staff/:id/photos": ({ id, b }) => {
      const up = (Array.isArray(b.photos) ? b.photos : []).map((p) => ({ jpeg: jpeg(p) })), faces = (Array.isArray(b.faces) ? b.faces : []).map((f) => ({ face: String(f) }));
      if (!up.length && !faces.length) fail("Select at least one photo");
      s.staff.addPhotos(id, [...up, ...faces], "added");
      return s.staff.get(id);
    },
    "DELETE /api/staff/:id/photos": ({ id, q }) => s.staff.removePhoto(id, q.file ?? ""),

    "GET /api/passes": ({ q }) => s.passes.list({ ...q, limit: Number(q.limit) }),
    "GET /api/search": ({ q }) => s.passes.search({ text: q.text, from: q.from, to: q.to, limit: Number(q.limit) }),
    "GET /api/counts": ({ q }) => s.passes.counts(isDay(q.day) ? q.day : dayOf(c.now()), q),
    "GET /api/counts/cameras": ({ q }) => s.passes.perCamera(isDay(q.day) ? q.day : dayOf(c.now())),
    "POST /api/passes/remove": ({ b }) => ({ removed: s.passes.remove(ids(b)) }),
    "POST /api/passes/:id/check": ({ id, b }) => s.passes.check(id, b),
    "POST /api/passes/:id/confirm": ({ id, b }) => s.passes.confirm(id, b),
    "POST /api/passes/:id/direction": ({ id, b }) => s.passes.turn(id, b.dir),
    "GET /api/passes/:id/faces": ({ id }) => s.passes.faces(id),
    "GET /api/passes/:id/history": ({ id }) => s.passes.history(id),

    "GET /api/faces": () => s.faces.groups(),
    "POST /api/faces/hide": ({ b }) => s.faces.hide(ids(b)),
    "POST /api/faces/remove": ({ b }) => s.faces.remove(ids(b)),

    "GET /api/reports/overview": ({ q }) => s.reports.overview(q),
    "GET /api/reports/department": ({ q }) => s.reports.department(q),
    "GET /api/reports/person": ({ q }) => s.reports.person(q),
  };
}

const OPEN = new Set(["GET /api/lock", "POST /api/unlock"]);       // the only calls that work while locked
const MAX_BODY = 40e6;
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const ONLY_HERE = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/** Free bytes on the disk with the data. */
function free(dir: string) { try { const d = statfsSync(dir); return d.bavail * d.bsize; } catch { return null; } }

async function body(req: IncomingMessage): Promise<Body> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const p of req) { if ((size += p.length) > MAX_BODY) fail("Too much data at once", 413); parts.push(p); }
  if (!size) return {};
  try {
    const b = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (b && typeof b === "object" && !Array.isArray(b)) return b;
  } catch { /* below */ }
  return fail("Bad request");
}

/** HTTP for the screens. Only this PC by default, and only with the token made at every start. */
export function serve(c: Context, s: Services, token: string, { port = 0, host = "127.0.0.1", log = console.error, vision = null as Vision | null, screens = "" } = {}) {
  const table = Object.entries(routes(c, s, vision)).map(([spec, run]) => {
    const [method, p] = spec.split(" ");
    return { spec, method, re: new RegExp(`^${p.replace(":id", "([^/]+)")}$`), run };
  });
  const want = Buffer.from(token), streams = new Set<ServerResponse>(), events = new Set<ServerResponse>();
  const allowed = (req: IncomingMessage, u: URL) => {
    const got = Buffer.from(req.headers.authorization?.replace(/^Bearer /, "") ?? (req.method === "GET" ? u.searchParams.get("k") : null) ?? "");    // pictures and events cannot send a header
    return got.length === want.length && timingSafeEqual(got, want);
  };
  const send = (res: ServerResponse, status: number, data: unknown) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(JSON.stringify(data ?? { ok: true }));
  };
  const stop = c.listen((e) => { if (!s.settings.locked) for (const r of events) r.write(`data: ${JSON.stringify(e)}\n\n`); });

  const server = createServer(async (req, res) => {
    try {
      const u = new URL(req.url ?? "/", "http://x"), path = u.pathname;
      if (screens && req.method === "GET" && !/^\/(api|photos|live|still)\//.test(path)) {         // the program itself is no secret; the data behind it needs the token
        const f = resolve(screens, `.${path === "/" ? "/index.html" : decodeURIComponent(path)}`), type = TYPES[extname(f)];
        if (!type || !f.startsWith(resolve(screens) + sep) || !statSync(f, { throwIfNoEntry: false })?.isFile()) return send(res, 404, { error: "not found" });
        res.writeHead(200, { "content-type": type, "cache-control": "no-cache", "content-security-policy": ONLY_HERE, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
        return void createReadStream(f).on("error", () => res.destroy()).pipe(res);
      }
      if (!allowed(req, u)) return send(res, 401, { error: "no access" });
      const hit = table.find((r) => r.method === req.method && r.re.test(path));
      if (s.settings.locked && !(hit && OPEN.has(hit.spec))) return send(res, 423, { error: "locked" });
      if (req.method === "GET" && path === "/api/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
        res.write(": hello\n\n");
        streams.add(res); events.add(res);
        res.on("close", () => { streams.delete(res); events.delete(res); });
        return;
      }
      if (req.method === "GET" && path.startsWith("/photos/")) {
        const f = c.photo(decodeURIComponent(path.slice(8))), st = f ? statSync(f, { throwIfNoEntry: false }) : undefined;
        if (!f || !st?.isFile()) return send(res, 404, { error: "not found" });
        res.writeHead(200, { "content-type": "image/jpeg", "content-length": st.size, "cache-control": "private, max-age=86400" });
        return void createReadStream(f).on("error", () => res.destroy()).pipe(res);
      }
      const pic = req.method === "GET" ? /^\/(live|still)\/([\w-]+)$/.exec(path) : null;
      if (pic) {
        if (!vision || !s.cameras.list().some((x) => x.id === pic[2] && x.enabled)) return send(res, 404, { error: "not found" });
        if (pic[1] === "still") {
          const b = await vision.still(pic[2]);
          res.writeHead(200, { "content-type": "image/jpeg", "content-length": b.length, "cache-control": "no-store" });
          return void res.end(b);
        }
        res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=p", "cache-control": "no-store" });
        streams.add(res);
        const end = vision.watch(pic[2], (b) => {
          if (s.settings.locked) return void res.end();
          if (!res.writableNeedDrain) res.write(Buffer.concat([Buffer.from(`--p\r\ncontent-type: image/jpeg\r\ncontent-length: ${b.length}\r\n\r\n`), b, Buffer.from("\r\n")]));       // a slow screen skips pictures
        });
        res.on("close", () => { end(); streams.delete(res); });
        return;
      }
      if (!hit) return send(res, 404, { error: "not found" });
      const b = req.method === "GET" ? {} : await body(req);
      send(res, 200, await hit.run({ id: decodeURIComponent(hit.re.exec(path)![1] ?? ""), q: Object.fromEntries(u.searchParams), b }));
    } catch (e) {
      if (res.headersSent) return void res.destroy();
      if (e instanceof UserError) return send(res, e.status, { error: e.message });
      if (e instanceof URIError) return send(res, 400, { error: "Bad request" });
      log(e);
      send(res, 500, { error: "Something went wrong. The details are in the log." });
    }
  });
  return new Promise<{ port: number; close: () => Promise<void> }>((ok, no) => {
    server.once("error", no).listen(port, host, () => ok({
      port: (server.address() as AddressInfo).port,
      close: () => new Promise((done) => { stop(); streams.forEach((r) => r.end()); server.close(() => done()); server.closeAllConnections(); }),
    }));
  });
}
