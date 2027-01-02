import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, safeStorage, session, shell, Tray, utilityProcess, type UtilityProcess } from "electron";

/** The Windows app: a window, an icon beside the clock, and the core as a process of its own. All work is done in the core. */
const NAME = "NetraIQ WorkPass 2", OLD = path.join(app.getPath("appData"), "NetraIQ Offline"), trial = app.commandLine.hasSwitch("user-data-dir");       // trial: for tests, leaves Windows alone
app.setName(NAME);
if (!trial) app.setPath("userData", path.join(app.getPath("appData"), NAME));
app.setAppUserModelId("in.hyphenlabs.workpass2");
app.commandLine.appendSwitch("ignore-connections-limit", "127.0.0.1");                        // live pictures keep a connection each
const HOME = app.getPath("userData"), LOGS = path.join(HOME, "logs"), LOG = path.join(LOGS, "workpass.log"), HERE = import.meta.dirname, PARTS = process.resourcesPath, PYTHON = path.join(PARTS, "python", "python.exe"), ICON = path.join(HERE, "icon.ico");
fs.mkdirSync(LOGS, { recursive: true });

function log(x: unknown) {
  try {
    if ((fs.statSync(LOG, { throwIfNoEntry: false })?.size ?? 0) > 5e6) fs.renameSync(LOG, path.join(LOGS, "workpass-before.log"));
    const d = new Date(), at = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace("T", " ");
    fs.appendFileSync(LOG, `${at} ${x instanceof Error ? x.stack : x}\n`);
  } catch { /* a full disk must not stop the counting */ }
}

// ---- words of this part
type Words = { open: string; quit: string; pause: string; watch: string; hint: string; tip: string; lost: (c: string) => string; back: (c: string) => string; failed: string };
const EN: Words = { open: "Open WorkPass", quit: "Quit (stops counting)", pause: "Pause the cameras", watch: "Start watching the cameras", hint: "WorkPass goes on counting. You find it here, beside the clock.", tip: "NetraIQ WorkPass", lost: (c) => `${c}: no picture. Nobody is counted there.`, back: (c) => `${c}: the picture is back.`, failed: "WorkPass could not start" };
const GU: Words = { open: "WorkPass ખોલો", quit: "બંધ કરો (ગણતરી અટકશે)", pause: "કેમેરા અટકાવો", watch: "કેમેરા જોવાનું શરૂ કરો", hint: "WorkPass ગણતરી ચાલુ રાખે છે. તે અહીં ઘડિયાળ પાસે મળશે.", tip: "NetraIQ WorkPass", lost: (c) => `${c}: ચિત્ર નથી. ત્યાં ગણતરી થતી નથી.`, back: (c) => `${c}: ચિત્ર પાછું આવ્યું.`, failed: "WorkPass શરૂ થઈ શક્યું નહીં" };
let settings = { language: "en", tray: true, watching: true };
const w = () => (settings.language === "gu" ? GU : EN);

