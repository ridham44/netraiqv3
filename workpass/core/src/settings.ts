import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Context } from "./context.ts";
import { fail, whole, type Body } from "./util.ts";

export interface Settings {
  language: "en" | "gu";
  theme: "auto" | "light" | "dark";
  stream: "main" | "sub";
  tray: boolean;
  watching: boolean;                              // false: cameras paused, for example while the first WorkPass still runs
  office: { from: string; to: string; days: string[] };
  keep_photos_days: number;                       // 0 = for ever
  camera_alert_s: number;                         // tell when a camera is without a picture this long
}
export const DEFAULTS: Settings = {
  language: "en", theme: "auto", stream: "main", tray: true, watching: true,
  office: { from: "09:00", to: "19:00", days: ["mon", "tue", "wed", "thu", "fri", "sat"] },
  keep_photos_days: 0, camera_alert_s: 120,
};
const WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export class SettingsStore {
  #c: Context;
  locked: boolean;
  #wrong = 0;
  #wait = 0;
  constructor(c: Context) { this.#c = c; this.locked = this.hasPin; }

  #get(key: string) { const r = this.#c.db.one("select value from settings where key = ?", key); return r && JSON.parse(r.value); }
  put(key: string, value: unknown) {
    this.#c.db.run("insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value", key, JSON.stringify(value));
  }
  get all(): Settings {
    return Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, this.#get(k) ?? v])) as unknown as Settings;
  }
  get hasPin() { return !!this.#get("pin"); }

  change(b: Body) {
    const s: Partial<Settings> = {};
    if (b.language !== undefined) s.language = b.language === "gu" ? "gu" : "en";
    if (b.theme !== undefined) s.theme = b.theme === "light" || b.theme === "dark" ? b.theme : "auto";
    if (b.stream !== undefined) s.stream = b.stream === "sub" ? "sub" : "main";
    if (b.watching !== undefined) s.watching = b.watching === true;
    if (b.tray !== undefined) s.tray = b.tray === true;
    if (b.keep_photos_days !== undefined) s.keep_photos_days = whole(b.keep_photos_days, 0, 3650, "Days to keep photos");
    if (b.camera_alert_s !== undefined) s.camera_alert_s = whole(b.camera_alert_s, 30, 86400, "Seconds before a camera alert");
    if (b.office !== undefined) {
      const o = b.office as Settings["office"], ok = (t: unknown) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t));
      if (!o || !ok(o.from) || !ok(o.to) || o.from >= o.to) fail("Office hours: from must be before to (HH:MM).");
      s.office = { from: o.from, to: o.to, days: WEEK.filter((d) => Array.isArray(o.days) && o.days.includes(d)) };
    }
    this.#c.db.tx(() => { for (const [k, v] of Object.entries(s)) this.put(k, v); });
    this.#c.changed("settings");
    return this.all;
  }

  #pinOk(pin: unknown) {
    const saved = this.#get("pin") as string | null;
    if (!saved) return true;
    const [salt, want] = saved.split(":");
    return timingSafeEqual(scryptSync(String(pin ?? ""), salt, 32), Buffer.from(want, "hex"));
  }
  /** Every PIN check goes through here, so wrong tries count everywhere. */
  #check(pin: unknown, wrong: string) {
    if (this.#c.now().getTime() < this.#wait) fail("Too many wrong tries. Wait a minute.", 429);
    if (this.#pinOk(pin)) { this.#wrong = 0; return; }
    if (++this.#wrong >= 5) { this.#wrong = 0; this.#wait = this.#c.now().getTime() + 60_000; }
    fail(wrong, 403);
  }
  unlock(pin: unknown) { this.#check(pin, "Wrong PIN"); this.locked = false; }
  lock() { this.locked = this.hasPin; return this.locked; }
  setPin(pin: unknown, current: unknown) {
    this.#check(current, "The current PIN is wrong.");
    if (pin === null || pin === "") { this.put("pin", null); this.locked = false; this.#c.changed("settings"); return; }
    if (!/^\d{4,8}$/.test(String(pin))) fail("PIN: 4 to 8 digits.");
    const salt = randomBytes(16).toString("hex");
    this.put("pin", `${salt}:${scryptSync(String(pin), salt, 32).toString("hex")}`);
    this.#c.changed("settings");
  }
}
