import type { SQLInputValue } from "node:sqlite";
import type { Context } from "./context.ts";
import { findChannels, Refused } from "./recorder.ts";
import { fail, newId, text, timeOf, whole, type Body } from "./util.ts";

export type Point = [number, number];
export interface Line { id: string; name: string; a: Point; b: Point; in: 1 | -1; checks?: { a: Point; b: Point }[] }
export interface Source { video: string | null; sub: string | null; picture: string | null; username: string | null; password: string | null; device: string | null }
type Row = Record<string, any>;

/** Video and picture addresses of a recorder channel, without the password. */
export function channelUrls(r: Row, ch: number) {
  const scheme = r.https ? "https" : "http", user = encodeURIComponent(r.username);
  const web = `${scheme}://${r.host}${r.http_port === (r.https ? 443 : 80) ? "" : `:${r.http_port}`}`, rtsp = `rtsp://${user}:{password}@${r.host}:${r.rtsp_port}`;
  if (r.brand === "dahua") {
    const v = (sub: number) => `${rtsp}/cam/realmonitor?channel=${ch}&subtype=${sub}`;
    return { main: v(0), sub: v(1), picture: `${web}/cgi-bin/snapshot.cgi?channel=${ch}` };
  }
  if (r.brand === "hikvision") {
    const v = (n: string) => `${rtsp}/Streaming/Channels/${ch}${n}`;
    return { main: v("01"), sub: v("02"), picture: `${web}/ISAPI/Streaming/channels/${ch}01/picture` };
  }
  const fill = (t: string | null) => t && t.replace(/\{(\w+)\}/g, (m, k) => ({ channel: String(ch), user, host: r.host, port: String(r.http_port), rtsp_port: String(r.rtsp_port), scheme })[k as string] ?? m);
  return { main: fill(r.video_pattern), sub: null, picture: fill(r.picture_pattern) };
}

