#!/usr/bin/env bash
# Builds the ready-to-run NetraIQ edge app for Linux (a PC: x64, or a Raspberry Pi 5: arm64) inside a Docker container
# of that architecture. Started by deploy/edge/windows/build.ps1, not by hand:
#   docker run --platform linux/<amd64|arm64> -v <repo>:/src:ro -v <cache>:/cache -v <out>:/out debian:bookworm-slim \
#     bash /src/deploy/edge/linux/build-linux.sh <x64|arm64> <pc|pi> <version>
# /cache holds the downloads (node-*.tar.xz, cpython-*.tar.gz, ffmpeg-*.tar.xz, constraints.txt) and pip's cache.
# The app (later /opt/netraiq on the device), packed as /out/netraiq-edge-linux-<arch>.tar.gz:
#   runtime/node/bin/node      Node.js          runtime/python/   Python 3.12 (portable) with the AI libraries
#   runtime/ffmpeg/ffmpeg      ffmpeg (LGPL)    edge/app/*.js     the packed edge app, edge/node_modules: sharp only
#   engine/*.pyc               the compiled AI engine (no .py sources), its settings files and models
#   deploy/edge/linux/         device-setup.sh (run by install-pi.sh), deploy/pi/stay-online.sh
set -euo pipefail
ARCH="$1" PROFILE="$2" VERSION="$3"
case "$ARCH" in x64) PYARCH=x86_64; FFARCH=linux64 ;; arm64) PYARCH=aarch64; FFARCH=linuxarm64 ;; *) echo "arch: x64 or arm64"; exit 2 ;; esac
[ "$(uname -m)" = "$PYARCH" ] || { echo "this container is $(uname -m), not $PYARCH"; exit 2; }
APP=/tmp/app
rm -rf "$APP"; mkdir -p "$APP/runtime/node/bin" "$APP/runtime/ffmpeg" "$APP/edge/app" "$APP/engine" "$APP/deploy/edge/linux" "$APP/deploy/pi"
apt-get update -qq >/dev/null && apt-get install -y -qq --no-install-recommends ca-certificates xz-utils >/dev/null
echo "==> [$ARCH] runtime"
tar -xJf /cache/node-linux-$ARCH.tar.xz -C /tmp && NODEDIR=$(ls -d /tmp/node-v*-linux-$ARCH)
cp "$NODEDIR/bin/node" "$APP/runtime/node/bin/node"
tar -xzf /cache/cpython-$PYARCH.tar.gz -C "$APP/runtime"          # -> runtime/python
PY="$APP/runtime/python/bin/python3"
tar -xJf /cache/ffmpeg-$FFARCH.tar.xz -C /tmp && FFDIR=$(ls -d /tmp/ffmpeg-*-$FFARCH-lgpl*)
cp "$FFDIR/bin/ffmpeg" "$APP/runtime/ffmpeg/ffmpeg"; cp "$FFDIR/LICENSE.txt" "$APP/runtime/ffmpeg/" 2>/dev/null || true

echo "==> [$ARCH] AI libraries ($PROFILE)"
# the engine's tested versions (engine/.venv on the build PC); torch without its "+cpu" label, so it matches on arm64 too
sed -E 's/^(torch|torchvision)==([0-9.]+)\+cpu$/\1==\2/' /cache/constraints.txt | grep -v -i -E '^(pywin32|pywinpty|wmi)==' > /tmp/constraints.txt
REQ=/src/engine/requirements-$([ "$PROFILE" = pi ] && echo pi || echo pc).txt
"$PY" -m pip install -q --disable-pip-version-check --no-warn-script-location --cache-dir /cache/pip-$ARCH --only-binary=:all: \
  --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple -c /tmp/constraints.txt \
  torch torchvision opencv-python-headless -r "$REQ"
# the windowed OpenCV packages need a desktop (libGL); the same OpenCV without it: no system packages needed on the device
CV=$("$PY" -c "import importlib.metadata as m; print(m.version('opencv-python-headless'))")
"$PY" -m pip uninstall -q -y opencv-python opencv-contrib-python 2>/dev/null || true
"$PY" -m pip install -q --disable-pip-version-check --cache-dir /cache/pip-$ARCH --only-binary=:all: --no-deps --force-reinstall \
  "opencv-contrib-python-headless==$CV"
find "$APP/runtime/python" -name "__pycache__" -prune -exec rm -rf {} + 2>/dev/null || true

echo "==> [$ARCH] edge app"
cp /out/stage-js/main.js /out/stage-js/cli.js "$APP/edge/app/"           # packed once on Windows (the same on every system)
SHARP=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' /src/edge/node_modules/sharp/package.json | head -1)
printf '{"name":"netraiq-edge","version":"%s","private":true,"dependencies":{"sharp":"%s"}}\n' "$VERSION" "$SHARP" > "$APP/edge/package.json"
(cd "$APP/edge" && PATH="$NODEDIR/bin:$PATH" npm install --omit=dev --no-audit --no-fund --no-package-lock --loglevel=error --cache /cache/npm-$ARCH)
cp /src/edge/.env.example "$APP/edge/"

echo "==> [$ARCH] AI engine (compiled)"
for f in /src/engine/*.py /src/engine/*.yaml /src/engine/*.html /src/engine/*.txt; do
  case "$(basename "$f")" in requirements*) ;; *) cp "$f" "$APP/engine/" ;; esac
done
"$PY" -m compileall -b -q "$APP/engine" && rm -f "$APP/engine/"*.py
cp -r /src/engine/models "$APP/engine/models"
cp /src/deploy/edge/linux/device-setup.sh "$APP/deploy/edge/linux/"
cp /src/deploy/pi/stay-online.sh "$APP/deploy/pi/" 2>/dev/null || true
printf '%s' "$VERSION" > "$APP/VERSION"
chmod +x "$APP/runtime/node/bin/node" "$APP/runtime/ffmpeg/ffmpeg" "$APP/deploy/edge/linux/device-setup.sh"

echo "==> [$ARCH] pack"
tar -czf "/out/netraiq-edge-linux-$ARCH.tar.gz" -C "$APP" .
echo "built netraiq-edge-linux-$ARCH.tar.gz: $(du -sm "$APP" | cut -f1) MB unpacked, $(du -m "/out/netraiq-edge-linux-$ARCH.tar.gz" | cut -f1) MB download"
