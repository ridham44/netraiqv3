# NetraIQ v3: WorkPass

Camera AI for offices that runs **fully offline**: people coming in and going out, staff recognised by face,
departments and visit reports. No cloud, no website, no internet needed. Data stays on the office's own machine.

| Folder | What it is |
|---|---|
| [`desktop/`](desktop/) | **NetraIQ WorkPass** for Windows: Electron app + Python AI engine per camera + SQLite. See [desktop/README.md](desktop/README.md) |
| [`desktop/engine/`](desktop/engine/) | The AI engine (YOLO person + pose, ByteTrack, face recognition, counting lines, Intel graphics via OpenVINO) |
| [`desktop/installed-pc-build/`](desktop/installed-pc-build/) | The app as built and patched on the Work24 PC, the patch script and the update / installer scripts (see its README and WORK24-CHANGES.md) |
| [`desktop/DELIVERIES.md`](desktop/DELIVERIES.md) | Every exe handed to a client, and what each version added |
| [`pi/`](pi/) | **WorkPass on Raspberry Pi 5**: the same engine with no screen; the screens open in a browser on a PC. See [pi/README.md](pi/README.md) |

## Important: where the latest app code is

Features added since 21 Dec 2026 (departments, In / Out, department report and PDF, 100 training photos, WorkPass name,
graphics card, ...) exist as patches in [`desktop/installed-pc-build/tools/patch_asar.py`](desktop/installed-pc-build/tools/patch_asar.py),
applied to the built 1.0.1 app. `desktop/src/` is the TypeScript source as of version 1.0.2 and does **not** have them yet.
Build updates with the patch script (see `desktop/DELIVERIES.md`) until those features are moved into `desktop/src/`.

## Not in git

AI models (`desktop/engine/models/`, including the OpenVINO person model), the bundled Python runtime, customer data
and passwords. See [desktop/engine/MODELS.md](desktop/engine/MODELS.md) and [desktop/engine/LICENSES-MODELS.md](desktop/engine/LICENSES-MODELS.md)
(note: the Ultralytics YOLO models are AGPL-3.0).

## History

This repository started on 21 Dec 2026 as a clean copy of NetraIQ v2's `desktop-offline` work. The v2 cloud platform
(dashboard website, edge app, cloud AI engine, database, marketing site) was removed on 30 Dec 2026; it is still in
this repository's git history (commit 3518928 and earlier) if ever needed.
