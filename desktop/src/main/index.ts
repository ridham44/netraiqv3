// NetraIQ Offline: one double-click starts the backend (this process), the camera AI (Python engines, one per AI
// camera) and the window. Closing the window stops everything (or keeps running in the tray, if set in Setup).
import { BrowserWindow, Menu, Tray, app, ipcMain, nativeImage, session, shell } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import { handle, lockAtStart, writeStaffIndex } from "./api";
import { db, getSettings, openDb, closeDb } from "./db";
import { engines } from "./engine";
import { errText, fileLog } from "./log";
import { MEDIA_TOKEN, startMedia, stopLives } from "./media";
import { CROSS_DIR, DESKTOP, FACES_DIR, LOGS, SLOTS } from "./paths";
import { today } from "./api";
import { cams } from "./cameras";

const log = fileLog("app", path.join(LOGS, "app.log"));
let win: BrowserWindow | null = null, tray: Tray | null = null, quitting = false;

const primary = app.requestSingleInstanceLock();      // a second launch only brings the open window to front
if (!primary) app.quit();
// the development self-test paints offscreen; software drawing avoids GPU hangs there
if (!app.isPackaged && process.env.NETRAIQ_SELFTEST) app.disableHardwareAcceleration();
app.on("second-instance", () => { if (win) { win.show(); if (win.isMinimized()) win.restore(); win.focus(); } });

const icon = () => nativeImage.createFromPath(path.join(app.isPackaged ? process.resourcesPath : path.join(DESKTOP, "build"), "icon.png"));

function createWindow(port: number) {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 1000, minHeight: 650, title: "NetraIQ Offline", icon: icon(), show: false,
    autoHideMenuBar: true, backgroundColor: "#f6f4fa",
    webPreferences: { preload: path.join(__dirname, "..", "preload", "index.js"), contextIsolation: true, nodeIntegration: false,
      sandbox: true, webSecurity: true, spellcheck: false, backgroundThrottling: false },
  });
  Menu.setApplicationMenu(null);
  win.webContents.on("will-navigate", (e) => e.preventDefault());                      // never leave the app's own page
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const page = !app.isPackaged ? process.env.NETRAIQ_PAGE : undefined;           // development: open on this page
  win.loadFile(path.join(DESKTOP, "dist", "renderer", "index.html"), { query: { mp: String(port), mk: MEDIA_TOKEN }, ...(page ? { hash: `/${page}` } : {}) });
  win.once("ready-to-show", () => win?.show());
  setTimeout(() => { if (win && !win.isVisible()) win.show(); }, 4000);              // never stay invisible
  win.webContents.on("did-fail-load", (_e, code, desc, url) => log.error(`page did not load: ${code} ${desc} ${url}`));
  win.webContents.on("console-message", (e) => { if ((e as any).level === "error") log.warn(`page: ${(e as any).message}`); });
  win.webContents.on("render-process-gone", (_e, d) => log.error(`page crashed: ${d.reason}`));
  // development self-test: NETRAIQ_SELFTEST=<folder> saves a picture of each page there (never in the installed app)
  const shots = !app.isPackaged ? process.env.NETRAIQ_SELFTEST : undefined;
  if (shots) win.webContents.once("did-finish-load", () => void selfTest(shots, port).catch((e) => log.error(`self-test failed: ${errText(e)}`)));
  win.on("close", (e) => {
    if (!quitting && getSettings().keep_in_tray) { e.preventDefault(); win?.hide(); }
  });
  win.on("closed", () => { win = null; });
}

