"use strict";
/*
 * NetraIQ WorkPass backend for Raspberry Pi (or any Linux / Windows machine without a screen).
 *
 * Runs the WorkPass engine - the same code as the desktop app's main process (cameras, AI engines, database,
 * reports) - with no window, and offers it on the office network:
 *   POST /ipc        {method, url, body} -> the engine's API (exactly what the desktop window calls)
 *   GET  /media/...  camera pictures, live video, staff and face photos (the engine's picture server)
 *   GET  /health     is it running
 * The WorkPass screens run elsewhere (pi/frontend/serve.py on a PC) and talk to these two endpoints.
 *
 * Settings (environment):
 *   WORKPASS_APP    folder holding dist/main/index.js, engine/, node_modules/   (default: ./app)
 *   WORKPASS_DATA   data folder: database, photos, camera slots               (default: /var/lib/workpass)
 *   WORKPASS_HOST   address to listen on                                        (default: 0.0.0.0)
 *   WORKPASS_PORT   port                                                        (default: 8080)
 *   WORKPASS_TOKEN  shared secret the frontend must send as X-WorkPass-Token    (default: none; set one!)
 *   NETRAIQ_PYTHON  Python with the AI engine's packages                        (default: python3)
 */
const Module = require("module");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const APP = path.resolve(process.env.WORKPASS_APP || path.join(__dirname, "app"));
const DATA = path.resolve(process.env.WORKPASS_DATA || "/var/lib/workpass");
const HOST = process.env.WORKPASS_HOST || "0.0.0.0";
const PORT = Number(process.env.WORKPASS_PORT || 8080);
const TOKEN = process.env.WORKPASS_TOKEN || "";
const MAX_BODY = 64 << 20; // staff photo uploads (up to 100 photos at once)
process.env.NETRAIQ_PYTHON = process.env.NETRAIQ_PYTHON || "python3";
fs.mkdirSync(DATA, { recursive: true });

const log = (...a) => console.log(new Date().toISOString(), "[workpass]", ...a);
let VERSION = "pi";
try { VERSION = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8")).version || VERSION; } catch {}

// ---------------------------------------------------------------- the parts of Electron the engine uses
const noop = () => {};
/** Stands in for any window object: every property is a no-op function. Never a promise (no `then`). */
function stub() {
  const fn = function () { return proxy; };
  const proxy = new Proxy(fn, {
    get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive ? () => "" : proxy),
    apply: () => proxy,
    construct: () => proxy,
  });
  return proxy;
}

let apiHandler = null;          // the engine's ipcMain.handle("api", ...)
let mediaPort = 0;              // the engine's picture server (127.0.0.1 only)
let mediaKey = "";

class BrowserWindow {
  constructor() {
    this.webContents = stub();
    return new Proxy(this, { get: (t, k) => (k in t ? t[k] : k === "then" ? undefined : stub()) });
  }
  static getAllWindows() { return []; }
  loadFile(_file, opts) {        // the desktop window is opened with ?mp=<picture port>&mk=<picture key>
    const q = (opts && opts.query) || {};
    if (q.mp) mediaPort = Number(q.mp);
    if (q.mk) mediaKey = String(q.mk);
    return Promise.resolve();
  }
  loadURL() { return Promise.resolve(); }
  on() { return this; }
  once() { return this; }
  isMinimized() { return false; }
  isDestroyed() { return false; }
}

// Passwords (NVR, cameras) are encrypted with a key that lives only in the data folder (readable by this user).
const keyFile = path.join(DATA, ".workpass-key");
if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32), { mode: 0o600 });
const KEY = fs.readFileSync(keyFile);
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString(s) {
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", KEY, iv);
    const enc = Buffer.concat([c.update(String(s), "utf8"), c.final()]);
    return Buffer.concat([Buffer.from("WP1"), iv, c.getAuthTag(), enc]);
  },
  decryptString(b) {
    b = Buffer.from(b);
    if (b.subarray(0, 3).toString() !== "WP1") throw new Error("encrypted on another machine");
    const d = crypto.createDecipheriv("aes-256-gcm", KEY, b.subarray(3, 15));
    d.setAuthTag(b.subarray(15, 31));
    return Buffer.concat([d.update(b.subarray(31)), d.final()]).toString("utf8");
  },
};

