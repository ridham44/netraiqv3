import { EventEmitter } from "node:events";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { Db } from "./db.ts";
import { Vault } from "./vault.ts";

export type Topic = "cameras" | "staff" | "departments" | "passes" | "faces" | "settings" | "health";

/** What every part of the service shares. */
export class Context {
  db: Db;
  vault: Vault;
  dir: string;
  photos: string;
  now: () => Date;
  #bus = new EventEmitter().setMaxListeners(0);

  constructor(dir: string, key: Buffer, now = () => new Date()) {
    this.dir = dir;
    this.photos = path.join(dir, "photos");
    for (const d of ["staff", "faces", "passes"]) mkdirSync(path.join(this.photos, d), { recursive: true });
    this.db = new Db(path.join(dir, "workpass.db"));
    this.vault = new Vault(key);
    this.now = now;
  }
  /** Tells the screens what changed, so nobody has to ask again and again. */
  changed(topic: Topic, facts: object = {}) { this.#bus.emit("change", { topic, ...facts }); }
  listen(f: (e: { topic: Topic }) => void) {
    this.#bus.on("change", f);
    return () => void this.#bus.off("change", f);
  }
  /** Full path of a stored photo ("passes/20270101/x.jpg"), or null when it would leave the photo folder. */
  photo(rel: string): string | null {
    const f = path.resolve(this.photos, rel);
    return f.startsWith(path.resolve(this.photos) + path.sep) && f.endsWith(".jpg") ? f : null;
  }
  dropPhotos(...rels: (string | null | undefined)[]) {
    for (const r of rels) {
      const f = r ? this.photo(r) : null;
      if (f) rmSync(f, { force: true });
    }
  }
  close() { this.db.close(); }
}