/** Development only: renders each page in a hidden offscreen window (paints even when covered) and saves a PNG. */
async function selfTest(dir: string, port: number) {
  fs.mkdirSync(dir, { recursive: true });
  const w = new BrowserWindow({ width: 1500, height: 1000, show: false, webPreferences: { offscreen: true,
    preload: path.join(__dirname, "..", "preload", "index.js"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  await w.loadFile(path.join(DESKTOP, "dist", "renderer", "index.html"), { query: { mp: String(port), mk: MEDIA_TOKEN } });
  const wait = Number(process.env.NETRAIQ_SELFTEST_WAIT ?? 6000);
  for (const p of (process.env.NETRAIQ_SELFTEST_PAGES ?? "cameras,live,staff,setup").split(",")) {
    await w.webContents.executeJavaScript(`location.hash = "/${p}"`);
    await new Promise((r) => setTimeout(r, wait));
    fs.writeFileSync(path.join(dir, `${p}.png`), (await w.webContents.capturePage()).toPNG());
  }
  w.destroy();
  log.info(`self-test pictures saved in ${dir}`);
}

function setupTray() {
  tray = new Tray(icon().resize({ width: 16, height: 16 }));
  tray.setToolTip("NetraIQ Offline: cameras are being analysed");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open NetraIQ Offline", click: () => { win?.show(); win?.focus(); } },
    { type: "separator" },
    { label: "Quit (stop the camera AI)", click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on("double-click", () => { win?.show(); win?.focus(); });
}

/** Once a day: finished days -> daily_summaries (kept forever), old samples and camera face photos deleted. */
function housekeeping() {
  try {
    const s = getSettings();
    const ins = db.prepare(`insert or replace into daily_summaries (day, camera_id, samples, people_avg, peak, person_samples, working, sitting,
      standing, phone, eating, talking) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const first = (db.prepare("select min(t) t from samples").get() as { t: number | null }).t;
    if (first) {
      const d = new Date(first * 1000); d.setHours(12, 0, 0, 0);
      const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
      for (; d < todayStart; d.setDate(d.getDate() + 1)) {
        const day = d.toLocaleDateString("en-CA");
        for (const c of cams()) {
          if (db.prepare("select 1 from daily_summaries where day = ? and camera_id = ?").get(day, c.id)) continue;
          const t = today(c.id, d);
          if (t.samples) ins.run(day, c.id, t.samples, t.people_avg, t.peak, t.person_samples, t.raw.working, t.raw.sitting, t.raw.standing, t.raw.phone, t.raw.eating, t.raw.talking);
        }
      }
    }
    const cut = Math.floor(Date.now() / 1000) - s.retention_days * 86400;
    const n = db.prepare("delete from samples where t < ?").run(cut).changes;
    const faceCut = Date.now() / 1000 - 14 * 86400;
    db.prepare("delete from face_sightings where ts < ?").run(faceCut);
    for (const day of fs.readdirSync(FACES_DIR)) {
      const t = Date.parse(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`) / 1000;
      if (t && t < faceCut) fs.rmSync(path.join(FACES_DIR, day), { recursive: true, force: true });
    }
    // people counter pictures: kept as long as the samples (the counts themselves are kept)
    const crossCut = new Date(Date.now() - s.retention_days * 86_400_000).toLocaleDateString("en-CA");
    db.prepare("update crossings set photo = null, frame = null where day < ? and photo is not null").run(crossCut);
    for (const day of fs.readdirSync(CROSS_DIR)) if (/^\d{8}$/.test(day) && day < crossCut.replace(/-/g, "")) fs.rmSync(path.join(CROSS_DIR, day), { recursive: true, force: true });
    for (const id of fs.readdirSync(SLOTS)) {                         // the engines' own log / photo folders
      for (const sub of ["logs", "faces", "alerts"]) {
        const dir = path.join(SLOTS, id, sub);
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (fs.statSync(p).mtimeMs < faceCut * 1000) fs.rmSync(p, { recursive: true, force: true }); }
      }
    }
    if (n) log.info(`housekeeping: ${n} old samples deleted`);
  } catch (e) { log.warn(`housekeeping: ${errText(e)}`); }
}

async function shutdown() {
  log.info("stopping: camera AI and live views");
  stopLives();
  await engines.stopAll();
  closeDb();
}

app.whenReady().then(async () => {
  if (!primary) return;
  // no remote content: every request from the window must be the app's own files or the local picture server
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => {
    const ok = d.url.startsWith("file://") || d.url.startsWith("devtools://") || d.url.startsWith("data:") || d.url.startsWith("blob:")
      || /^http:\/\/127\.0\.0\.1:\d+\//.test(d.url);
    cb({ cancel: !ok });
  });
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  openDb();
  lockAtStart();
  writeStaffIndex();
  ipcMain.handle("api", (_e, method: string, url: string, body: unknown) => handle(String(method), String(url), body));
  ipcMain.handle("open-folder", (_e, which: string) => { if (which === "logs") void shell.openPath(LOGS); });
  const port = await startMedia();
  engines.start();
  createWindow(port);
  setupTray();
  housekeeping();
  setInterval(housekeeping, 3600_000).unref();
  log.info(`NetraIQ Offline ${app.getVersion()} started (pictures on 127.0.0.1:${port})`);
});

app.on("window-all-closed", () => { if (!getSettings().keep_in_tray) { quitting = true; app.quit(); } });
let stopped = false;
app.on("before-quit", (e) => {
  quitting = true;
  if (stopped) return;
  e.preventDefault();
  shutdown().finally(() => { stopped = true; app.quit(); });
});
