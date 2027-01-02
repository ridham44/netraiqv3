import { createDecipheriv, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { restore } from "./backup.ts";
import { Context } from "./context.ts";
import { importOld } from "./import-old.ts";
import { serve, services } from "./server.ts";
import { tidy } from "./tidy.ts";
import { fail, UserError } from "./util.ts";
import { Vision, type Launch } from "./vision.ts";

/** The core as its own process. The Windows app (or a small starter on another system) talks to it in messages:
 *  first {start}, later {id, do: "import" | "restore" | "stop", ...}. Answers: {ready}, {id, ok | error}, {log}, {alert}, {settings}. */
export interface Start { dir: string; key: string; screens?: string; launch?: Launch; port?: number; host?: string; token?: string }
type Port = { on: (e: "message", f: (m: any) => void) => void; postMessage?: (m: unknown) => void };

const electron = (process as unknown as { parentPort?: Port }).parentPort;
const say = (m: object) => { if (electron) electron.postMessage!(m); else process.send?.(m); };
const log = (x: unknown) => say({ log: x instanceof Error ? x.stack ?? x.message : String(x) });

/** Opens passwords as the first WorkPass saved them; key: from its "Local State", opened by the host for this Windows user. */
function opener(key: Buffer) {
  return (b: Uint8Array) => {
    try {
      const x = Buffer.from(b), d = createDecipheriv("aes-256-gcm", key, x.subarray(3, 15));
      if (x.subarray(0, 3).toString() !== "v10") return null;
      d.setAuthTag(x.subarray(-16));
      return Buffer.concat([d.update(x.subarray(15, -16)), d.final()]).toString("utf8");
    } catch { return null; }
  };
}

async function run(o: Start) {
  const c = new Context(o.dir, Buffer.from(o.key, "hex")), s = services(c), vision = o.launch ? new Vision(c, s, o.launch, log) : null, token = o.token ?? randomBytes(24).toString("hex");
  const web = await serve(c, s, token, { port: o.port, host: o.host, log, vision, screens: o.screens });
  c.listen((e: any) => {
    if (e.topic === "health" && e.camera_id) say({ alert: { camera: e.camera, lost: e.alert } });
    if (e.topic === "settings") say({ settings: s.settings.all });
  });
  vision?.start();
  const clean = () => { try { const n = tidy(c, s); if (n.faces || n.entries) log(`old photos removed: ${n.faces} faces, ${n.entries} entries`); } catch (e) { log(e); } };
  const first = setTimeout(clean, 120_000), daily = setInterval(clean, 6 * 3_600_000);
  say({ ready: { port: web.port, token }, settings: s.settings.all });

  let closing: Promise<void> | null = null;
  const close = () => (closing ??= (async () => { clearTimeout(first); clearInterval(daily); await vision?.stop(); await web.close(); c.close(); })());
  const open = () => { if (s.settings.locked) fail("locked", 423); };
  const jobs: Record<string, (m: any) => unknown> = {
    import: (m) => {
      open();
      const n = importOld(c, String(m.from), m.key ? opener(Buffer.from(m.key, "hex")) : undefined);
      for (const t of ["cameras", "staff", "departments", "passes", "faces", "settings"] as const) c.changed(t);
      return n;
    },
    /** Ends this process: the host starts it again on the restored data. */
    restore: async (m) => {
      open();
      if (!existsSync(path.join(String(m.from), "backup.json"))) fail("That folder is not a complete WorkPass backup.");
      await close();
      return restore(o.dir, String(m.from));
    },
    stop: close,
  };
  return async (m: any) => {
    const job = jobs[m.do];
    if (!job) return;
    try { const ok = await job(m); say({ id: m.id, ok: ok ?? true }); } catch (e) { if (!(e instanceof UserError)) log(e); say({ id: m.id, error: e instanceof Error ? e.message : String(e) }); }
    if (closing) setTimeout(() => process.exit(0), 50);
  };
}

let started: Promise<(m: any) => Promise<void>> | null = null;
const hear = (m: any) => {
  if (m.start) { if (!started) { started = run(m.start); started.catch((e) => { say({ failed: e instanceof Error ? e.message : String(e) }); log(e); setTimeout(() => process.exit(1), 50); }); } }
  else void started?.then((f) => f(m)).catch(() => { /* told above */ });
};
if (electron) electron.on("message", (e) => hear(e.data)); else process.on("message", hear);
process.on("disconnect", () => hear({ do: "stop" }));       // the host is gone: nobody would ever end this process
process.on("uncaughtException", (e) => log(e)).on("unhandledRejection", (e) => log(e));