const events = {};
const app = {
  name: "NetraIQ Offline",
  isPackaged: false,
  getPath: (n) => (n === "temp" ? os.tmpdir() : DATA),
  getVersion: () => VERSION,
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  setLoginItemSettings: noop,   // the Pi starts WorkPass with systemd instead
  disableHardwareAcceleration: noop,
  on(ev, fn) { (events[ev] ||= []).push(fn); return app; },
  quit: () => shutdown(),
};
const electron = {
  app,
  BrowserWindow,
  safeStorage,
  ipcMain: { handle: (ch, fn) => { if (ch === "api") apiHandler = fn; } },
  session: { defaultSession: { webRequest: { onBeforeRequest: noop }, setPermissionRequestHandler: noop } },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 0 }),
    showErrorBox: noop,
  },
  shell: { openPath: async () => "", openExternal: async () => {} },
  Menu: { setApplicationMenu: noop, buildFromTemplate: () => stub() },
  Tray: function Tray() { return stub(); },
  nativeImage: { createFromPath: () => stub(), createEmpty: () => stub() },
};

// require("electron") inside the engine gets the stand-ins above
const SHIM_ID = "workpass:electron";
const resolve0 = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "electron") return SHIM_ID;
  return resolve0.call(this, request, ...rest);
};
require.cache[SHIM_ID] = { id: SHIM_ID, filename: SHIM_ID, loaded: true, exports: electron };

// ---------------------------------------------------------------- start the engine
log(`starting WorkPass ${VERSION}: app ${APP}, data ${DATA}, python ${process.env.NETRAIQ_PYTHON}`);
require(path.join(APP, "dist", "main", "index.js"));

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  log("stopping");
  for (const ev of ["before-quit", "will-quit"]) {
    for (const fn of events[ev] || []) {
      try { await fn({ preventDefault: noop }); } catch (e) { log(`${ev}: ${e.message}`); }
    }
  }
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// ---------------------------------------------------------------- HTTP: /ipc, /media, /health
function readBody(req) {
  return new Promise((ok, bad) => {
    const parts = [];
    let n = 0;
    req.on("data", (c) => {
      n += c.length;
      if (n > MAX_BODY) { bad(new Error("too large")); req.destroy(); } else parts.push(c);
    });
    req.on("end", () => ok(Buffer.concat(parts)));
    req.on("error", bad);
  });
}
const json = (res, status, data) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
};

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url || "/", "http://x");
  if (u.pathname === "/health") return json(res, 200, { ok: !!apiHandler, version: VERSION, pictures: !!mediaPort });
  if (TOKEN && req.headers["x-workpass-token"] !== TOKEN) return json(res, 401, { error: "wrong or missing X-WorkPass-Token" });

  if (u.pathname === "/ipc" && req.method === "POST") {
    if (!apiHandler) return json(res, 503, { error: "starting, try again in a few seconds" });
    try {
      const { method, url, body } = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      if (typeof url !== "string" || !url.startsWith("/api/")) return json(res, 400, { error: "url must start with /api/" });
      const r = await apiHandler(null, String(method || "GET").toUpperCase(), url, body);
      return json(res, 200, r);               // {status, data}: the same envelope the desktop window receives
    } catch (e) {
      return json(res, 400, { error: String(e.message || e).slice(0, 200) });
    }
  }

  if (u.pathname.startsWith("/media/") && req.method === "GET") {
    if (!mediaPort) return json(res, 503, { error: "pictures not ready" });
    const q = new URLSearchParams(u.search);
    q.set("k", mediaKey);                     // the picture key never leaves this machine
    const up = http.get({ host: "127.0.0.1", port: mediaPort, path: `${u.pathname.slice(6)}?${q}` }, (r) => {
      res.writeHead(r.statusCode || 502, {
        "Content-Type": r.headers["content-type"] || "application/octet-stream",
        "Cache-Control": r.headers["cache-control"] || "no-store",
      });
      r.pipe(res);                            // streams live video (multipart) as it arrives
    });
    up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.on("close", () => up.destroy());
    return;
  }
  json(res, 404, { error: "not found" });
});
server.listen(PORT, HOST, () => log(`listening on http://${HOST}:${PORT}${TOKEN ? " (token required)" : " (no token: set WORKPASS_TOKEN)"}`));
