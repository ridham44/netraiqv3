// Cameras and NVR hubs from SQLite, how to reach each one (hubChannelSource: copied from web/server/cameras.ts) and the
// AI folder of each camera (slotConfig / areaPreset: adapted from edge/src/gateway/cameras.ts).
import { safeStorage } from "electron";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import YAML from "yaml";
import { db, getSettings } from "./db";
import { ENGINE, MODELS, SLOTS } from "./paths";

// ------------------------------------------------------------------ passwords: Windows DPAPI (Electron safeStorage)
export const encrypt = (s: string): Buffer | null => (s ? safeStorage.encryptString(s) : null);
export function decrypt(b: Buffer | null | undefined): string | null {
  if (!b) return null;
  try { return safeStorage.decryptString(b); } catch { return null; }      // e.g. restored on another PC / Windows user
}

export type Hub = { id: string; name: string; brand: "dahua" | "hikvision" | "generic"; host: string; https: number; http_port: number;
  rtsp_port: number; username: string; password_enc: Buffer | null; channels: number; rtsp_template: string | null; snapshot_template: string | null };
export type CamRow = { id: string; name: string; kind: "nvr" | "ip" | "webcam"; hub_id: string | null; channel: number | null;
  source: string; secret_enc: Buffer | null; enabled: number; ai_on: number; sort: number; hint: string | null; settings: string };
export type Source = { rtsp_url: string | null; snapshot_url: string | null; username: string | null; password: string | null; webcam: number | string | null };
export type Cam = Omit<CamRow, "source" | "settings" | "secret_enc"> & { src: Source; settings: Record<string, any>; canAi: boolean };

const fill = (t: string, v: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));

export function hubChannelSource(h: Hub, ch: number): Source {
  const scheme = h.https ? "https" : "http";
  const port = h.http_port, rp = h.rtsp_port, user = encodeURIComponent(h.username);
  const base = `${scheme}://${h.host}${(h.https && port === 443) || (!h.https && port === 80) ? "" : `:${port}`}`;
  let rtsp: string | null, snap: string | null;
  if (h.brand === "hikvision") {
    rtsp = `rtsp://${user}:{password}@${h.host}:${rp}/Streaming/Channels/${ch}02`;
    snap = `${base}/ISAPI/Streaming/channels/${ch}01/picture`;
  } else if (h.brand === "dahua") {
    rtsp = `rtsp://${user}:{password}@${h.host}:${rp}/cam/realmonitor?channel=${ch}&subtype=1`;
    snap = `${base}/cgi-bin/snapshot.cgi?channel=${ch}`;
  } else {
    const v = { channel: ch, user, host: h.host, port, rtsp_port: rp, scheme };
    rtsp = h.rtsp_template ? fill(h.rtsp_template, v) : null;
    snap = h.snapshot_template ? fill(h.snapshot_template, v) : null;
  }
  return { rtsp_url: rtsp, snapshot_url: snap, username: h.username, password: decrypt(h.password_enc), webcam: null };
}

export const hubs = () => db.prepare("select * from hubs order by created_at").all() as Hub[];

export function cams(): Cam[] {
  const hs = new Map(hubs().map((h) => [h.id, h]));
  return (db.prepare("select * from cameras order by sort, created_at, id").all() as CamRow[]).map((c) => {
    const s = JSON.parse(c.source || "{}"), hub = c.hub_id ? hs.get(c.hub_id) : undefined;
    const src: Source = c.kind === "nvr" && hub && c.channel ? hubChannelSource(hub, c.channel)
      : c.kind === "webcam" ? { rtsp_url: null, snapshot_url: null, username: null, password: null, webcam: s.index ?? 0 }
      : { rtsp_url: s.rtsp_url || null, snapshot_url: s.snapshot_url || null, username: s.username || null, password: decrypt(c.secret_enc), webcam: null };
    const { source: _s, secret_enc: _e, settings, ...rest } = c;
    return { ...rest, src, settings: JSON.parse(settings || "{}"), canAi: !!(src.rtsp_url || src.webcam !== null) };
  });
}

// ------------------------------------------------------------------ the camera's AI folder (engine settings)
function merge(dst: Record<string, any>, src: Record<string, any>) {
  for (const [k, v] of Object.entries(src ?? {})) {
    if (v && typeof v === "object" && !Array.isArray(v) && dst[k] && typeof dst[k] === "object" && !Array.isArray(dst[k])) merge(dst[k], v);
    else dst[k] = v;
  }
  return dst;
}
export type Area = "work" | "meeting" | "lunch" | "general";
export const areaOf = (c: Cam): Area => (["work", "meeting", "lunch", "general"].includes(c.settings.area) ? c.settings.area : "work");
const WHOLE = [[0, 0], [1, 0], [1, 1], [0, 1]];
function areaPreset(c: Cam): Record<string, unknown> {
  switch (areaOf(c)) {
    case "meeting": return { features: { face: true } };
    case "lunch": return {
      features: { face: true },
      table_monitor: { enabled: true, eating_check: true, eating_check_every_s: 2.0,
        rules: { eating_needs_food: false, max_occlusion: 0.97, min_visibility: 0.25, seat_grace_s: 30.0, eat_finish_s: 240.0 },
        tables: [{ id: "lunch_area", name: String(c.name), floor: true, interaction_margin: 0.15, zone: WHOLE }] } };
    case "general": return { features: { face: false, gesture: false, movinet: false }, objects: { every: 12 } };
    default: return {};
  }
}

