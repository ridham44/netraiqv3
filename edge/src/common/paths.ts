// Where everything lives on the edge device (office PC or Raspberry Pi), and its settings.
//   edge/.env       EDGE_SERVER (the website's address), EDGE_TOKEN (from the web panel), optional keys (see .env.example)
//   edge/config/    site tuning, optional: office_map.yaml, ai_schedule.yaml, slot_overrides.yaml, view_pairs.yaml
//   edge/data/      made by the app: one folder per camera (slots/), logs, report samples, staff photos, state
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import YAML from "yaml";

/** The NetraIQ folder (holds edge/ and engine/): the first folder above this file that has both. Works for the built
 *  sources (edge/dist/common/paths.js) and for the packed app of the installer (edge/app/main.js). */
export const ROOT = (() => {
  for (let d = __dirname, i = 0; i < 6; i++, d = path.dirname(d))
    if (fs.existsSync(path.join(d, "edge")) && fs.existsSync(path.join(d, "engine"))) return d;
  return path.resolve(__dirname, "..", "..", "..");
})();
export const EDGE = path.join(ROOT, "edge");

/** KEY=value lines of a .env file. */
export function readEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(file)) return out;
  for (let line of fs.readFileSync(file, "utf-8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const i = line.indexOf("=");
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, "");
  }
  return out;
}
/** Settings: edge/.env, overridden by real environment variables. */
export const ENV: Record<string, string> = { ...readEnv(process.env.EDGE_ENV_FILE || path.join(EDGE, ".env")),
  ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) as Record<string, string> };

/** The AI engine (Python): engine/cabin_monitor.py, cabin_sync.py, models/. */
export const ENGINE = ENV.EDGE_ENGINE || path.join(ROOT, "engine");
/** Site tuning files (optional). */
export const CONFIG = ENV.EDGE_CONFIG || path.join(EDGE, "config");
/** Everything the app writes. */
export const DATA = ENV.EDGE_DATA || path.join(EDGE, "data");
export const SLOTS = path.join(DATA, "slots");
export const REPORTS = path.join(DATA, "reports");
export const LOGS = path.join(DATA, "logs");
for (const d of [DATA, SLOTS, REPORTS, LOGS]) fs.mkdirSync(d, { recursive: true });

export const IS_WIN = os.platform() === "win32";

/** Python of the engine: EDGE_PYTHON, else engine/.venv, else python3 / python on the PATH. */
export function pythonPath(): string {
  if (ENV.EDGE_PYTHON) return ENV.EDGE_PYTHON;
  const venv = IS_WIN ? path.join(ENGINE, ".venv", "Scripts", "python.exe") : path.join(ENGINE, ".venv", "bin", "python");
  return fs.existsSync(venv) ? venv : IS_WIN ? "python" : "python3";
}

/** An engine script: name.py, or name.pyc in the installed app (it ships compiled engine files, no sources). */
export function engineScript(name: string): string {
  const py = path.join(ENGINE, name);
  return fs.existsSync(py) ? py : fs.existsSync(py + "c") ? py + "c" : py;
}

export function readYaml<T = any>(file: string, fallback?: T): T {
  try {
    return YAML.parse(fs.readFileSync(file, "utf-8")) as T;
  } catch (e) {
    if (fallback !== undefined) return fallback;
    throw e;
  }
}

export const VERSION: string = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(EDGE, "package.json"), "utf-8")).version; } catch { return "?"; }
})();