/** The key for the camera passwords, itself locked by Windows for this user. */
function key(): string {
  const f = path.join(HOME, "key.bin");
  if (fs.existsSync(f)) {
    try { const k = safeStorage.decryptString(fs.readFileSync(f)); if (/^[0-9a-f]{64}$/.test(k)) return k; } catch { /* below */ }
    log("the saved key belongs to another Windows user or PC: camera passwords must be typed again");
    fs.renameSync(f, path.join(HOME, `key-${Date.now()}.bin`));
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows cannot protect the camera passwords for this user.");
  const k = randomBytes(32).toString("hex");
  fs.writeFileSync(f, safeStorage.encryptString(k));
  return k;
}

// ---- the core
let core: UtilityProcess | null = null, at: { port: number; token: string } | null = null, quitting = false, fails = 0, count = 0, win: BrowserWindow | null = null, tray: Tray | null = null;
const waits = new Map<number, (m: { ok?: unknown; error?: string }) => void>();
const ask = (m: object) => new Promise<{ ok?: any; error?: string }>((done) => { if (!core) return done({ error: "WorkPass is starting. Try again in a moment." }); const id = ++count; waits.set(id, done); core.postMessage({ ...m, id }); });
function startCore() {
  const started = Date.now(), p = core = utilityProcess.fork(path.join(HERE, "core.mjs"), [], { serviceName: "WorkPass core", stdio: "pipe" });
  for (const s of [p.stdout, p.stderr]) s?.on("data", (d) => /ExperimentalWarning|trace-warnings/.test(String(d)) || log(String(d).trim()));
  p.on("message", (m) => {
    if (m.log) log(m.log);
    if (m.failed) { dialog.showErrorBox(w().failed, m.failed); if (/newer version/.test(m.failed)) { quitting = true; app.quit(); } }
    if (m.settings) { settings = m.settings; menu(); }
    if (m.ready) { at = m.ready; log(`core ready on 127.0.0.1:${at!.port}`); void load(); }
    if (m.alert) note(m.alert.lost ? w().lost(m.alert.camera) : w().back(m.alert.camera));
    if (m.id) { waits.get(m.id)?.(m); waits.delete(m.id); }
  });
  p.on("exit", (code) => {
    if (core !== p) return;
    core = null; at = null;
    waits.forEach((f) => f({ error: "Something went wrong." })); waits.clear();
    if (quitting) return;
    fails = Date.now() - started > 60_000 || code === 0 ? 0 : fails + 1;
    log(`core ended (${code})`);
    setTimeout(startCore, code === 0 ? 0 : Math.min(30_000, 1000 * 2 ** fails));
  });
  p.postMessage({ start: { dir: path.join(HOME, "data"), key: key(), screens: path.join(HERE, "screens"),
    launch: { command: PYTHON, args: ["-B", path.join(PARTS, "vision", "service.py")], models: path.join(PARTS, "models"), cache: path.join(HOME, "ai-cache") } } });
}
const put = (b: object) => fetch(`http://127.0.0.1:${at!.port}/api/settings`, { method: "PATCH", headers: { authorization: `Bearer ${at!.token}` }, body: JSON.stringify(b) }).catch(log);

// ---- window, tray
const load = async () => { try { if (win && at) await win.loadURL(`http://127.0.0.1:${at.port}/#k=${at.token}`); } catch (e) { log(e); } };
const home = (url: string) => !!at && url.startsWith(`http://127.0.0.1:${at.port}/`);
function open() {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return; }
  win = new BrowserWindow({ width: 1360, height: 860, minWidth: 760, minHeight: 560, show: false, title: "NetraIQ WorkPass", icon: ICON, autoHideMenuBar: true, backgroundColor: "#eff3f2",
    webPreferences: { preload: path.join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, additionalArguments: [`--workpass=${app.getVersion()}`] } });
  win.once("ready-to-show", () => win?.show());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e, url) => { if (!home(url)) e.preventDefault(); });
  win.webContents.on("render-process-gone", (_e, d) => { log(`window ended: ${d.reason}`); if (!quitting) void load(); });
  win.on("close", () => { if (!quitting && settings.tray) hint(); });                         // closing really closes it: no memory is used for a window nobody sees
  win.on("closed", () => { win = null; });
  win.on("session-end", () => { quitting = true; void ask({ do: "stop" }); });
  void load();
}
function hint() { const f = path.join(HOME, "tray-told"); if (fs.existsSync(f)) return; try { fs.writeFileSync(f, ""); } catch { /* told once more next time */ } note(w().hint); }
function note(body: string) { if (!Notification.isSupported()) return; const n = new Notification({ title: "NetraIQ WorkPass", body, icon: ICON }); n.on("click", open); n.show(); }
function menu() {
  if (!tray) return;
  tray.setToolTip(w().tip);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: w().open, click: open }, { label: settings.watching ? w().pause : w().watch, click: () => { if (at) void put({ watching: !settings.watching }); } }, { type: "separator" }, { label: w().quit, click: () => { quitting = true; app.quit(); } }]));
}

