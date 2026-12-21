#!/usr/bin/env bash
# NetraIQ one-line installer for a Raspberry Pi 5 (64-bit Raspberry Pi OS) or a Linux PC (Debian / Ubuntu, x86-64).
# Published on the server as https://<server>/downloads/install-pi.sh (built by deploy/edge/windows/build.ps1, which
# fills in the server address). On the device:
#   curl -fsSL https://<server>/downloads/install-pi.sh | sudo bash -s -- --setup-code K7Q2-M9XF     install / connect
#   curl -fsSL https://<server>/downloads/install-pi.sh | sudo bash                                   update
#   curl -fsSL https://<server>/downloads/install-pi.sh | sudo bash -s -- --uninstall                 remove
# It downloads the ready-to-run app for this device (netraiq-edge-linux-x64 or -arm64.tar.gz: its own Node.js, Python
# with the AI libraries, models and ffmpeg; no source code), unpacks it to /opt/netraiq and runs
# deploy/edge/linux/device-setup.sh there, which connects the device and starts the "netraiq-edge" service.
# Options: --setup-code CODE, --server URL, --uninstall, --no-service, --stay-online (Pi: no sleep, Wi-Fi watchdog).
set -euo pipefail

main() {
  local server="__NETRAIQ_SERVER__" dir=/opt/netraiq code="" uninstall=0 extra=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --setup-code) code="$2"; shift 2 ;;
      --server) server="${2%/}"; shift 2 ;;
      --dir) dir="$2"; shift 2 ;;
      --uninstall) uninstall=1; shift ;;
      *) extra+=("$1"); shift ;;
    esac
  done
  [ "$(id -u)" = 0 ] || { echo "Run it with sudo:  curl -fsSL $server/downloads/install-pi.sh | sudo bash -s -- --setup-code <code>"; exit 1; }

  if [ $uninstall = 1 ]; then
    echo "==> removing NetraIQ Edge"
    systemctl disable --now netraiq-edge 2>/dev/null || true
    rm -f /etc/systemd/system/netraiq-edge.service && systemctl daemon-reload 2>/dev/null || true
    rm -rf "$dir"
    if id netraiq >/dev/null 2>&1; then userdel netraiq 2>/dev/null || true; fi
    echo "Done. Also remove this device on the website (Setup > Edge devices > Remove), so its old connection stops working."
    exit 0
  fi

  local arch
  case "$(uname -m)" in
    x86_64|amd64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) echo "This device is $(uname -m): NetraIQ Edge needs a 64-bit Raspberry Pi OS (arm64) or a 64-bit PC (x86-64)."; exit 1 ;;
  esac
  [ -n "$code" ] || [ -f "$dir/edge/.env" ] || { echo "Give the setup code from the website:  --setup-code K7Q2-M9XF"; exit 2; }
  command -v curl >/dev/null && command -v tar >/dev/null || { apt-get update -qq && apt-get install -y -qq curl tar; }

  echo "==> downloading NetraIQ Edge for $arch from $server (about 0.5-1 GB)"
  local tmp; tmp=$(mktemp -d)
  curl -fL --progress-bar "$server/downloads/netraiq-edge-linux-$arch.tar.gz" -o "$tmp/app.tar.gz" \
    || { echo "Download failed: check the internet connection and the address $server"; rm -rf "$tmp"; exit 1; }
  systemctl stop netraiq-edge 2>/dev/null || true                    # an update: stop the running app first
  mkdir -p "$dir"
  # an older install built on the device from the source code: its sources and Python environment go
  rm -rf "$dir/engine/.venv" "$dir/edge/src" "$dir/edge/dist" "$dir/edge/node_modules" "$dir/runtime" "$dir/edge/app" "$dir/engine/tools"
  rm -f "$dir"/engine/*.py "$dir"/engine/*.pyc
  tar -xzf "$tmp/app.tar.gz" -C "$dir" --no-same-owner                # edge/.env and edge/data are kept
  rm -rf "$tmp"

  local args=(--server "$server")
  [ -n "$code" ] && args+=(--setup-code "$code")
  # stdin is this script when piped from curl: the setup must not read it
  bash "$dir/deploy/edge/linux/device-setup.sh" "${args[@]}" "${extra[@]}" </dev/null
}

main "$@"                                     # only runs once the whole script has been downloaded
