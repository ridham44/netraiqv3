import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Context } from "../src/context.ts";
import { makeBackup, restore } from "../src/backup.ts";
import { serve, services } from "../src/server.ts";
import { Vision, withPassword } from "../src/vision.ts";
import { KEY, office, setup } from "./help.ts";

const until = async (ok: () => unknown, what: string) => { for (let i = 0; i < 200; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail(what); };
function start(now?: string) {
  const t = setup(now), log: string[] = [], told: any[] = [];
  t.c.listen((e) => told.push(e));
  const v = new Vision(t.c, t.s, { command: process.execPath, args: ["--no-warnings", path.join(import.meta.dirname, "fake-vision.ts")], models: "m", cache: path.join(t.c.photos, "..", "ai-cache") }, (l) => log.push(l));
  return { ...t, v, log, told, sets: () => log.filter((l) => l.startsWith("set ")).map((l) => JSON.parse(l.slice(4))) };
}

test("an address gets its password, and only once", () => {
  assert.equal(withPassword("rtsp://admin:{password}@h/x", "admin", "a@b/c"), "rtsp://admin:a%40b%2Fc@h/x");
  assert.equal(withPassword("rtsp://h:554/x?a=b@c", "joe", "p w"), "rtsp://joe:p%20w@h:554/x?a=b@c");
  assert.equal(withPassword("rtsp://u:{password}@h/x", null, null), "rtsp://u:@h/x");
  assert.equal(withPassword("rtsp://h/x", null, null), "rtsp://h/x");
});

test("the service gets cameras and staff, and its entries, drops and alerts are stored", async () => {
  const t = start(new Date().toISOString()), rec = t.s.cameras.addRecorder({ name: "NVR", brand: "dahua", host: "10.0.0.9", password: "geheim", channels: 1 });
  const o = office(t), ch = t.s.cameras.list().find((c) => c.recorder_id === rec)!;
  t.person("Asha");
  t.v.start();
  await until(() => t.s.passes.list({ day: "2027-01-01" }).length && t.v.health().running, "entry");
  const first = t.sets()[0], nvr = first.cameras.find((c: any) => c.id === ch.id);
  assert.deepEqual([nvr.url, nvr.sub, nvr.ai], ["rtsp://admin:geheim@10.0.0.9:554/cam/realmonitor?channel=1&subtype=0", "rtsp://admin:geheim@10.0.0.9:554/cam/realmonitor?channel=1&subtype=1", false]);
  assert.equal(first.cameras.find((c: any) => c.id === o.in).url, "0");
  assert.ok(first.staff[0].name === "Asha" && existsSync(first.staff[0].photos[0]));
  await until(() => t.v.events(o.in).length === 2, "events");
  assert.deepEqual(t.v.events(o.in).map((e) => [e.what, e.seconds, e.reason]), [["sub", 40.2, null], ["lost", null, "the stream ended"]]);
  const h = t.v.health().cameras.find((c) => c.id === o.in)!;
  assert.deepEqual([h.stream, h.alert], ["sub", false]);
  // without a picture for longer than allowed
  t.clock.now = new Date(Date.now() + 200_000);
  t.s.cameras.change(ch.id, { name: "Hall" });
  await until(() => t.told.some((e) => e.alert === true && e.camera_id === o.in), "alert");
  assert.equal(t.sets().at(-1).staff, undefined);                       // only the cameras had changed
  assert.ok(!JSON.stringify([t.v.health(), t.told]).includes("geheim"));
  await t.v.stop();
  assert.ok(t.log.includes("stopping"));
  t.end();
});

test("it is started again when it ends by itself", async () => {
  const t = start(), id = t.s.cameras.add({ kind: "webcam", name: "bad", device: 9 });
  t.v.start();
  await until(() => t.log.some((l) => l.includes("ended (3), again in 2 s")), "ended");
  await assert.rejects(t.v.still(id), /starting/);
  t.s.cameras.change(id, { device: 1 });
  await until(() => t.v.health().running, "running again");
  await t.v.stop();
  t.end();
});

test("stills and live pictures through HTTP", async () => {
  const t = start(), o = office(t), srv = await serve(t.c, t.s, "tok", { vision: t.v }), base = `http://127.0.0.1:${srv.port}`;
  t.v.start();
  const s = await fetch(`${base}/still/${o.in}?k=tok`);
  assert.deepEqual([s.status, (await s.arrayBuffer()).byteLength], [200, 10]);
  assert.equal((await fetch(`${base}/still/cam-none?k=tok`)).status, 404);
  const ac = new AbortController(), r = await fetch(`${base}/live/${o.in}?k=tok`, { signal: ac.signal }), rd = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  assert.match((await rd.read()).value!, /content-length: 7\r\n\r\npicture/);
  ac.abort();
  const health = await (await fetch(`${base}/api/health?k=tok`)).json() as any;
  assert.equal(health.chip, "test");
  await srv.close(); await t.v.stop(); t.end();
});

test("backup and restore; the data before it is kept", async () => {
  const t = setup(), to = mkdtempSync(path.join(tmpdir(), "workpass-b-")), id = t.person("Asha");
  const from = await makeBackup(t.c, to);
  t.s.staff.remove(id);
  await assert.rejects(makeBackup(t.c, path.join(to, "none")), /does not exist/);
  t.c.close();
  assert.throws(() => restore(t.dir, to), /not a complete/);
  const old = restore(t.dir, from), c = new Context(t.dir, KEY), s = services(c), p = s.staff.list();
  assert.ok(p[0].name === "Asha" && existsSync(c.photo(p[0].photos[0])!));
  c.close();
  const o = new Context(old, KEY); assert.equal(services(o).staff.list().length, 0); o.close();
  writeFileSync(path.join(from, "workpass.db"), "broken");
  assert.throws(() => restore(t.dir, from));
  const again = new Context(t.dir, KEY); assert.equal(services(again).staff.list().length, 1); again.close();
  rmSync(to, { recursive: true }); rmSync(t.dir, { recursive: true });
});
