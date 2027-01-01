import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Context } from "../src/context.ts";
import { services } from "../src/server.ts";

export const KEY = Buffer.alloc(32, 7);
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(200, 1)]);
export const PHOTO = `data:image/jpeg;base64,${JPEG.toString("base64")}`;

export function setup(now = "2027-01-01T12:00:00") {
  const dir = mkdtempSync(path.join(tmpdir(), "workpass-")), clock = { now: new Date(now) }, c = new Context(dir, KEY, () => clock.now), s = services(c);
  const face = (name: string) => { const f = `faces/20270101/${name}.jpg`; mkdirSync(path.dirname(path.join(c.photos, f)), { recursive: true }); writeFileSync(path.join(c.photos, f), JPEG); return f; };
  const person = (name: string) => s.staff.add({ name, consent: true, photos: [PHOTO] }).id;
  return { dir, c, s, clock, face, person, end: () => { c.close(); rmSync(dir, { recursive: true, force: true }); } };
}
/** A department with an In and an Out camera. */
export function office(t: ReturnType<typeof setup>, name = "Work24") {
  const dept = t.s.departments.add(name), cam = (door: string) => {
    const id = t.s.cameras.add({ kind: "webcam", name: `${name} ${door}`, device: 0 });
    t.s.cameras.change(id, { dept_id: dept, door, ai: true });
    return id;
  };
  return { dept, in: cam("in"), out: cam("out") };
}