export type CountLine = { id: string; name: string; a: [number, number]; b: [number, number]; in: 1 | -1 };
/** The camera's people-counter lines (frame coordinates 0..1), as drawn on the People counter page. */
export function countLines(c: Cam): CountLine[] {
  const l = c.settings.counter?.lines;
  return Array.isArray(l) ? l : [];
}
export function slotConfig(c: Cam): Record<string, any> {
  const base = YAML.parse(fs.readFileSync(path.join(ENGINE, "cabin.yaml"), "utf-8"));
  const level = getSettings().ai_level;
  // AI detail: light = people, posture, objects, laptop/phone; standard = + face (talking, names); full = + actions (MoViNet), gestures
  const f = (base.features ??= {});
  Object.assign(f, { ppe: false, gender: false, clothing: false, face: level !== "light", movinet: level === "full", gesture: level === "full" });
  merge(base, { inventory: { enabled: false }, scheduler: { torch_threads: 2 }, alerts: { fall: false, unknown_person: true } });
  const s = c.src, cam: Record<string, unknown> = { rotate: 0 };
  if (s.webcam !== null && s.webcam !== "") Object.assign(cam, { source: "webcam", device: s.webcam, width: 960, height: 540 });
  else if (s.rtsp_url && /^https?:/i.test(s.rtsp_url)) Object.assign(cam, { source: "stream", stream_url: s.rtsp_url, width: 960, height: 540 });
  else if (s.rtsp_url) Object.assign(cam, { source: "rtsp", rtsp_url: s.rtsp_url, ...(c.kind === "nvr" ? { width: 704, height: 576 } : { width: 960, height: 540 }) });
  if (s.snapshot_url && cam.source === "rtsp") Object.assign(cam, { snapshot_url: s.snapshot_url, snapshot_user: s.username ?? "" });
  merge(base, { camera: cam, server: { port: 0 }, camera_name: c.name, area: areaOf(c) });
  merge(base, areaPreset(c));
  merge(base, (c.settings.ai as Record<string, unknown>) ?? {});
  base.counter = { lines: countLines(c), margin: 0.02, name_wait_s: 8 };          // people counter lines (People counter page)
  // a counting camera looks more often, also when the room is empty: someone walking in crosses the line in about a second
  if (countLines(c).length) {
    // the tracker needs about 10 pictures a second to follow someone walking through (tested on recordings of the Entry stairs)
    merge(base, { scheduler: { idle_interval: 0.1, max_fps: Math.max(10, Number(base.scheduler?.max_fps) || 0) } });
    // people passing a door are seen briefly, often from above: accept fainter detections (the tracker file is eased too)
    if (base.models) base.models.person_conf = Math.min(Number(base.models.person_conf) || 0.3, 0.25);
  }
  // models that are not installed: the office-trained ones fall back to the standard ones; extras without a model go off
  const has = (p?: string) => !!p && fs.existsSync(path.join(MODELS, "..", p));
  const m = base.models;
  if (!has(m.pose)) m.pose = "models/yolo11n-pose.pt";
  if (!has(m.objects)) m.objects = "models/yolo11n.pt";
  if (f.face && !has(m.face)) f.face = false;
  if (f.gesture && !has(m.gesture)) f.gesture = false;
  if (f.movinet && !(has(m.movinet) && has(m.movinet_labels))) f.movinet = false;
  return base;
}
export const slotHash = (c: Cam) => createHash("sha1").update(JSON.stringify([slotConfig(c), c.src.password])).digest("hex").slice(0, 12);

/** Writes (or refreshes) the camera's AI folder: cabin.yaml, camera.secret, models -> the program's models. */
export function writeSlot(c: Cam): string {
  const dir = path.join(SLOTS, c.id);
  fs.mkdirSync(dir, { recursive: true });
  const link = path.join(dir, "models");
  if (!fs.existsSync(link)) { try { fs.symlinkSync(MODELS, link, "junction"); } catch { /* models missing */ } }
  for (const f of ["tracker.yaml", "tracker_objects.yaml", "dashboard.html"]) fs.copyFileSync(path.join(ENGINE, f), path.join(dir, f));
  if (countLines(c).length) {          // counting camera: start tracking a new person sooner (they are only seen for a moment)
    const t = path.join(dir, "tracker.yaml");
    fs.writeFileSync(t, fs.readFileSync(t, "utf-8").replace(/^new_track_thresh:\s*[\d.]+/m, "new_track_thresh: 0.3"));
  }
  fs.writeFileSync(path.join(dir, "cabin.yaml"), `# AI settings of "${c.name}". Written by NetraIQ Offline from Setup: change them there.\n` + YAML.stringify(slotConfig(c)));
  fs.writeFileSync(path.join(dir, "camera.secret"), c.src.password ?? "");
  return dir;
}
