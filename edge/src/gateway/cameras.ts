// This edge device's cameras, as set up on the website, and one folder per camera for its AI process
// (data/slots/<key>/: cabin.yaml, cloud.yaml, camera.secret, models -> engine/models).
//
// Local key: what the site tuning files (config/*.yaml), report samples and folders call a camera. Channel N of
// the device's only NVR is "chNN" (as before), any other camera its id. Tuning files may also name a camera by
// its id or its name.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import YAML from "yaml";
import { CONFIG, ENGINE, ENV, IS_WIN, SLOTS, readYaml } from "../common/paths";
import type { EdgeConfig, ServerCam } from "../common/server";

export type Cam = ServerCam & {
  key: string;               // local key (see above)
  port: number;              // local port of its AI process
  canAi: boolean;            // has a video source the AI can read (RTSP / MJPEG stream / webcam)
  slotHash: string;          // changes when its AI settings change -> restart its AI
};

const PORTS_FILE = path.join(SLOTS, "ports.json");

/** Turn the server's camera list into local cameras with stable keys and ports. */
export function localCams(cfg: EdgeConfig): Cam[] {
  const hubs = new Set(cfg.cameras.filter((c) => c.kind === "nvr").map((c) => c.hub));
  const key = (c: ServerCam) => (c.kind === "nvr" && hubs.size === 1 && c.channel ? `ch${String(c.channel).padStart(2, "0")}` : c.id);
  let ports: Record<string, number> = {};
  try { ports = JSON.parse(fs.readFileSync(PORTS_FILE, "utf-8")); } catch { /* first run */ }
  const used = new Set(Object.values(ports));
  const out = cfg.cameras.map((c) => {
    let port = ports[c.id];
    if (!port) { port = 8011; while (used.has(port)) port++; used.add(port); ports[c.id] = port; }
    const s = c.source;
    const canAi = !!(s.rtsp_url || s.webcam !== null && s.webcam !== undefined && s.webcam !== "");
    return { ...c, key: key(c), port, canAi, slotHash: "" };
  });
  fs.writeFileSync(PORTS_FILE, JSON.stringify(ports));
  for (const c of out) c.slotHash = hash(slotConfig(c, cfg));
  return out;
}

const hash = (x: unknown) => createHash("sha1").update(JSON.stringify(x)).digest("hex").slice(0, 12);

function merge(dst: Record<string, any>, src: Record<string, any>) {
  for (const [k, v] of Object.entries(src ?? {})) {
    if (v && typeof v === "object" && !Array.isArray(v) && dst[k] && typeof dst[k] === "object" && !Array.isArray(dst[k])) merge(dst[k], v);
    else dst[k] = v;
  }
  return dst;
}

/** A tuning file's entry for this camera: by local key, id or name (case-insensitive). */
export function tuningFor(map: Record<string, any> | null | undefined, c: { key: string; id: string; name: string }) {
  if (!map) return undefined;
  const want = [c.key, c.id, c.name].map((x) => x.toLowerCase());
  const k = Object.keys(map).find((x) => want.includes(x.toLowerCase()));
  return k === undefined ? undefined : map[k];
}

/** What kind of place a camera looks at (its area type, set per camera on the website) decides what its AI looks for.
 *  On top of the processor profile; a site tuning file and the camera's own AI settings (settings.ai) come after. */
