# NetraIQ Offline 1.0.1: Work24 code

Copy of the code running on this PC, with every change made on 18–21 Dec 2026. AI models (`engine/models`, ~600 MB) and the bundled Python are not copied; they stay in the install folder.

| Folder | What it is | Installed at |
|---|---|---|
| `engine/` | AI engine (Python), **as running now** | `C:\Users\Omfinitive\AppData\Local\Programs\NetraIQ Offline\resources\engine\` |
| `engine-original/` | AI engine as shipped (before changes) | same folder, `*.bak-original` files |
| `app/` | App window + background (built JavaScript), **as running now** | packed in `...\resources\app.asar` |
| `app-original/` | App as shipped | `...\resources\app.asar.bak-original` |
| `tools/` | Scripts used to patch, test and measure | — |

The app code is built, minified JavaScript (`dist/main/index.js`, `dist/renderer/assets/index-BzumLYlf.js`); the original TypeScript source is not on this PC. Changes made here should be moved into the real source repository, or a reinstall/update will undo them.

## Engine settings changed (`engine/cabin.yaml`)
- `objects.enabled: false`, `features.actions: false`: person detection and face identification only
- `scheduler.idle_motion`: person model runs only when the picture moves (plus once a second)
- `faces.recogniser: sface` (light model), `faces.good_yaw: 0.6` (side faces up to ~45° count)
- `alerts.face_every_s: 0.5`: face check every 0.5 s per person
- `count_out: false`: only people coming in are recorded

## Rebuild and install the app
```
python -I tools\patch_asar.py "<install>\resources\app.asar.bak-original" app.patched.asar
```
Close NetraIQ, copy `app.patched.asar` over `<install>\resources\app.asar`, start NetraIQ. All app changes are the `one(...)` replacements in `patch_asar.py`. Use the bundled Python: `<install>\resources\python\python.exe`.

## Useful tools
- `staff_selftest.py [sface|auraface]`: checks every enrolled staff photo (face found? matches own person? confused with someone else?). Run after uploading staff photos.
- `measure_load.ps1`, `watch_pass.ps1`: CPU load, idle vs people in view.
- `set_main_stream.py <db> on|off`: Entry camera AI on the main (1080p) or sub (704×576) stream. App must be closed.
- `reset_people.py <data folder>`: clears all people data and keeps staff faces, with a backup first. App must be closed.
