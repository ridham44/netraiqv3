import { copyFileSync, existsSync, writeFileSync } from "node:fs";
import type { Context } from "./context.ts";
import { fail, newId, text, timeOf, type Body } from "./util.ts";

export const MAX_PHOTOS = 100;                    // training photos per person
export const MAX_CONFIRMED = 20;                  // "Yes, correct (don't train)": only for matching, oldest dropped
/** added: by the user, uploaded or chosen from the camera faces. */
type Source = "added" | "learned" | "confirmed";

export function jpeg(v: unknown): Buffer {
  const m = typeof v === "string" ? /^(?:data:image\/jpeg;base64,)?([A-Za-z0-9+/]+=*)$/.exec(v) : null, b = Buffer.from(m?.[1] ?? "", "base64");
  if (b.length < 100 || b.length > 3e6 || b[0] !== 0xff || b[1] !== 0xd8) fail("Photos must be JPEG, at most 3 MB");
  return b;
}

export class Staff {
  #c: Context;
  constructor(c: Context) { this.#c = c; }

  list() {
    const by = Map.groupBy(this.#c.db.all("select staff_id, file, source from staff_photos order by id"), (p) => p.staff_id as string);
    return this.#c.db.all("select id, name, role, created_at from staff order by name collate nocase, id").map((s) => {
      const p = by.get(s.id) ?? [], files = (ok: (x: string) => boolean) => p.filter((x) => ok(x.source)).map((x) => x.file as string);
      return { id: s.id as string, name: s.name as string, role: s.role as string | null, created_at: s.created_at as string, photos: files((x) => x !== "confirmed"), references: files((x) => x === "confirmed") };
    });
  }
  get(id: string) { return this.list().find((s) => s.id === id) ?? fail("That staff member no longer exists", 404); }

  /** The name when exactly one person has it (two people with one name cannot be told apart by it). */
  byName(name: string): string | null {
    const r = this.#c.db.all("select id from staff where name = ?", name);
    return r.length === 1 ? r[0].id : null;
  }

  addPhotos(id: string, photos: { jpeg?: Buffer; face?: string }[], source: Source) {
    if (!this.#c.db.one("select 1 from staff where id = ?", id)) fail("That staff member no longer exists", 404);
    const confirmed = source === "confirmed", db = this.#c.db;
    const have = db.one(`select count(*) n from staff_photos where staff_id = ? and source ${confirmed ? "=" : "<>"} 'confirmed'`, id)!.n;
    if (!confirmed && have + photos.length > MAX_PHOTOS) fail(`At most ${MAX_PHOTOS} photos per person: remove some first.`, 409);
    const made: string[] = [];
    try {
      db.tx(() => {
        for (const p of photos) {
          const file = `staff/${newId(id)}.jpg`, to = this.#c.photo(file)!;
          if (p.jpeg) writeFileSync(to, p.jpeg);
          else {
            const from = p.face?.startsWith("faces/") ? this.#c.photo(p.face) : null;
            if (!from || !existsSync(from)) fail("That camera photo is no longer available", 404);
            copyFileSync(from!, to);
          }
          made.push(file);
          db.insert("staff_photos", { staff_id: id, file, source: source === "added" ? (p.jpeg ? "upload" : "camera") : source, from_face: p.face ?? null, created_at: timeOf(this.#c.now()) });
        }
      });
    } catch (e) {
      this.#c.dropPhotos(...made);                // nothing half saved
      throw e;
    }
    if (confirmed) for (const old of db.all("select id, file from staff_photos where staff_id = ? and source = 'confirmed' order by id desc limit -1 offset ?", id, MAX_CONFIRMED)) {
      db.run("delete from staff_photos where id = ?", old.id);
      this.#c.dropPhotos(old.file);
    }
    this.#c.changed("staff", { id });
  }
  add(b: Body) {
    const name = text(b.name, 80) || fail("Name is required"), uploads = (Array.isArray(b.photos) ? b.photos : []).map((p) => ({ jpeg: jpeg(p) }));
    const faces = (Array.isArray(b.faces) ? b.faces : []).map((f) => ({ face: String(f) }));
    if (b.consent !== true) fail("The person's consent is required before enrolling their face");
    if (!uploads.length && !faces.length) fail("Add at least one face photo");
    const id = newId("p");
    this.#c.db.tx(() => {
      this.#c.db.insert("staff", { id, name, role: text(b.role, 80) || null, created_at: timeOf(this.#c.now()) });
      this.addPhotos(id, [...uploads, ...faces], "added");
    });
    return this.get(id);
  }
  change(id: string, b: Body) {
    if (!this.#c.db.update("staff", id, { name: text(b.name, 80) || fail("Name is required"), role: text(b.role, 80) || null })) fail("not found", 404);
    this.#c.changed("staff", { id });
  }
  /** Entries of the past keep the person's name. */
  remove(id: string) {
    const s = this.get(id), files = this.#c.db.all("select file from staff_photos where staff_id = ?", id).map((x) => x.file);
    this.#c.db.tx(() => { this.#c.db.run("update passes set name = ? where staff_id = ?", s.name, id); this.#c.db.run("delete from staff where id = ?", id); });
    this.#c.dropPhotos(...files);
    this.#c.changed("staff"); this.#c.changed("passes");
  }
  removePhoto(id: string, file: string) {
    const p = this.#c.db.one("select id, source from staff_photos where staff_id = ? and file = ?", id, file) ?? fail("not found", 404);
    if (p.source !== "confirmed" && this.#c.db.one("select count(*) n from staff_photos where staff_id = ? and source <> 'confirmed'", id)!.n <= 1)
      fail("A person needs at least one photo. Delete the person instead.");
    this.#c.db.run("delete from staff_photos where id = ?", p.id);
    this.#c.dropPhotos(file);
    this.#c.changed("staff", { id });
  }
}