export type Area = "work" | "meeting" | "lunch" | "general";
export function areaOf(c: Cam): Area {
  const a = c.settings?.area;
  return a === "work" || a === "meeting" || a === "lunch" || a === "general" ? a : c.settings?.lunch ? "lunch" : "work";
}
const WHOLE_PICTURE = [[0, 0], [1, 0], [1, 1], [0, 1]];
function areaPreset(c: Cam): Record<string, unknown> {
  switch (areaOf(c)) {
    case "meeting":                                    // + who is talking (face: mouth movement)
      return { features: { face: true } };
    case "lunch":                                      // who sits in the lunch area, eating (hand to mouth), meals, talking
      return {
        features: { face: true },
        table_monitor: {
          enabled: true, eating_check: true, eating_check_every_s: 2.0,
          // food is often hidden (tiffins in laps, seen from above): repeated hand-to-mouth counts as eating by itself
          rules: { eating_needs_food: false, max_occlusion: 0.97, min_visibility: 0.25, seat_grace_s: 30.0, eat_finish_s: 240.0 },
          // the whole picture is the lunch area until a zone is drawn (settings.ai.table_monitor.tables)
          tables: [{ id: "lunch_area", name: String(c.settings?.lunch?.room || c.name), floor: true, interaction_margin: 0.15, zone: WHOLE_PICTURE }],
        },
      };
    case "general":                                    // people, visits and safety only: the lightest
      return { features: { face: false, gesture: false, movinet: false, ppe: false, gender: false, clothing: false }, objects: { every: 12 } };
    default:                                           // work area: the processor profile as it is
      return {};
  }
}

/** The camera plan, made from the camera's description on the website and confirmed there (web/server/cameraPlan.ts):
 *  meal / tea windows and when eating / drinking count. Anything malformed is left out, never guessed. */
export type PlanWindow = { name: string; from: string; to: string; days: string[] };
export type CamPlan = { windows: PlanWindow[]; eating: string; drinking: string; alerts: Record<string, boolean> };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const MODES = ["auto", "windows", "always", "never"];
export function planOf(c: Cam): CamPlan | null {
  const p = c.settings?.plan as Record<string, any> | undefined;
  if (!p || typeof p !== "object") return null;
  const windows = (Array.isArray(p.windows) ? p.windows : [])
    .filter((w: any) => w && HHMM.test(w.from) && HHMM.test(w.to) && w.from < w.to)
    .map((w: any) => ({ name: String(w.name || "lunch"), from: w.from, to: w.to,
      days: (Array.isArray(w.days) && w.days.length ? w.days : ["mon", "tue", "wed", "thu", "fri", "sat"]).map(String) }));
  const alerts = Object.fromEntries(Object.entries(p.alerts ?? {}).filter(([k, v]) =>
    ["fall", "unknown_person", "fire"].includes(k) && typeof v === "boolean")) as Record<string, boolean>;
  return { windows, alerts, eating: MODES.includes(p.eating) ? p.eating : "auto", drinking: MODES.includes(p.drinking) ? p.drinking : "auto" };
}
function planPreset(c: Cam): Record<string, unknown> {
  const p = planOf(c);
  if (!p) return {};
  return { plan: { windows: p.windows, eating: p.eating, drinking: p.drinking }, ...(Object.keys(p.alerts).length ? { alerts: p.alerts } : {}) };
}

/** Everything that goes into the camera's cabin.yaml + cloud.yaml (without the password). */
function slotConfig(c: Cam, cfg: EdgeConfig) {
  const base = readYaml<Record<string, any>>(path.join(ENGINE, "cabin.yaml"));
  const profile = cfg.edge.profile;
  // processor profile: the memory-heavy extras off; OpenVINO models on PCs when they were exported
  const ov = path.join(ENGINE, "models", "openvino");
  if (profile === "pc") {
    const pose = ["yolo11s-pose_openvino_model", "yolo11n-pose_office_openvino_model", "yolo11n-pose_openvino_model"]
      .map((m) => path.join(ov, m)).find((p) => fs.existsSync(p));
    const obj = ["yolo11n_office_openvino_model", "yolo11n_openvino_model"].map((m) => path.join(ov, m)).find((p) => fs.existsSync(p));
    if (pose) base.models.pose = pose;
    if (obj) base.models.objects = obj;
    for (const f of ["face", "gesture", "movinet", "ppe", "gender", "clothing"]) (base.features ??= {})[f] = false;
    merge(base, { table_monitor: { enabled: false, eating_check: false }, inventory: { enabled: false }, scheduler: { torch_threads: 2 } });
  } else if (profile === "pi5") {
    for (const f of ["ppe", "gender", "clothing", "movinet"]) (base.features ??= {})[f] = false;
    merge(base, { table_monitor: { enabled: false, eating_check: false }, inventory: { enabled: false }, scheduler: { torch_threads: 4 } });
  }
  const s = c.source;
  const cam: Record<string, unknown> = { rotate: 0 };
  if (s.webcam !== null && s.webcam !== undefined && s.webcam !== "") Object.assign(cam, { source: "webcam", device: s.webcam, width: 960, height: 540 });
  else if (s.rtsp_url && /^https?:/i.test(s.rtsp_url)) Object.assign(cam, { source: "stream", stream_url: s.rtsp_url, width: 960, height: 540 });
  else if (s.rtsp_url) Object.assign(cam, { source: "rtsp", rtsp_url: s.rtsp_url, ...(c.kind === "nvr" ? { width: 704, height: 576 } : { width: 960, height: 540 }) });
  // the camera's full-resolution picture: sharp faces for the face check (engine/faces.py); its password is camera.secret
  if (s.snapshot_url && cam.source === "rtsp") Object.assign(cam, { snapshot_url: s.snapshot_url, snapshot_user: s.username ?? "" });
  merge(base, { camera: cam, server: { port: c.port }, camera_name: c.name, area: areaOf(c) });
  merge(base, areaPreset(c));                                                                // the camera's area type
  merge(base, planPreset(c));                                                                // its camera plan
  merge(base, tuningFor(readYaml(path.join(CONFIG, "slot_overrides.yaml"), {}), c) ?? {});   // site tuning file
  merge(base, (c.settings?.ai as Record<string, unknown>) ?? {});                            // set on the website
  fallbackModels(base);
  return base;
}

