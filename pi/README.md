# NetraIQ WorkPass on Raspberry Pi

Task: run the WorkPass backend on a Raspberry Pi (no screen), and open the WorkPass screens on a PC at
`http://localhost`.

```
 NVR + cameras ──► Raspberry Pi: WorkPass backend (pi/backend/server.js, systemd service "workpass")
                     - the same engine as the Windows app: cameras, AI, faces, departments, reports
                     - database and photos in /var/lib/workpass
                     - API  POST /ipc   pictures  GET /media/...   (port 8080, secret token)
                          │ office network
                          ▼
 Manager's PC: pi/frontend/serve.py  →  browser at http://localhost:5180  (the same WorkPass screens)
```

Nothing goes to the cloud. The PC only shows the screens; all work and data stay on the Pi.

## How it works

- **Backend** (`backend/server.js`): loads the WorkPass desktop app's main process (`app/dist/main/index.js`)
  unchanged, with small stand-ins for the window parts of Electron (no window, tray, dialogs). Passwords are
  encrypted with a key kept in the data folder. It offers the engine's API (`/ipc`, the same calls the desktop
  window makes) and its picture server (`/media/...`, including live video) on the network, behind a token.
- **Screens** (`frontend/serve.py`, Python standard library only): serves the WorkPass screens on this PC,
  adds `workpass-shim.js` (which gives the screens the `window.netraiq.api` they expect) and forwards `/ipc`
  and `/media/` to the Pi, adding the token.
- **Database library**: the bundled better-sqlite3 is an N-API build with a prebuilt `linux-arm64` binary, so
  it runs on the Pi's Node.js without compiling.

## Status

| Step | State |
| --- | --- |
| Backend runs the WorkPass engine without a window | Done; tested on Windows (Electron's Node) on a copy of the Work24 data |
| API over the network with token (401 without it) | Done; tested |
| Screens on localhost: All cameras, Staff, Department report, photos | Done; tested in Edge against the headless backend |
| Pi installer (`deploy/install.sh`), service, Python packages | **Installed on the Work24 Pi 5 (24 Dec 2026)**: service active, health OK |
| Screens on the PC with the real Pi | **Working**: 30 staff, 11 of 12 cameras with live pictures from the NVR via the Pi |
| AI engine on the Pi (speed, how many AI cameras) | To test on the Pi (AI is off on all cameras so far) |

Lessons from the first install (all handled by `install.sh` now):
- Debian's own `nodejs` 20 crashes (segmentation fault) with the database library; the installer tests every
  Node.js it finds and uses one that works (the Pi had the official Node 22 in `/opt/node`).
- PyPI's PyTorch for aarch64 is the CUDA build (~490 MB + NVIDIA packages); use the CPU build. `requirements-pi.txt`
  pins it and is installed with `--no-deps`, without `opencv-python` (OpenCV 5 would replace the system OpenCV 4).
- AI cameras on the Pi should use the NVR's sub-stream (subtype=1, 704x576): the 1080p main stream over Wi-Fi gave
  0.1-0.3 pictures/s; the sub-stream over TCP gives about 1/s at rest and more when someone is in view.
- Camera video must go over TCP (OPENCV_FFMPEG_CAPTURE_OPTIONS=rtsp_transport;tcp, set in the service and before
  OpenCV loads in the engine): Wi-Fi drops UDP packets ("bad cseq" in the log).
- On weak Wi-Fi, put the wheels on the Pi's drive (`wheels/` next to the installer) so nothing big crosses the
  network.
| Pi's own camera module (picamera2) | To test (the Pi on the old drive reported both OV5647 cameras failing) |
| PDF export of reports | Not available on the Pi yet: it needs a browser engine to print, so the Download PDF button does nothing there for now |
| Move the Work24 data from Windows to the Pi | `install.sh <data folder>`; put the NVR password in `nvr-password.pending` once |

## Build (on the Windows PC)

```powershell
powershell -ExecutionPolicy Bypass -File pi\build.ps1 -Version 1.0.1-w24.pi
```

Makes `pi\dist\workpass-pi.tar.gz` (about 150 MB: engine, AI models, database library, installer) and
`pi\frontend\renderer\` (the screens for this PC). Built from the installed WorkPass, so the Pi gets exactly
the same version.

## Install on the Pi (Raspberry Pi OS 64-bit)

```bash
mkdir workpass && tar -xzf workpass-pi.tar.gz -C workpass && cd workpass
sudo bash deploy/install.sh                    # or: sudo bash deploy/install.sh /path/to/workpass-data
curl http://localhost:8080/health              # {"ok":true,...}
```

The installer prints the token for the PC. Logs: `journalctl -u workpass -f`. It starts at every power-on.

## Open the screens on this PC

```powershell
& "$env:LOCALAPPDATA\Programs\NetraIQ Offline\resources\python\python.exe" pi\frontend\serve.py `
    --backend http://work24rspi.local:8080 --token <token from the Pi>
# then open http://localhost:5180
```

## Test on one Windows PC (no Pi needed)

Backend with Electron's Node on a copy of the data, then the screens:

```powershell
$env:ELECTRON_RUN_AS_NODE=1; $env:WORKPASS_APP="pi\backend\app"; $env:WORKPASS_DATA="<copy of the data>"
$env:WORKPASS_HOST="127.0.0.1"; $env:WORKPASS_PORT=8090; $env:WORKPASS_TOKEN="test"
& "$env:LOCALAPPDATA\Programs\NetraIQ Offline\NetraIQ Offline.exe" pi\backend\server.js
python pi\frontend\serve.py --backend http://127.0.0.1:8090 --token test
```

Use a copy of the data without `nvr-password.pending`, so the test does not log in to the NVR.

## Next steps

1. Write Raspberry Pi OS 64-bit to a memory card, boot the Pi, copy the bundle and run `install.sh`.
2. Import the Work24 data (with the NVR password file) and check pictures, AI on 1 to 4 cameras, faces.
3. Measure CPU and temperature with AI on; set how many AI cameras the Pi can run.
4. PDF export on the Pi (headless Chromium) and a login page for the screens.
5. A ready-made disk image for new sites.
