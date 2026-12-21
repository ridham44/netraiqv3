"""Make a test video + test slot for running the SLIM engine on its own (no app, no NVR)."""
import sys
from pathlib import Path
import cv2
import yaml

build, real_slot, crossings = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
test = build / "slimtest"
slot = test / "slot"
slot.mkdir(parents=True, exist_ok=True)

frames = sorted(crossings.rglob("*_f.jpg"), key=lambda p: p.stat().st_mtime)[-6:]
imgs = [cv2.imread(str(p)) for p in frames]
imgs = [i for i in imgs if i is not None]
h, w = imgs[0].shape[:2]
imgs = [cv2.resize(i, (w, h)) for i in imgs]
vid = test / "test.mp4"
out = cv2.VideoWriter(str(vid), cv2.VideoWriter_fourcc(*"mp4v"), 10, (w, h))
for k in range(300):                       # 30 s at 10 fps, a different real picture every second
    out.write(imgs[(k // 10) % len(imgs)])
out.release()

cfg = yaml.safe_load((real_slot / "cabin.yaml").read_text(encoding="utf-8"))
cfg["camera"].update({"source": "rtsp", "rtsp_url": str(vid), "width": w, "height": h})
cfg["camera"].pop("snapshot_url", None)
cfg.setdefault("faces", {})["snapshots"] = False
(slot / "cabin.yaml").write_text(yaml.safe_dump(cfg, sort_keys=False), encoding="utf-8")
for f in ("tracker.yaml", "tracker_objects.yaml"):
    (slot / f).write_bytes((real_slot / f).read_bytes())
(slot / "camera.secret").write_text("")
print(f"video {vid} ({len(imgs)} pictures, {w}x{h}); slot {slot}")
