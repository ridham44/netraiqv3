import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { Vault } from "../src/vault.ts";
import { JPEG, KEY, office, PHOTO, setup } from "./help.ts";

test("passwords are sealed and never shown", () => {
  const t = setup(), id = t.s.cameras.addRecorder({ name: "NVR", host: "192.168.0.200", channels: 3, password: "s3cret&x" });
  assert.equal(JSON.stringify([t.s.cameras.recorders(), t.s.cameras.list()]).includes("s3cret"), false);
  const cam = t.s.cameras.list()[0], src = t.s.cameras.source(cam.id);
  assert.equal(src.password, "s3cret&x");
  assert.match(src.video!, /channel=1&subtype=0$/);
  assert.match(src.sub!, /channel=1&subtype=1$/);
  const raw = Buffer.from(t.c.db.one("select secret from recorders")!.secret);
  assert.equal(raw.includes("s3cret"), false);
  assert.equal(new Vault(Buffer.alloc(32, 8)).open(raw), null);
  t.s.cameras.changeRecorder(id, { name: "NVR 2", password: "" });                       // empty field keeps it
  assert.equal(t.s.cameras.source(cam.id).password, "s3cret&x");
  assert.throws(() => t.s.cameras.add({ kind: "ip", name: "x", video_url: "rtsp://a:geheim@1.2.3.4/x" }), /\{password\}/);
  t.end();
});

test("fewer recorder channels remove cameras, more add them, names stay", () => {
  const t = setup(), id = t.s.cameras.addRecorder({ name: "NVR", host: "10.0.0.2", channels: 4 });
  t.s.cameras.change(t.s.cameras.list()[1].id, { name: "Entry" });
  t.s.cameras.changeRecorder(id, { channels: 2 });
  t.s.cameras.changeRecorder(id, { channels: 3 });
  assert.deepEqual(t.s.cameras.list().map((c) => c.name), ["NVR ch 1", "Entry", "NVR ch 3"]);
  t.end();
});

test("lines outside the picture are refused", () => {
  const t = setup(), o = office(t);
  t.s.cameras.change(o.in, { lines: [{ a: [0.1, 0.5], b: [0.9, 0.5], in: -1, checks: [{ a: [0, 0], b: [1, 1] }] }] });
  assert.equal(t.s.cameras.list().find((c) => c.id === o.in)!.lines[0].in, -1);
  for (const a of [[0.1, 1.2], [null, 0], ["0", 0], [0]]) assert.throws(() => t.s.cameras.change(o.in, { lines: [{ a, b: [0, 0] }] }), /outside/);
  t.end();
});

test("an entry counts once, and a deleted one never comes back", () => {
  const t = setup(), o = office(t), e = { id: "a1", camera_id: o.in, at: "2027-01-01 09:00:00", dir: "in" };
  assert.equal(t.s.passes.add(e), true);
  assert.equal(t.s.passes.add(e), false);
  assert.equal(t.s.passes.counts("2027-01-01").in, 1);
  assert.equal(t.s.passes.remove(["a1", "nothing"]), 1);
  assert.equal(t.s.passes.add(e), false);
  assert.equal(t.s.passes.counts("2027-01-01").in, 0);
  t.end();
});

test("a real entry replaces the 'seen' one of the same person", () => {
  const t = setup(), o = office(t);
  t.s.passes.add({ id: "s", camera_id: o.in, at: "2027-01-01 09:00:00", dir: "seen", track: 4 });
  t.s.passes.add({ id: "s2", camera_id: o.in, at: "2027-01-01 09:00:00", dir: "seen", track: 5 });
  t.s.passes.add({ id: "i", camera_id: o.in, at: "2027-01-01 09:00:20", dir: "in", track: 4 });
  assert.deepEqual(t.s.passes.list({ dir: "seen" }).map((x) => x.id), ["s2"]);
  t.end();
});

test("correcting names and direction keeps a history", () => {
  const t = setup(), o = office(t), a = t.person("Asha"), b = t.person("Bina");
  t.s.passes.add({ id: "x", camera_id: o.in, at: "2027-01-01 09:00:00", dir: "in", staff_id: a });
  t.s.passes.turn("x", "out");
  t.s.passes.turn("x", "out");
  t.s.passes.check("x", { verdict: "named", staff_id: b });
  t.s.passes.check("x", { verdict: "wrong" });
  assert.deepEqual(t.s.passes.history("x").map((h) => [h.what, h.before, h.after]), [["direction", "in", "out"], ["name", "Asha", "Bina"], ["name", "Bina", null]]);
  assert.deepEqual([t.s.passes.counts("2027-01-01").in, t.s.passes.counts("2027-01-01").out], [0, 1]);
  t.end();
});