// ---- what the screens may ask for (see Host in screens/src/api.ts)
const running = () => new Promise<boolean>((ok) => execFile("tasklist", ["/FI", "IMAGENAME eq NetraIQ Offline.exe", "/NH"], { windowsHide: true }, (_e, out) => ok(/NetraIQ Offline/i.test(String(out)))));
/** The key with which the first WorkPass locked its passwords. Windows opens it for the same user only; it is never stored or logged. */
function oldKey(): Promise<string | undefined> {
  return new Promise((ok) => {
    let sealed: Buffer;
    try { sealed = Buffer.from(JSON.parse(fs.readFileSync(path.join(OLD, "Local State"), "utf8")).os_crypt.encrypted_key, "base64").subarray(5); } catch { return ok(undefined); }
    const code = "import sys,ctypes as c;from ctypes import wintypes as t\nclass B(c.Structure):_fields_=[('n',t.DWORD),('p',c.POINTER(c.c_char))]\nd=sys.stdin.buffer.read();i=B(len(d),c.cast(c.create_string_buffer(d,len(d)),c.POINTER(c.c_char)));o=B()\nif c.windll.crypt32.CryptUnprotectData(c.byref(i),None,None,None,None,1,c.byref(o)):sys.stdout.write(c.string_at(o.p,o.n).hex())";
    const p = execFile(PYTHON, ["-c", code], { windowsHide: true, timeout: 20_000 }, (e, out) => ok(!e && /^[0-9a-f]{64}$/.test(out) ? out : undefined));
    p.stdin!.on("error", () => { /* it ended early; answered above */ }).end(sealed);
  });
}
const START = ["--hidden"];
const jobs: Record<string, (a?: any) => unknown> = {
  chooseFolder: async (title) => (await dialog.showOpenDialog(win!, { title: String(title), properties: ["openDirectory", "createDirectory"] })).filePaths[0] ?? null,
  oldData: async () => ({ there: fs.existsSync(path.join(OLD, "netraiq.db")), running: await running() }),
  importOld: async () => { if (await running()) await put({ watching: false }); return ask({ do: "import", from: OLD, key: await oldKey() }); },
  restore: (from) => ask({ do: "restore", from: String(from) }),
  autostart: (on) => { if (typeof on === "boolean" && !trial) app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, args: START, name: NAME }); return app.getLoginItemSettings().launchItems.some((i) => i.name === NAME && i.enabled); },
  openFolder: (which) => { void shell.openPath(which === "logs" ? LOGS : path.join(HOME, "data")); },
};

const bye = process.argv.includes("--quit");                                                  // from the installer: the running app stops in good order
if (!app.requestSingleInstanceLock() || bye) app.exit();
else {
  app.on("second-instance", (_e, args) => { if (args.includes("--quit")) { quitting = true; app.quit(); } else open(); });
  app.on("window-all-closed", () => { if (!settings.tray) { quitting = true; app.quit(); } });
  let stopped = false;
  app.on("before-quit", (e) => {
    quitting = true;
    if (stopped) return;
    e.preventDefault();
    win?.hide();
    const late = new Promise((ok) => setTimeout(ok, 12_000));
    void Promise.race([core ? ask({ do: "stop" }) : null, late]).finally(() => { stopped = true; log("stopped"); tray?.destroy(); app.quit(); });
  });
  void app.whenReady().then(() => {
    log(`${NAME} ${app.getVersion()} started`);
    Menu.setApplicationMenu(null);
    const s = session.defaultSession;
    s.setPermissionRequestHandler((_w, _p, ok) => ok(false));
    s.webRequest.onBeforeRequest((d, go) => go({ cancel: !(home(d.url) || /^(data|blob|devtools):/.test(d.url)) }));                            // nothing from the internet, ever
    ipcMain.handle("workpass", (e, what: string, a: unknown) => { if (!home(e.senderFrame?.url ?? "") || !Object.hasOwn(jobs, what)) throw new Error("no access"); return jobs[what](a); });
    const first = !fs.existsSync(path.join(HOME, "key.bin"));
    if (first && !trial) jobs.autostart(true);
    try { startCore(); } catch (e) { log(e); dialog.showErrorBox(w().failed, (e as Error).message); stopped = true; app.quit(); return; }
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.on("click", open);
    menu();
    if (!process.argv.includes("--hidden")) open();
  });
}
process.on("uncaughtException", log).on("unhandledRejection", log);
