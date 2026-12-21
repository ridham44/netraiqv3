#!/usr/bin/env bash
# Checks a built Linux app in a fresh container with nothing installed: it must run on its own.
#   docker run --platform linux/<amd64|arm64> -v <out>:/out:ro -v <repo>:/src:ro debian:bookworm-slim \
#     bash /src/deploy/edge/linux/check-app.sh <x64|arm64>
set -euo pipefail
mkdir -p /opt/netraiq && tar -xzf "/out/netraiq-edge-linux-$1.tar.gz" -C /opt/netraiq && cd /opt/netraiq
(cd engine && ../runtime/python/bin/python3 -c "
import cv2, ultralytics, mediapipe, torch, flask, yaml, psutil, lap
import alerts, reid, table_monitor, fall_rules, attributes, identity, eating
print('engine ok: OpenCV', cv2.__version__, '| torch', torch.__version__, '| Ultralytics', ultralytics.__version__)")
runtime/ffmpeg/ffmpeg -y -hide_banner -loglevel error -f lavfi -i testsrc=size=64x48:rate=1 -frames:v 1 -f image2pipe -c:v mjpeg /dev/null
echo "ffmpeg ok"
runtime/node/bin/node -e "require('/opt/netraiq/edge/node_modules/sharp'); console.log('edge app ok: node', process.version, '| version', require('/opt/netraiq/edge/package.json').version)"