test("renaming staff renames the past; deleting them keeps the name", () => {
  const t = setup(), o = office(t), a = t.person("Asha");
  t.s.passes.add({ id: "x", camera_id: o.in, at: "2027-01-01 09:00:00", dir: "in", staff_id: a });
  t.s.staff.change(a, { name: "Asha Patel" });
  assert.equal(t.s.passes.list({})[0].name, "Asha Patel");
  const files = t.s.staff.get(a).photos;
  t.s.staff.remove(a);
  assert.equal(t.s.passes.list({})[0].name, "Asha Patel");
  assert.equal(existsSync(path.join(t.c.photos, files[0])), false);
  assert.equal(t.s.passes.search({ text: "patel" }).length, 1);
  assert.equal(t.s.passes.search({ text: "%" }).length, 0);
  t.end();
});

test("staff photos: limits, references apart from training, nothing half saved", () => {
  const t = setup(), a = t.person("Asha"), o = office(t);
  assert.throws(() => t.s.staff.add({ name: "No", photos: [PHOTO] }), /consent/);
  assert.throws(() => t.s.staff.addPhotos(a, [{ jpeg: JPEG }, { face: "faces/gone.jpg" }], "added"), /no longer/);
  assert.throws(() => t.s.staff.addPhotos(a, [{ face: "faces/../../workpass.jpg" }], "added"), /no longer/);
  assert.equal(t.s.staff.get(a).photos.length, 1);
  assert.throws(() => t.s.staff.addPhotos(a, Array(100).fill({ jpeg: JPEG }), "added"), /At most 100/);
  t.s.passes.add({ id: "x", camera_id: o.in, at: "2027-01-01 09:00:00", dir: "in", staff_id: a });
  for (let i = 0; i < 6; i++) t.s.passes.confirm("x", { staff_id: a, faces: Array.from({ length: 4 }, (_, k) => t.face(`f${i}-${k}`)) });
  assert.deepEqual([t.s.staff.get(a).photos.length, t.s.staff.get(a).references.length], [1, 20]);
  assert.throws(() => t.s.staff.removePhoto(a, t.s.staff.get(a).photos[0]), /at least one/);
  t.end();
});

test("self-learning: only sure matches, two a day", () => {
  const t = setup(), a = t.person("Asha"), o = office(t);
  const add = (id: string, score: number, day = "01") => t.s.faces.add({ id, camera_id: o.in, at: `2027-01-${day} 10:00:00`, photos: [t.face(id)], staff_id: a, score, margin: 0.3, seen: 5 });
  add("f1", 0.5); add("f2", 0.8); add("f2", 0.8); add("f3", 0.8); add("f4", 0.8);
  assert.equal(t.s.staff.get(a).photos.length, 3);
  t.end();
});

test("faces of one person are grouped, and removed with their files", () => {
  const t = setup(), o = office(t), v = (a: number, b: number) => [a, b, 0, 0];
  const add = (id: string, vec: number[]) => t.s.faces.add({ id, camera_id: o.in, at: "2027-01-01 10:00:00", photos: [t.face(id)], vec, model: "m", name: null });
  add("a", v(1, 0)); add("b", v(0.9, 0.1)); add("c", v(0, 1));
  const g = t.s.faces.groups();
  assert.deepEqual(g.map((x) => x.records.length).sort(), [1, 2]);
  t.s.faces.remove(g.find((x) => x.records.length === 2)!.records);
  assert.equal(t.s.faces.groups().length, 1);
  assert.equal(existsSync(path.join(t.c.photos, "faces/20270101/a.jpg")), false);
  t.end();
});

test("the screens hear that a PIN was set or removed", () => {
  const t = setup(), heard: string[] = [];
  t.c.listen((e) => heard.push(e.topic));
  t.s.settings.setPin("1234", null);
  t.s.settings.setPin(null, "1234");
  assert.deepEqual(heard, ["settings", "settings"]);
  t.end();
});

test("PIN: five wrong tries, then a minute of rest, everywhere", () => {
  const t = setup();
  t.s.settings.setPin("1234", null);
  assert.equal(t.s.settings.lock(), true);
  for (let i = 0; i < 4; i++) assert.throws(() => t.s.settings.unlock("0"), /Wrong PIN/);
  assert.throws(() => t.s.settings.setPin("9999", "0"), /wrong/);
  assert.throws(() => t.s.settings.unlock("1234"), /Wait a minute/);
  t.clock.now = new Date(t.clock.now.getTime() + 61_000);
  t.s.settings.unlock("1234");
  assert.equal(t.s.settings.locked, false);
  t.end();
});

test("deleting a department frees its cameras", () => {
  const t = setup(), o = office(t);
  assert.throws(() => t.s.departments.add("work24"), /already exists/);
  t.s.departments.remove(o.dept);
  assert.deepEqual(t.s.cameras.list().map((c) => [c.dept_id, c.door]), [[null, null], [null, null]]);
  t.end();
});

test("a failed change leaves nothing behind", () => {
  const t = setup();
  assert.throws(() => t.c.db.tx(() => { t.s.departments.add("A"); throw new Error("x"); }));
  assert.equal(t.s.departments.list().length, 0);
  assert.ok(KEY);
  t.end();
});
