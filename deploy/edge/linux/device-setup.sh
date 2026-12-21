#!/usr/bin/env bash
# Sets up the installed NetraIQ edge app on a Linux PC or Raspberry Pi 5. Run (as root) by install-pi.sh after it
# unpacked the ready-to-run app to /opt/netraiq (its own Node.js, Python with the AI libraries, models and ffmpeg:
# nothing is built or downloaded here).
#   bash /opt/netraiq/deploy/edge/linux/device-setup.sh --server https://... [--setup-code K7Q2-M9XF] [--no-service] [--stay-online]
# 1. the setup code from the website -> this device's token (an update keeps the token it has)
# 2. edge/.env: server, token, the app's own ffmpeg and Python (only root and the service user can read it)
# 3. checks that the AI engine loads
# 4. the service "netraiq-edge" (user "netraiq", starts with the device, restarts after a crash) and starts it
set -euo pipefail
SERVER="" CODE="" SERVICE=1 STAY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --server) SERVER="${2%/}"; shift 2 ;;
    --setup-code) CODE="$2"; shift 2 ;;
    --no-service) SERVICE=0; shift ;;
    --stay-online) STAY=1; shift ;;
    *) shift ;;                                                      # options of the old installer: ignored
  esac
done
[[ "$SERVER" =~ ^https?:// ]] || { echo "--server: the website's address, e.g. https://netraiq.example.com"; exit 2; }
[ "$(id -u)" = 0 ] || { echo "Run as root (sudo)."; exit 1; }
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
EDGE="$ROOT/edge" NODE="$ROOT/runtime/node/bin/node" PY="$ROOT/runtime/python/bin/python3" FFMPEG="$ROOT/runtime/ffmpeg/ffmpeg"
exec > >(tee -a "$ROOT/install.log") 2>&1
echo "---- $(date '+%F %T') device-setup.sh, version $(cat "$ROOT/VERSION" 2>/dev/null)"
step() { printf '\n\033[36m==> %s\033[0m\n' "$1"; }

step "1/4 connect to $SERVER"
TOKEN=""
[ -f "$EDGE/.env" ] && TOKEN=$(sed -n 's/^[[:space:]]*EDGE_TOKEN[[:space:]]*=[[:space:]]*//p' "$EDGE/.env" | head -1)
if [ -n "$CODE" ]; then
  BODY=$(printf '{"code":"%s"}' "$(printf '%s' "$CODE" | tr -cd 'A-Za-z0-9-' | tr a-z A-Z)")
  REPLY=$("$NODE" -e '
    fetch(process.argv[1] + "/api/edge/pair", { method: "POST", headers: { "content-type": "application/json" }, body: process.argv[2] })
      .then(async (r) => { const j = await r.json().catch(() => ({})); console.log(JSON.stringify({ status: r.status, ...j })); })
      .catch((e) => { console.log(JSON.stringify({ status: 0, error: "Could not reach the website: " + e.message })); });' "$SERVER" "$BODY")
  field() { "$NODE" -e 'const j = JSON.parse(process.argv[1]); process.stdout.write(String(j[process.argv[2]] ?? ""));' "$REPLY" "$1"; }
  [ "$(field status)" = 200 ] || { echo "Setup code not accepted: $(field error)"; exit 1; }
  TOKEN=$(field token)
  echo "connected as edge device '$(field name)'"
elif [ -n "$TOKEN" ]; then echo "update: keeping this device's connection"; fi
[[ "$TOKEN" =~ ^nqe_[A-Za-z0-9_-]{20,100}$ ]] || { echo "No setup code: give --setup-code (from the website)."; exit 2; }

step "2/4 settings (edge/.env) and the service user"
id netraiq >/dev/null 2>&1 || useradd --system --home-dir "$ROOT" --no-create-home --shell /usr/sbin/nologin netraiq
for g in video render; do getent group "$g" >/dev/null && usermod -aG "$g" netraiq; done      # webcams
KEEP=""
[ -f "$EDGE/.env" ] && KEEP=$(grep -v -E '^[[:space:]]*(EDGE_SERVER|EDGE_TOKEN|FFMPEG|EDGE_PYTHON)[[:space:]]*=|^# NetraIQ edge device settings' "$EDGE/.env" || true)
umask 077
{ echo "# NetraIQ edge device settings (written by the installer). Keep this file private: the token is this device's password."
  echo "EDGE_SERVER=$SERVER"; echo "EDGE_TOKEN=$TOKEN"; echo "FFMPEG=$FFMPEG"; echo "EDGE_PYTHON=$PY"
  [ -n "$KEEP" ] && echo "$KEEP"; } > "$EDGE/.env"
umask 022
mkdir -p "$EDGE/data"
chown -R root:root "$ROOT"; chown -R netraiq:netraiq "$EDGE/data"; chown netraiq:netraiq "$EDGE/.env"; chmod 600 "$EDGE/.env"
# the engine writes small files next to its models (exports, caches)
chown -R netraiq:netraiq "$ROOT/engine/models"
echo "written"

step "3/4 AI engine check"
"$PY" -c "import cv2, ultralytics, mediapipe, torch, flask, yaml, psutil; print('AI engine ok: OpenCV', cv2.__version__, '| Ultralytics', ultralytics.__version__)"
"$NODE" -e "require('$EDGE/node_modules/sharp')" && echo "edge app ok"

[ $STAY = 1 ] && [ -f "$ROOT/deploy/pi/stay-online.sh" ] && bash "$ROOT/deploy/pi/stay-online.sh"

if [ $SERVICE = 0 ]; then printf '\nDone (no service). Start by hand:  sudo -u netraiq %s %s/app/main.js\n' "$NODE" "$EDGE"; exit 0; fi
step "4/4 service netraiq-edge"
cat > /etc/systemd/system/netraiq-edge.service <<EOF
[Unit]
Description=NetraIQ edge app (camera AI for the NetraIQ website)
After=network-online.target
Wants=network-online.target

[Service]
User=netraiq
SupplementaryGroups=video
WorkingDirectory=$EDGE
ExecStart=$NODE $EDGE/app/main.js
Restart=always
RestartSec=10
KillMode=control-group
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now netraiq-edge >/dev/null
systemctl restart netraiq-edge
sleep 12
(cd "$EDGE" && sudo -u netraiq "$NODE" app/cli.js status) || true
printf '\n\033[32mDone. NetraIQ Edge runs now and starts with this device.\033[0m\n'
echo "  logs: journalctl -u netraiq-edge -f      stop / start: sudo systemctl stop|start netraiq-edge"
