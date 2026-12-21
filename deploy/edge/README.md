# Edge device: install and run

The edge device is the computer next to the cameras: an office PC (Windows or Linux) or a Raspberry Pi 5. It runs
the edge app (`edge/`, Node) and, per camera with AI switched on, the AI engine (`engine/`, Python). It only makes
outgoing HTTPS connections to the NetraIQ server.

## Before you start

- On the website: **Setup → Edge devices → Add edge device**. Copy the token (shown once) and the server address.
  Lost the token? **New token** on the same page, then run the installer again.
- The device must reach the cameras (same network as the NVR / Wi-Fi cameras, or the webcam plugged in) and the
  website's address.
- Disk: about 3 GB (Python packages and models). Memory: 4 GB or more; each camera's AI uses about 600-900 MB.

## Install

Windows (PowerShell **as Administrator**, in the NetraIQ folder):

```powershell
powershell -ExecutionPolicy Bypass -File deploy\edge\install.ps1 -Server https://netraiq.example.com -Token nqe_...
```

Options: `-NoService` (no start-up task; start it by hand), `-SkipModels`, `-SkipOpenVino`.
Needs `winget` (Windows 10 / 11) when Node.js, Python 3.12 or ffmpeg are missing.

Raspberry Pi 5 / Debian / Ubuntu (in the NetraIQ folder, as a user with `sudo`):

```bash
bash deploy/edge/install.sh --server https://netraiq.example.com --token nqe_...
```

Options: `--profile pi5|pc`, `--no-service`, `--skip-models`, `--stay-online` (Pi: never sleep, reconnect Wi-Fi,
reboot if frozen: `deploy/pi/stay-online.sh`).

## Run

| | Windows | Linux / Pi |
|---|---|---|
| status | `cd edge; node dist\cli\cli.js status` | `cd edge && node dist/cli/cli.js status` |
| server and token OK? | `node dist\cli\cli.js check` | `node dist/cli/cli.js check` |
| stop / start | `Stop-ScheduledTask "NetraIQ Edge"` / `Start-ScheduledTask "NetraIQ Edge"` | `sudo systemctl stop\|start netraiq-edge` |
| logs | `edge\data\logs\edge.log` | `journalctl -u netraiq-edge -f` and `edge/data/logs/edge.log` |
| one camera's AI log | `edge\data\slots\<camera>\run.log` | `edge/data/slots/<camera>/run.log` |

Cameras, AI on/off and camera logins are changed on the website only; the device picks them up within 15 s.

## Settings (`edge/.env`)

Written by the installer: `EDGE_SERVER`, `EDGE_TOKEN` (and `FFMPEG` on Windows). Optional lines are listed in
[edge/.env.example](../../edge/.env.example); the most useful is `OPENROUTER_API_KEY`, which turns on the hourly AI
reports and "Ask the AI" on the dashboard.

## Site tuning (optional, `edge/config/`)

Plain text files for one site, read by the edge app. A camera is named by `chNN` (channel NN of the device's NVR),
its id, or its name on the website.

| File | What it does |
|---|---|
| `office_map.yaml` | which camera looks at which room; given to the AI with every report |
| `ai_schedule.yaml` | timed AI sessions, e.g. lunch: AI on the kitchen camera 12:45-14:05, then a lunch report |
| `slot_overrides.yaml` | extra AI settings per camera (table monitor, lunch-food detector, zones) |
| `view_pairs.yaml` | desks seen by two cameras of one room, so one person gets one number |

## How a camera is read

| Camera type | Pictures (every 5 s) | AI video |
|---|---|---|
| NVR / DVR channel (Dahua, Hikvision) | NVR snapshot address | NVR RTSP sub-stream |
| Wi-Fi / IP camera | its snapshot address, else one frame from RTSP with ffmpeg | its RTSP (or MJPEG) address |
| Webcam | from its AI (a webcam can be opened by one program only) | the webcam |

While the AI runs on a camera, its pictures come from the AI process, so the camera is opened only once.
