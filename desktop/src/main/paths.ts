// Where NetraIQ Offline keeps things.
//   data (per Windows user): %APPDATA%\NetraIQ Offline\  netraiq.db, photos\ (staff, faces), slots\ (one folder per AI camera), logs\
//   program (read-only):     resources\engine\ (Python camera AI + models\), resources\python\ (bundled Python)
// In development the engine is desktop/engine (models in desktop/engine/models, see README) and Python is
// desktop/python\python.exe if prepared, else NETRAIQ_PYTHON, else the v2 engine's .venv.
import { app } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";

export const DESKTOP = path.resolve(__dirname, "..", "..");                // desktop/ (dist/main/index.js -> ../..)
export const RES = app.isPackaged ? process.resourcesPath : DESKTOP;
export const ENGINE = path.join(RES, "engine");
export const MODELS = path.join(ENGINE, "models");

export const DATA = app.getPath("userData");                               // %APPDATA%\NetraIQ Offline
export const DB_FILE = path.join(DATA, "netraiq.db");
export const PHOTOS = path.join(DATA, "photos");
export const STAFF_DIR = path.join(PHOTOS, "staff");                       // staff photos + index.json (read by the engine)
export const FACES_DIR = path.join(PHOTOS, "faces");                       // face photos the cameras took
export const CROSS_DIR = path.join(PHOTOS, "crossings");                   // people counter: who crossed a line (YYYYMMDD folders)
export const SLOTS = path.join(DATA, "slots");
export const LOGS = path.join(DATA, "logs");
for (const d of [DATA, PHOTOS, STAFF_DIR, FACES_DIR, CROSS_DIR, SLOTS, LOGS]) fs.mkdirSync(d, { recursive: true });

export function pythonPath(): string {
  const cands = [
    path.join(RES, "python", "python.exe"),
    process.env.NETRAIQ_PYTHON ?? "",
    path.resolve(DESKTOP, "..", "..", "..", "netraiq-v2", "engine", ".venv", "Scripts", "python.exe"),
  ];
  return cands.find((p) => p && fs.existsSync(p)) ?? "python";
}