/** Model files that are not on this device: the office-trained detectors fall back to the standard ones
 *  (engine/tools/fetch_models.py downloads those), and an extra whose model is missing is switched off. */
function fallbackModels(cfg: Record<string, any>) {
  const has = (p?: string) => !!p && fs.existsSync(path.isAbsolute(p) ? p : path.join(ENGINE, p));
  const m = (cfg.models ??= {}), f = (cfg.features ??= {});
  if (!has(m.pose)) m.pose = "models/yolo11n-pose.pt";
  if (!has(m.objects)) m.objects = "models/yolo11n.pt";
  const need: Record<string, string[]> = { face: ["face"], gesture: ["gesture"], movinet: ["movinet", "movinet_labels"],
    ppe: ["ppe"], gender: ["gender", "gender_insight"], clothing: ["clothing"] };
  for (const [feat, keys] of Object.entries(need)) {
    const ok = feat === "gender" ? keys.some((k) => has(m[k])) : keys.every((k) => has(m[k]));
    if (f[feat] && !ok) f[feat] = false;
  }
}

/** Write (or refresh) the camera's AI folder. Returns its path. */
export function writeSlot(c: Cam, cfg: EdgeConfig): string {
  const dir = path.join(SLOTS, c.key);
  fs.mkdirSync(dir, { recursive: true });
  const models = path.join(dir, "models");
  if (!fs.existsSync(models)) {
    try { fs.symlinkSync(path.join(ENGINE, "models"), models, IS_WIN ? "junction" : "dir"); } catch { /* engine/models missing */ }
  }
  for (const f of ["tracker.yaml", "tracker_objects.yaml", "dashboard.html"]) {
    const src = path.join(ENGINE, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, f));
  }
  const pairs = path.join(CONFIG, "view_pairs.yaml");                 // desks seen by two cameras of one room
  if (fs.existsSync(pairs)) fs.copyFileSync(pairs, path.join(dir, "view_pairs.yaml"));
  fs.writeFileSync(path.join(dir, "cabin.yaml"),
    `# AI settings of camera "${c.name}" (${c.id}). Written by the edge app from the website's setup: edit there, not here.\n`
    + YAML.stringify(slotConfig(c, cfg)));
  fs.writeFileSync(path.join(dir, "camera.secret"), c.source.password ?? "", { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "cloud.yaml"), YAML.stringify({
    api_url: ENV.EDGE_SERVER, token: ENV.EDGE_TOKEN, device_id: c.id,
    cabin_url: `http://127.0.0.1:${c.port}/api/cabin`, heartbeat_seconds: 20,
  }), { mode: 0o600 });
  return dir;
}
