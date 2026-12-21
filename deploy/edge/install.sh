#!/usr/bin/env bash
# NetraIQ edge device installer for a Raspberry Pi 5 (64-bit Raspberry Pi OS) or any Debian / Ubuntu PC.
#
# Normally started by the one-line installer the website shows (deploy/edge/get-pi.sh, published as
# https://<server>/downloads/install-pi.sh). By hand, from the NetraIQ folder:
#   bash deploy/edge/install.sh --server https://netraiq.example.com --setup-code K7Q2-M9XF
#   bash deploy/edge/install.sh --server https://netraiq.example.com --token nqe_...
#
# --setup-code is the one-time code the website shows (Setup > Edge devices); it is exchanged for the device's token.
# Run again without code or token to update a device that is set up already (it keeps its token).
# A log is written to install.log next to this folder's edge/ and engine/.
# Options:
#   --profile pi5|pc     which AI packages to install (default: pi5 on a Raspberry Pi, else pc)
#   --no-service         do not install / start the systemd service
#   --skip-models        do not download the AI models
#   --stay-online        also run deploy/pi/stay-online.sh (Pi: no sleep, Wi-Fi watchdog, hardware watchdog)
# What it does (safe to run again): apt packages (Python, OpenCV, ffmpeg, Pi camera), Node.js 22 if missing or
# older than 20, edge/.env, the edge app, the AI engine's Python environment, the models, and the service
# "netraiq-edge" that starts with the computer and restarts on failure.
set -euo pipefail

SERVER="" TOKEN="" CODE="" PROFILE="" SERVICE=1 MODELS=1 STAY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --server) SERVER="${2%/}"; shift 2 ;;
    --token) TOKEN="$2"; shift 2 ;;
    --setup-code) CODE="$2"; shift 2 ;;
    --profile) PROFILE="$2"; shift 2 ;;
    --no-service) SERVICE=0; shift ;;
    --skip-models) MODELS=0; shift ;;
    --stay-online) STAY=1; shift ;;
    *) echo "unknown option: $1"; exit 2 ;;
  esac
