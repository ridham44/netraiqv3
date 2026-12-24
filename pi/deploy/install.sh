#!/usr/bin/env bash
# Installs the NetraIQ WorkPass backend on a Raspberry Pi (Raspberry Pi OS 64-bit, Bookworm or newer).
# Run from the unpacked bundle:   tar -xzf workpass-pi.tar.gz -C workpass && cd workpass && sudo bash deploy/install.sh
# Optional: copy existing WorkPass data (a folder with netraiq.db, photos/, slots/) with:  sudo bash deploy/install.sh /path/to/data
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
HERE="$(cd "$(dirname "$0")/.." && pwd)"
DEST=/opt/workpass
DATA=/var/lib/workpass
SVC_USER=workpass
IMPORT="${1:-}"

echo "== this Pi"
echo "   model : $(tr -d '\0' < /proc/device-tree/model 2>/dev/null || echo unknown)"
echo "   system: $(. /etc/os-release; echo "$PRETTY_NAME") $(uname -m), $(awk '/MemTotal/ {printf "%.1f GB RAM", $2/1048576}' /proc/meminfo)"
echo "   name  : $(hostname)   addresses: $(hostname -I)"

echo "== 0/6 switch off the older NetraIQ cloud edition (disabled, not deleted)"
OLD=$(systemctl list-units --all --plain --no-legend 'cabin-slot*' 'netraiq*' 'nvr*' 2>/dev/null | awk '{print $1}' | grep -v '^workpass' || true)
if [ -n "$OLD" ]; then
  echo "$OLD" | sed 's/^/   stopping /'
  systemctl disable --now $OLD >/dev/null 2>&1 || true
  echo "   (turn them back on with: sudo systemctl enable --now <name>)"
else
  echo "   none found"
fi

echo "== 1/6 system packages (needs internet)"
[ "$(uname -m)" = aarch64 ] || echo "   note: $(uname -m); WorkPass Pi is built for 64-bit Raspberry Pi OS (aarch64)"
apt-get update -qq
apt-get install -y -qq nodejs python3-venv python3-pip python3-opencv python3-numpy python3-yaml python3-flask \
  python3-requests python3-psutil ffmpeg avahi-daemon >/dev/null
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "   Node.js 18 or newer is needed (found ${NODE_MAJOR}). Install it from NodeSource or nodejs.org, then run again."
  exit 1
fi

echo "== 2/6 service user and folders"
id -u "$SVC_USER" >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin "$SVC_USER"
usermod -aG video "$SVC_USER" || true                    # the Pi's own camera
mkdir -p "$DEST" "$DATA"
cp -r "$HERE/backend/." "$DEST/"
# Pick a Node.js that can load the database library. Debian's own nodejs 20 (/usr/bin/node) crashes with it
# (segmentation fault); the official Node 22 build works. Test each one instead of trusting the first.
NODE=""
for n in /usr/local/bin/node /opt/node/bin/node /usr/bin/node; do
  [ -x "$n" ] || continue
  if (cd "$DEST/app" && "$n" -e "const D=require('./node_modules/better-sqlite3'); new D('/tmp/wp-node-test.db').prepare('select 1').get()") >/dev/null 2>&1; then
    NODE="$n"; break
  fi
  echo "   $n ($($n -v)) cannot load the database library, skipped"
done
rm -f /tmp/wp-node-test.db
if [ -z "$NODE" ]; then
  echo "   No working Node.js found. Install Node 22 from https://nodejs.org (linux-arm64) into /opt/node, then run again."
  exit 1
fi
echo "   using Node.js $NODE ($($NODE -v))"

echo "== 3/6 Python for the AI engine (takes a while the first time)"
[ -x "$DEST/venv/bin/python" ] || python3 -m venv --system-site-packages "$DEST/venv"
PIP="$DEST/venv/bin/pip"
if ls "$HERE"/wheels/*.whl >/dev/null 2>&1; then
  echo "   from the wheels/ folder in the bundle (no internet needed)"
  "$PIP" install -q --no-index --no-deps "$HERE"/wheels/*.whl
else
  echo "   downloading (CPU build of PyTorch; slow Wi-Fi: copy a wheels/ folder instead)"
  "$PIP" install -q --retries 10 --timeout 60 --no-deps --extra-index-url https://download.pytorch.org/whl/cpu \
    -r "$HERE/deploy/requirements-pi.txt"
fi
"$DEST/venv/bin/python" -c "import torch, ultralytics, cv2, lap; print('   AI packages OK: torch', torch.__version__, '| ultralytics', ultralytics.__version__, '| OpenCV', cv2.__version__)"

echo "== 4/6 data"
if [ -n "$IMPORT" ]; then
  if [ -f "$DATA/netraiq.db" ]; then
    BK="$DATA.backup-$(date +%Y%m%d-%H%M%S)"; mv "$DATA" "$BK"; mkdir -p "$DATA"; echo "   old data moved to $BK"
  fi
  case "$IMPORT" in
    *.tar.gz|*.tgz) tar -xzf "$IMPORT" -C "$DATA" ;;     # workpass-data.tar.gz made on the Windows PC
    *) cp -r "$IMPORT/." "$DATA/" ;;
  esac
  echo "   imported $IMPORT ($(du -sh "$DATA" | cut -f1))"
fi
chown -R "$SVC_USER:$SVC_USER" "$DATA"
chmod 700 "$DATA"

echo "== 5/6 secret for the PC that shows the screens"
if [ ! -f /etc/workpass.env ]; then
  echo "WORKPASS_TOKEN=$(head -c 32 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 32)" > /etc/workpass.env
  chmod 600 /etc/workpass.env
fi

echo "== 6/6 start at power-on"
sed "s#^ExecStart=.*#ExecStart=$NODE $DEST/server.js#" "$HERE/deploy/workpass.service" > /etc/systemd/system/workpass.service
chmod 644 /etc/systemd/system/workpass.service
systemctl daemon-reload
systemctl enable --now workpass
sleep 5
echo
echo "WorkPass backend is installed."
echo "  status : systemctl status workpass      logs: journalctl -u workpass -f"
echo "  check  : curl http://localhost:8080/health"
echo "  health : $(curl -s http://localhost:8080/health || echo 'not answering yet, wait a minute')"
echo
echo "  On the Windows PC, start the screens with:"
echo "    --backend http://$(hostname -I | awk '{print $1}'):8080   (or http://$(hostname).local:8080)"
echo "    --token   $(cut -d= -f2 /etc/workpass.env)"
