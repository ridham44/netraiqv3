# NetraIQ Offline (desktop)

A Windows desktop app: camera AI for one office PC, **fully offline**. One double-click starts the backend, the camera AI
and the window. No internet, no cloud server, no website login, no AI service.

Four pages: **Cameras** (live pictures, AI on/off), **Camera analysis** (live view with boxes; per person: name or
Unknown, sitting/standing, action, objects; today's people now / peak / share of time working, sitting, standing),
**Staff** (people, face photos, "people the cameras saw" to identify unknown people), **Setup** (NVR / IP cameras / webcams,
find channels, test connection, rename, areas, office hours, AI cameras at once, device health, PIN, tray, backup/restore).

## How it is built

| Part | What | Where |
|---|---|---|
| Window | Electron, `contextIsolation`, no Node in the page, strict CSP, no remote content (blocked) | `src/main/index.ts` |
| Pages | React + Tailwind (Vite), copied from `web/` and adapted; English + Gujarati (`lib/i18n.ts`) | `src/renderer/` |
| Backend | in the Electron main process; the page talks to it over IPC (`window.netraiq.api`), keeping the v2 `/api/...` names | `src/main/api.ts` |
| Pictures | `127.0.0.1` only, random free port, per-launch token (`?k=`) | `src/main/media.ts` |
| Storage | SQLite `%APPDATA%\NetraIQ Offline\netraiq.db` (migrations at start), photos next to it in `photos\` | `src/main/db.ts` |
| Passwords | NVR / camera passwords encrypted with Windows DPAPI (Electron `safeStorage`) | `src/main/cameras.ts` |
| Camera AI | `engine/` = copy of the v2 `engine/` (same models and rules). Changes: listens on 127.0.0.1 with a token, Ultralytics kept offline (no telemetry, no auto-install). One process per AI camera; started, restarted after a crash, stopped, at most *AI cameras at once* (default 2, or 1 on PCs with fewer than 8 threads) | `engine/`, `src/main/engine.ts` |
| Results | every 20 s the backend reads each engine's `/api/cabin` into `samples`; finished days go to `daily_summaries` (kept forever); samples are deleted after 30 days (setting) | `src/main/engine.ts`, `src/main/index.ts` |
| Faces | staff photos in `photos\staff` + `index.json`, read by the engine's face check; face photos the engines take are imported for "Identify" | `src/main/api.ts` |
| Camera pictures | NVR / camera snapshot address (Digest login), else one frame via the bundled OpenCV (`engine/grab.py`): no ffmpeg needed | `src/main/engine.ts` |

Why Vite instead of a Next.js static export: the v2 pages were client components; all the server parts (Postgres API routes,
login, relay) are replaced by IPC, so Vite + a small hash router was the simplest way to load the pages from local files.

## Run in development

Needs Node 22+ and the v2 engine's Python environment (`d:\Work24\netraiq-v2\engine\.venv`), or set `NETRAIQ_PYTHON`.

```powershell
cd desktop
npm install                   # run from PowerShell or cmd (Git Bash cannot run npm install scripts here)
npx electron-rebuild -f -w better-sqlite3
# models: link the trained models of the v2 engine (nothing is retrained)
New-Item -ItemType Junction -Path engine\models -Target ..\..\..\netraiq-v2\engine\models
npm start                     # builds and opens the window
```

Data in development goes to the same `%APPDATA%\NetraIQ Offline` folder. Logs: `%APPDATA%\NetraIQ Offline\logs\app.log`, each
AI camera's own log in `slots\<camera>\run.log`.

## Build the installer

```powershell
cd desktop
npm run engine:prepare        # embeddable Python 3.12 + the engine's packages (copied from the v2 .venv) + the models
npm run dist                  # -> release\NetraIQ-Offline-Setup-1.0.0.exe
```

The installer is per-user (no administrator needed), adds a Start-menu entry and a desktop icon, and its uninstaller asks
before deleting `%APPDATA%\NetraIQ Offline`. The build is **CPU-only PyTorch** (smaller installer). A PC with an NVIDIA GPU
would use it automatically only with a CUDA build of PyTorch in `python\Lib\site-packages` (Ultralytics picks `cuda:0`
when PyTorch has CUDA); that makes the installer about 2.5 GB bigger.

## Update the models

1. Put the new file into the v2 engine's `models\` (same name, e.g. `posture_cls.pt`), or change the name in
   `engine/cabin.yaml` (`models:`) and in the list in `scripts/prepare-engine.ps1`.
2. `npm run engine:prepare`, then `npm run dist`.
3. Update `engine/LICENSES-MODELS.md`.

On an installed PC, models live in `C:\Users\<user>\AppData\Local\Programs\NetraIQ Offline\resources\engine\models\`;
replacing a file there and restarting the app also works.

## Licences

See `engine/LICENSES-MODELS.md`. **Not for sale until settled:** the Ultralytics YOLO models (AGPL-3.0) and the posture /
activity classifiers (AGPL + dataset licences to confirm). Non-commercial models (SH17 PPE, InsightFace/Adience gender)
are not shipped.