const HOST = /^[A-Za-z0-9.-]{1,253}$/;
const opt = (v: unknown, n: number) => text(v, n) || null;
function address(v: unknown, schemes: string[], what: string) {
  const s = text(v, 500);
  if (!s) return null;
  const u = URL.parse(s.replaceAll("{scheme}", schemes[0]).replace(/\{(rtsp_)?port\}/g, "80").replace(/\{\w+\}/g, "x"));
  if (!u || !schemes.includes(u.protocol.slice(0, -1))) fail(`${what}: enter a full address starting with ${schemes.map((x) => `${x}://`).join(" or ")}`);
  if (u!.password && !s.includes("{password}")) fail(`${what}: write {password} in the address and type the password in its own field, so it is saved safely.`);
  return s;
}

export class Cameras {
  #c: Context;
  constructor(c: Context) { this.#c = c; }

  // ---- recorders (NVR)
  recorders() { return this.#c.db.all("select * from recorders order by created_at, id").map(({ secret, ...r }) => ({ ...r, https: !!r.https, has_password: !!this.#c.vault.open(secret) })); }

  #recorderFields(b: Body, creating: boolean) {
    const f: Record<string, SQLInputValue> = {}, has = (k: string) => creating || b[k] !== undefined;
    if (has("name")) f.name = text(b.name, 80) || fail("Name is required.");
    if (has("brand")) f.brand = ["dahua", "hikvision", "generic"].includes(String(b.brand)) ? String(b.brand) : "dahua";
    if (has("host")) { f.host = text(b.host, 253); if (!HOST.test(f.host)) fail("Address: an IP address, e.g. 192.168.0.200"); }
    if (has("https")) f.https = b.https === true ? 1 : 0;
    if (has("http_port")) f.http_port = b.http_port ? whole(b.http_port, 1, 65535, "Web port") : b.https === true ? 443 : 80;
    if (has("rtsp_port")) f.rtsp_port = b.rtsp_port ? whole(b.rtsp_port, 1, 65535, "RTSP port") : 554;
    if (has("username")) f.username = text(b.username, 60) || "admin";
    if (has("channels")) f.channels = whole(b.channels ?? 8, 1, 128, "Channels");
    if (b.video_pattern !== undefined) f.video_pattern = address(b.video_pattern, ["rtsp", "rtsps"], "Video pattern");
    if (b.picture_pattern !== undefined) f.picture_pattern = address(b.picture_pattern, ["http", "https"], "Picture pattern");
    if (b.password) f.secret = this.#c.vault.seal(String(b.password).slice(0, 200));       // empty = keep the saved one
    return f;
  }
  #channels(id: string, names: Record<number, string> = {}) {
    const r = this.#c.db.one("select name, channels from recorders where id = ?", id)!;
    for (let ch = 1; ch <= r.channels; ch++)
      this.#c.db.insert("cameras", { id: newId("cam"), name: names[ch] || `${r.name} ch ${ch}`, kind: "recorder", recorder_id: id, channel: ch, sort: ch, created_at: timeOf(this.#c.now()) }, "or ignore");
    this.#c.db.run("delete from cameras where recorder_id = ? and channel > ?", id, r.channels);
  }
  addRecorder(b: Body) {
    const f = this.#recorderFields(b, true), id = newId("rec");
    if (f.brand === "generic" && !f.video_pattern) fail("Other recorders need a video address pattern with {channel}.");
    const names = Object.fromEntries((Array.isArray(b.found) ? b.found : []).map((x) => [Number(x?.channel), text(x?.name, 80)]));
    this.#c.db.tx(() => { this.#c.db.insert("recorders", { id, ...f, created_at: timeOf(this.#c.now()) }); this.#channels(id, names); });
    this.#c.changed("cameras");
    return id;
  }
  changeRecorder(id: string, b: Body) {
    const f = this.#recorderFields(b, false);
    this.#c.db.tx(() => { if (!this.#c.db.update("recorders", id, f)) fail("not found", 404); this.#channels(id); });
    this.#c.changed("cameras");
  }
  /** Looks for the channels of a recorder that is being typed in, or of a saved one (id) when no new password is given. */
  async find(b: Body) {
    const f = this.#recorderFields({ name: "x", ...b }, true), saved = b.id ? this.#c.db.one("select secret from recorders where id = ?", String(b.id)) : undefined;
    const password = b.password ? String(b.password).slice(0, 200) : this.#c.vault.open(saved?.secret ?? null) ?? "";
    const web = `${f.https ? "https" : "http"}://${f.host}:${f.http_port}`, max = b.max ? whole(b.max, 1, 64, "Channels to try") : 16;
    try {
      const found = await findChannels({ brand: f.brand as string, web, picture: (ch) => channelUrls(f, ch).picture, username: f.username as string, password, max });
      return found.length ? found.map((x) => ({ ...x, name: x.name || `Camera ${x.channel}` })) : fail("No channels found. Check the address, the ports, the user name and the password.");
    } catch (e) {
      if (e instanceof Refused) fail(`${e.message} Check it before trying again: after a few wrong tries the recorder blocks this PC for a while.`);
      throw e;
    }
  }
  removeRecorder(id: string) { if (!this.#c.db.run("delete from recorders where id = ?", id)) fail("not found", 404); this.#c.changed("cameras"); }

  // ---- cameras
  list() {
    return this.#c.db.all("select * from cameras order by sort, created_at, id").map(({ secret, lines, ...c }) => ({
      ...c, id: c.id as string, name: c.name as string, enabled: !!c.enabled, ai: !!c.ai, door: c.door as "in" | "out" | null, dept_id: c.dept_id as string | null, recorder_id: c.recorder_id as string | null,
      has_password: !!this.#c.vault.open(secret), lines: JSON.parse(lines) as Line[],
    }));
  }
  /** Addresses and password for the vision service only. Never part of an answer to the screens. */
  source(id: string): Source {
    const db = this.#c.db, c = db.one("select * from cameras where id = ?", id) ?? fail("not found", 404);
    if (c.kind === "recorder") {
      const r = db.one("select * from recorders where id = ?", c.recorder_id)!, u = channelUrls(r, c.channel);
      const s = db.one("select value from settings where key = 'stream'"), onlySub = s && JSON.parse(s.value) === "sub" && u.sub;
      return { video: onlySub ? u.sub : u.main, sub: onlySub ? null : u.sub, picture: u.picture, username: r.username, password: this.#c.vault.open(r.secret), device: null };
    }
    return { video: c.video_url, sub: null, picture: c.picture_url, username: c.username, password: this.#c.vault.open(c.secret), device: c.device };
  }
  #own(kind: string, b: Body, creating: boolean) {
    const f: Record<string, SQLInputValue> = {}, has = (k: string) => creating || b[k] !== undefined;
    if (kind === "webcam") { if (has("device")) f.device = text(b.device ?? 0, 120) || "0"; return f; }
    if (has("video_url")) f.video_url = address(b.video_url, ["rtsp", "rtsps", "http", "https"], "Video stream (RTSP)");
    if (has("picture_url")) f.picture_url = address(b.picture_url, ["http", "https"], "Picture address");
    if (has("username")) f.username = opt(b.username, 60);
    if (b.password) f.secret = this.#c.vault.seal(String(b.password).slice(0, 200));
    return f;
  }
  add(b: Body) {
    const kind = String(b.kind);
    if (kind !== "ip" && kind !== "webcam") fail("Camera type: IP camera or webcam. NVR cameras come from their recorder.");
    const name = text(b.name, 80) || fail("Name is required."), f = this.#own(kind, b, true), id = newId("cam");
    if (kind === "ip" && !f.video_url) fail("Enter the camera's video stream (RTSP).");
    const sort = this.#c.db.one("select coalesce(max(sort), 0) + 1 n from cameras")!.n;
    this.#c.db.insert("cameras", { id, name, kind, hint: opt(b.hint, 120), sort, ...f, created_at: timeOf(this.#c.now()) });
    this.#c.changed("cameras");
    return id;
  }
  change(id: string, b: Body) {
    const c = this.#c.db.one("select * from cameras where id = ?", id) ?? fail("not found", 404), f: Record<string, SQLInputValue> = {};
    if (b.name !== undefined) f.name = text(b.name, 80) || fail("Name is required.");
    if (b.hint !== undefined) f.hint = opt(b.hint, 120);
    if (b.ai !== undefined) f.ai = b.ai === true ? 1 : 0;
    if (b.enabled !== undefined) { f.enabled = b.enabled === true ? 1 : 0; if (!f.enabled) f.ai = 0; }
    if (c.kind !== "recorder") Object.assign(f, this.#own(c.kind, b, false));
    if (c.kind === "ip" && f.video_url === null) fail("Enter the camera's video stream (RTSP).");
    if (b.dept_id !== undefined || b.door !== undefined) {
      const dept = b.dept_id === undefined ? c.dept_id : opt(b.dept_id, 60), door = b.door === undefined ? c.door : b.door || null;
      if (dept && !this.#c.db.one("select 1 from departments where id = ?", dept)) fail("That department no longer exists.");
      if (door !== null && door !== "in" && door !== "out") fail("Door: in or out.");
      f.dept_id = dept; f.door = door;
    }
    if (b.lines !== undefined) f.lines = JSON.stringify(cleanLines(b.lines));
    this.#c.db.update("cameras", id, f);
    this.#c.changed("cameras", { id });
  }
  remove(id: string) {
    const c = this.#c.db.one("select kind from cameras where id = ?", id) ?? fail("not found", 404);
    if (c.kind === "recorder") fail("This camera belongs to an NVR. Switch it off instead, or lower the recorder's channel count.");
    this.#c.db.run("delete from cameras where id = ?", id);
    this.#c.changed("cameras");
  }
}

/** Counting lines: at most 8 per camera, each with up to 4 check lines; points are shares of the picture, 0 to 1. */
export function cleanLines(v: unknown): Line[] {
  const xy = (p: unknown): Point => {
    const a = Array.isArray(p) ? p.map((x) => (typeof x === "number" ? x : NaN)) : [];
    if (a.length !== 2 || a.some((n) => !(n >= 0 && n <= 1))) fail("A line point is outside the picture.");
    return [Math.round(a[0] * 1e4) / 1e4, Math.round(a[1] * 1e4) / 1e4];
  };
  return (Array.isArray(v) ? v : []).slice(0, 8).map((l, i) => ({
    id: text(l?.id, 20) || `l${i + 1}`, name: text(l?.name, 40) || `Line ${i + 1}`, a: xy(l?.a), b: xy(l?.b), in: l?.in === -1 ? -1 as const : 1 as const,
    ...(Array.isArray(l?.checks) && l.checks.length ? { checks: l.checks.slice(0, 4).map((k: any) => ({ a: xy(k?.a), b: xy(k?.b) })) } : {}),
  }));
}