done
[[ "$SERVER" =~ ^https?:// ]] || { echo "--server: the website's address, e.g. https://netraiq.example.com"; exit 2; }

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
EDGE="$ROOT/edge" ENGINE="$ROOT/engine"
exec > >(tee -a "$ROOT/install.log") 2>&1                            # everything also goes to install.log
echo "---- $(date '+%F %T') install.sh"

if [ -z "$TOKEN" ] && [ -z "$CODE" ] && [ -f "$EDGE/.env" ]; then     # update of a device that is set up already
  TOKEN=$(sed -n 's/^[[:space:]]*EDGE_TOKEN[[:space:]]*=[[:space:]]*//p' "$EDGE/.env" | head -1)
  [ -n "$TOKEN" ] && echo "keeping this device's token (update)"
fi
if [ -n "$CODE" ]; then                                              # one-time code from the website -> token
  echo "exchanging the setup code with $SERVER ..."
  BODY=$(printf '{"code":"%s"}' "$(printf '%s' "$CODE" | tr -cd 'A-Za-z0-9 -')")
  REPLY=$(curl -sS -X POST -H 'Content-Type: application/json' -d "$BODY" -w '\n%{http_code}' "$SERVER/api/edge/pair") \
    || { echo "Could not reach $SERVER: check the internet connection."; exit 1; }
  STATUS=${REPLY##*$'\n'}; JSON=${REPLY%$'\n'*}
  # read one text field of the JSON reply (no python3 needed: it may not be installed yet)
  field() { printf '%s' "$JSON" | sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" | head -1; }
  if [ "$STATUS" != 200 ]; then echo "Setup code not accepted: $(field error)"; exit 1; fi
  TOKEN=$(field token)
  echo "connected as edge device '$(field name)'"
fi
[[ "$TOKEN" =~ ^nqe_[A-Za-z0-9_-]{20,100}$ ]] || { echo "No valid token: give --setup-code (from the website) or --token (starts with nqe_)."; exit 2; }
IS_PI=0; grep -qi "raspberry pi" /proc/device-tree/model 2>/dev/null && IS_PI=1
[ -n "$PROFILE" ] || PROFILE=$([ $IS_PI = 1 ] && echo pi5 || echo pc)
RUN_USER="${SUDO_USER:-$USER}"
step() { printf '\n\033[36m==> %s\033[0m\n' "$1"; }

step "1/6 system packages"
PKGS="python3-venv python3-pip python3-opencv ffmpeg curl ca-certificates xz-utils"
[ $IS_PI = 1 ] && PKGS="$PKGS python3-picamera2"
sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends $PKGS
sudo usermod -aG video "$RUN_USER" || true                       # webcams and the Pi camera

step "2/6 Node.js"
need_node=1
if command -v node >/dev/null; then [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] && need_node=0; fi
if [ $need_node = 1 ]; then
  case "$(uname -m)" in aarch64|arm64) ARCH=arm64 ;; x86_64) ARCH=x64 ;; *) echo "unsupported processor $(uname -m)"; exit 1 ;; esac
  BASE="https://nodejs.org/dist/latest-v22.x"
  FILE=$(curl -fsSL "$BASE/SHASUMS256.txt" | awk -v a="linux-$ARCH.tar.xz" '$2 ~ a"$" {print $2; exit}')
  SUM=$(curl -fsSL "$BASE/SHASUMS256.txt" | awk -v f="$FILE" '$2 == f {print $1}')
  TMP=$(mktemp -d); curl -fsSL -o "$TMP/$FILE" "$BASE/$FILE"
  echo "$SUM  $TMP/$FILE" | sha256sum -c - >/dev/null || { echo "Node.js download checksum mismatch"; exit 1; }
  sudo rm -rf /opt/node && sudo mkdir -p /opt/node && sudo tar -xJf "$TMP/$FILE" -C /opt/node --strip-components=1
  sudo ln -sf /opt/node/bin/node /usr/local/bin/node; sudo ln -sf /opt/node/bin/npm /usr/local/bin/npm; rm -rf "$TMP"
fi
echo "node $(node -v)"

step "3/6 settings (edge/.env) and edge app"
ENVF="$EDGE/.env"; KEEP=""
[ -f "$ENVF" ] && KEEP=$(grep -vE '^\s*(EDGE_SERVER|EDGE_TOKEN|#)' "$ENVF" || true)
umask 077
{ echo "# NetraIQ edge device settings (written by deploy/edge/install.sh). Keep private: the token is this device's password."
  echo "EDGE_SERVER=$SERVER"; echo "EDGE_TOKEN=$TOKEN"; [ -n "$KEEP" ] && echo "$KEEP"; } > "$ENVF"
umask 022
chown "$RUN_USER" "$ENVF" 2>/dev/null || true
systemctl is-active --quiet netraiq-edge 2>/dev/null && sudo systemctl stop netraiq-edge   # re-install: stop it first
(cd "$EDGE" && npm ci --ignore-scripts --no-audit --no-fund && npm run build && node dist/cli/cli.js check)

step "4/6 AI engine (Python environment; on a Pi this takes 10-20 minutes)"
[ -x "$ENGINE/.venv/bin/python" ] || python3 -m venv --system-site-packages "$ENGINE/.venv"
PY="$ENGINE/.venv/bin/python"
"$PY" -m pip install --upgrade pip wheel
"$PY" -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
REQ="$ENGINE/requirements-$([ "$PROFILE" = pi5 ] && echo pi || echo pc).txt"
"$PY" -m pip install -r "$REQ"
"$PY" -c "import cv2, ultralytics, torch, flask, yaml; print('engine ok: OpenCV', cv2.__version__, '| Ultralytics', ultralytics.__version__, '| torch', torch.__version__)"

if [ $MODELS = 1 ]; then
  step "5/6 AI models"
  (cd "$ENGINE" && "$PY" -I tools/fetch_models.py) || echo "some models failed to download: run it again later (tools/fetch_models.py)"
  [ "$PROFILE" = pc ] && { (cd "$ENGINE" && "$PY" -I tools/export_openvino.py) || echo "OpenVINO export failed: the standard models are used"; }
fi
chown -R "$RUN_USER" "$EDGE" "$ENGINE" 2>/dev/null || true

[ $STAY = 1 ] && sudo bash "$ROOT/deploy/pi/stay-online.sh"

if [ $SERVICE = 0 ]; then
  printf '\nDone (no service). Start by hand:  cd %s && node dist/main.js\n' "$EDGE"; exit 0
fi
step "6/6 service netraiq-edge"
sudo tee /etc/systemd/system/netraiq-edge.service >/dev/null <<EOF
[Unit]
Description=NetraIQ edge app (camera AI for the NetraIQ website)
After=network-online.target
Wants=network-online.target

[Service]
User=$RUN_USER
SupplementaryGroups=video
WorkingDirectory=$EDGE
ExecStart=$(command -v node) $EDGE/dist/main.js
Restart=always
RestartSec=10
KillMode=control-group
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now netraiq-edge
sudo systemctl restart netraiq-edge
sleep 15
(cd "$EDGE" && node dist/cli/cli.js status) || true
printf '\n\033[32mDone. The edge app runs now and starts with the computer.\033[0m\n'
echo "  status: cd edge && node dist/cli/cli.js status    logs: journalctl -u netraiq-edge -f"
echo "  stop / start: sudo systemctl stop|start netraiq-edge"
