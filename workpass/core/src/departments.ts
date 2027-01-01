import type { Context } from "./context.ts";
import { fail, newId, text, timeOf } from "./util.ts";

export class Departments {
  #c: Context;
  constructor(c: Context) { this.#c = c; }
  list() { return this.#c.db.all<{ id: string; name: string }>("select id, name from departments order by name"); }
  #name(v: unknown, id = "") {
    const name = text(v, 60) || fail("Write a department name.");
    if (this.#c.db.one("select 1 from departments where name = ? and id <> ?", name, id)) fail("A department with that name already exists.");
    return name;
  }
  add(v: unknown) {
    const id = newId("dep");
    this.#c.db.insert("departments", { id, name: this.#name(v), created_at: timeOf(this.#c.now()) });
    this.#c.changed("departments");
    return id;
  }
  rename(id: string, v: unknown) { if (!this.#c.db.update("departments", id, { name: this.#name(v, id) })) fail("not found", 404); this.#c.changed("departments"); }
  /** Past entries keep their department number, so old reports can still say that it was a deleted department. */
  remove(id: string) {
    this.#c.db.tx(() => {
      this.#c.db.run("update cameras set door = null where dept_id = ?", id);
      if (!this.#c.db.run("delete from departments where id = ?", id)) fail("not found", 404);
    });
    this.#c.changed("departments"); this.#c.changed("cameras");
  }
}
