import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createCipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { tidy } from "../src/tidy.ts";
import { JPEG, office, setup } from "./help.ts";

const MAIN = path.join(import.meta.dirname, "../src/main.ts");
function core(dir: string, screens = "") {
  const p = fork(MAIN, [], { execArgv: ["--no-warnings"], stdio: "inherit" }), waits: [(m: any) => boolean, (m: any) => void][] = [];
  p.on("message", (m) => { for (const w of waits.slice()) if (w[0](m)) { waits.splice(waits.indexOf(w), 1); w[1](m); } });
  const until = (f: (m: any) => boolean) => new Promise<any>((ok) => waits.push([f, ok]));
  let n = 0;
  const ready = until((m) => m.ready || m.failed);
  p.send({ start: { dir, key: "07".repeat(32), screens } });
  return { ready, p, ended: new Promise<number | null>((ok) => p.once("exit", ok)), ask: (m: object) => { const id = ++n, a = until((x) => x.id === id); p.send({ ...m, id }); return a; } };
}
const get = async (r: any, url: string, method = "GET", body?: object) => (await fetch(`http://127.0.0.1:${r.ready.port}${url}`, { method, headers: { authorization: `Bearer ${r.ready.token}` }, body: body && JSON.stringify(body) })).json() as any;

test("the core as its own process: screens, import with the old password, backup, restore", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "workpass-main-")), old = path.join(dir, "old"), web = path.join(dir, "web"), key = randomBytes(32);
  mkdirSync(old); mkdirSync(web); writeFileSync(path.join(web, "index.html"), "<p>hi"); writeFileSync(path.join(dir, "secret.html"), "no");
  const db = new DatabaseSync(path.join(old, "netraiq.db")), iv = randomBytes(12), x = createCipheriv("aes-256-gcm", key, iv), body = Buffer.concat([x.update("old-pass"), x.final()]);
  db.exec("create table hubs (id text, name text, brand text, host text, https int, http_port int, rtsp_port int, username text, password_enc blob, channels int, rtsp_template text, snapshot_template text, created_at text)");
  db.prepare("insert into hubs values ('h', 'NVR', 'dahua', '10.0.0.2', 0, 80, 554, 'admin', ?, 1, null, null, '2026-12-01 10:00:00')").run(Buffer.concat([Buffer.from("v10"), iv, body, x.getAuthTag()]));
  db.close();
  let c = core(path.join(dir, "data"), web), r = await c.ready;
  const page = await fetch(`http://127.0.0.1:${r.ready.port}/`);
  assert.deepEqual([page.status, await page.text()], [200, "<p>hi"]);
  for (const u of ["/..%2Fsecret.html", "/nothing.js"]) assert.equal((await fetch(`http://127.0.0.1:${r.ready.port}${u}`)).status, 404, u);
  assert.equal((await fetch(`http://127.0.0.1:${r.ready.port}/api/staff`)).status, 401);
  const done = await c.ask({ do: "import", from: old, key: key.toString("hex") });
  assert.deepEqual([done.ok.recorders, done.ok.passwords_missing], [1, 0]);
  assert.match((await c.ask({ do: "import", from: old })).error, /empty/);
  const { folder } = await get(r, "/api/backup", "POST", { folder: dir });
  await get(r, "/api/departments", "POST", { name: "Later" });
  assert.match((await c.ask({ do: "restore", from: old })).error, /not a complete/);           // and it goes on working
  assert.equal((await get(r, "/api/departments")).length, 1);
  assert.ok((await c.ask({ do: "restore", from: folder })).ok);
  assert.equal(await c.ended, 0);
  c = core(path.join(dir, "data")); r = await c.ready;
  assert.equal((await get(r, "/api/departments")).length, 0);
  assert.equal((await get(r, "/api/cameras")).recorders[0].has_password, true);
  c.p.disconnect();                                                    // the window app was ended by force
  assert.equal(await c.ended, 0);
  rmSync(dir, { recursive: true, force: true });
});

test("old photos go, counts stay", () => {
  const t = setup("2027-01-20T12:00:00"), o = office(t), file = (f: string) => { const p = path.join(t.c.photos, f); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, JPEG); return f; };
  for (const d of ["2027-01-02", "2027-01-19"]) {
    t.s.passes.add({ id: d, camera_id: o.in, at: `${d} 09:00:00`, dir: "in", track: 5, photo: file(`passes/${d}.jpg`), scene: file(`passes/${d}_f.jpg`) });
    t.s.faces.add({ id: `f${d}`, camera_id: o.in, at: `${d} 09:00:02`, track: 5, photos: [t.face(d)], name: "Asha" });
  }
  assert.deepEqual(t.s.passes.faces("2027-01-19"), { photos: ["faces/20270101/2027-01-19.jpg"], guess: "Asha" });
  assert.deepEqual(t.s.passes.perCamera("2027-01-02"), { [o.in]: { in: 1, out: 0, last: "2027-01-02 09:00:00" } });
  assert.deepEqual(tidy(t.c, t.s), { faces: 1, entries: 0 });          // entry photos are kept for ever unless asked
  t.s.settings.change({ keep_photos_days: 7 });
  assert.deepEqual(tidy(t.c, t.s), { faces: 0, entries: 1 });
  assert.deepEqual([existsSync(path.join(t.c.photos, "passes/2027-01-02.jpg")), existsSync(path.join(t.c.photos, "passes/2027-01-19_f.jpg"))], [false, true]);
  assert.equal(t.s.passes.list({ day: "2027-01-02" }).length, 1);
  t.end();
});
