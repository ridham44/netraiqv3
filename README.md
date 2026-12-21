# NetraIQ

Camera analytics for offices: people, visits, tables and lunch, notifications (falls, unknown people, fire), and
AI reports, on a dashboard website. Cameras are added and managed on the website.

```
 EDGE DEVICE (office PC or Raspberry Pi 5)               SERVER (one machine, Docker)
 ┌──────────────────────────────────────┐  HTTPS out   ┌──────────────────────────────────────┐
 │ NVR / DVR, Wi-Fi / IP cameras, webcams│ ───────────► │ web  (Next.js)   pages + API (/api/*) │
 │ edge app (Node)  + AI engine (Python) │ /api/edge/*  │                                       │
 └──────────────────────────────────────┘              │ db   (PostgreSQL)                     │
                                                        └──────────────────────────────────────┘
```

- The edge device only makes outgoing connections, so it works behind any office router. The server never
  connects to it; live pictures are pushed to the server and relayed to the browser.
- One app serves the pages and the API (`/api/*`); only the API talks to the database. Browsers and edge devices
  talk to the API.
- Each company sees only its own cameras and data. Camera passwords are stored encrypted and only sent to the edge
  device that uses them.

| Folder | What it is |
|---|---|
| `web/` | The website and its API (Next.js): pages in `app/`, API routes in `app/api/` with their code in `server/` (logins, cameras and edge devices, live data, reports, video relay) |
| `db/migrations/` | Database schema; the website applies new files at start-up |
| `edge/` | Edge app (Node): gets its cameras from the server, takes pictures, runs the AI per camera, AI reports |
| `engine/` | AI engine (Python, YOLO + MediaPipe): one process per camera, started by the edge app |
| `deploy/` | Edge installers (Windows, Raspberry Pi / Linux) and Pi helpers |

## 1. Server

Needs Docker with Docker Compose and about 2 GB of free memory while building.

```bash
cp .env.example .env          # then fill in the passwords and secrets (see the comments in it)
docker compose --env-file .env up -d --build
```

Open `http://<server>:3000` and sign in with `DASHBOARD_USER` / `DASHBOARD_PASSWORD`.

- For use over the internet put HTTPS in front of port 3000 (Caddy, nginx, a cloud load balancer...). The edge
  devices and browsers use that address. Example with Caddy: `netraiq.example.com { reverse_proxy 127.0.0.1:3000 }`.
  Proxies must not buffer responses (live video): Caddy does not; for nginx add `proxy_buffering off;`.
- Existing PostgreSQL instead of the `db` container (e.g. a managed database): see
  [docker-compose.external-db.yml](docker-compose.external-db.yml) (`COMPOSE_FILE`, `DATABASE_URL`, `DATABASE_SSL`
  in `.env`). The website creates its tables in that database at start-up.
- Super-admin panel on its own address: set `SUPERADMIN_HOST` in `.env` (e.g. `superadmin.netraiq.example.com`, also
  pointed at the proxy). Only the super-admin can sign in there; the company site's address has no panel.
- The database stays in the Docker volume `netraiq_pgdata`. Backup: `docker compose exec db pg_dump -U netraiq netraiq > backup.sql`.
- Update: `git pull && docker compose --env-file .env up -d --build` (database changes apply by themselves).
- Logs: `docker compose logs -f web`.
- Run the website as one long-lived server (this Docker image or `npm start`), not on serverless hosting: the live
  video relay keeps the latest pictures in memory.

## 2. Cameras (on the website)

Sign in as the company owner or an admin and open **Setup**:

1. **Edge devices → Add edge device.** Name it, pick *PC* or *Raspberry Pi 5*. It shows a token **once** and the
   install command for that device.
2. **NVR / DVR hubs → Add NVR / DVR** (Dahua / CP Plus, Hikvision, or another brand with address patterns): its IP
   address on the edge device's network, login and number of channels. Every channel becomes a camera; rename or
   switch off the ones you do not need.
3. **Wi-Fi / IP camera**: its RTSP address (write `{password}` where the password goes) and/or a snapshot address.
   **Webcam**: its number on the edge device (0 = first).
4. On the **Cameras** page switch **AI** on for the cameras to analyse (each edge device runs at most its
   "AI cameras at once").

Changes reach the edge device within 15 seconds; nothing needs to be done on the device.

## 3. Edge device

**Raspberry Pi / Debian / Ubuntu, the easy way:** on the device run the line the website shows, e.g.
`curl -fsSL https://<server>/downloads/install-pi.sh | sudo bash -s -- --setup-code K7Q2-M9XF`. It downloads the
edge app to `/opt/netraiq`, installs everything and the `netraiq-edge` service. The same line without
`--setup-code` updates the device.

**Windows PC, the easy way:** on the PC download `https://<server>/downloads/NetraIQ-Edge-Setup.exe` (the website
links it when you add an edge device), run it and enter the **setup code** the website showed (e.g. `K7Q2-M9XF`,
valid 7 days, works once). It installs everything to `C:\NetraIQ` and starts with the computer; nothing else to do.
Run it again later to update the PC (leave the code empty). Uninstall: Windows Settings > Apps > NetraIQ Edge.
Building the installers: `deploy\edge\windows\build.ps1` (needs Inno Setup 6) makes `NetraIQ-Edge-Setup.exe`,
`netraiq-edge.tar.gz` and `install-pi.sh` in `deploy\edge\windows\Output\`; copy them to the server's `downloads/`
folder (served at `https://<server>/downloads/`).

**By hand** (Raspberry Pi, or Windows without the installer): copy this repository to the device (git clone or a
zip), then run the command the website showed:

**Windows PC** (PowerShell as Administrator, in the NetraIQ folder):
```powershell
powershell -ExecutionPolicy Bypass -File deploy\edge\install.ps1 -Server https://netraiq.example.com -Token nqe_...
```

**Raspberry Pi 5** (64-bit Raspberry Pi OS) **or Debian / Ubuntu PC** (in the NetraIQ folder):
```bash
bash deploy/edge/install.sh --server https://netraiq.example.com --token nqe_...
```

The installer sets up Node.js, Python, ffmpeg, the AI engine and its models, checks the token with the server, and
installs a service that starts with the computer ("NetraIQ Edge" task on Windows, `netraiq-edge` on Linux).
It is safe to run again (e.g. after a new token). Details and options: [deploy/edge/README.md](deploy/edge/README.md).

Rough capacity: a recent office PC runs the AI on 2-4 cameras at once; a Raspberry Pi 5 on 1 (2 with an AI HAT).
Pictures (no AI) work for many more.

## 4. Development

```bash
docker compose --env-file .env up -d db                  # PostgreSQL only (127.0.0.1:55440)
cd web && npm ci && npm run dev -- -p 3000                # website + API (reads ../.env: DATABASE_URL, AUTH_SECRET...)
cd web && node test/e2e.mjs http://127.0.0.1:3000 <DASHBOARD_PASSWORD> <SUPERADMIN_PASSWORD>   # end-to-end tests
```

The edge app runs on a development machine too (`cd edge && npm ci && npm run build && node dist/main.js` with an
`edge/.env`); it only needs the server address and a token.
