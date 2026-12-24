"""Compare the person detectors on the saved person photos (in / seen crops). Prints scores only."""
import glob, os, sys
os.environ.setdefault("YOLO_OFFLINE", "true")
from ultralytics import YOLO
import cv2

E = r"C:\Users\Omfinitive\AppData\Local\Programs\NetraIQ Offline\resources\engine\models"
files = sorted(glob.glob(r"C:\Users\Omfinitive\AppData\Roaming\NetraIQ Offline\photos\crossings\*\*-in.jpg") +
               glob.glob(r"C:\Users\Omfinitive\AppData\Roaming\NetraIQ Offline\photos\crossings\*\*-seen.jpg"))
models = {"office": YOLO(os.path.join(E, "yolo11n-pose_office.pt")), "standard": YOLO(os.path.join(E, "yolo11n-pose.pt"))}
rows = []
for f in files:
    img = cv2.imread(f)
    if img is None:
        continue
    # the crops are tight around the person: put them on a frame-sized canvas, like the camera sees them
    h, w = img.shape[:2]
    canvas = cv2.copyMakeBorder(img, h // 2, h // 2, w, w, cv2.BORDER_CONSTANT, value=(90, 90, 90))
    sc = {}
    for k, m in models.items():
        r = m.predict(canvas, imgsz=640, conf=0.05, verbose=False)[0]
        sc[k] = max((float(b.conf) for b in r.boxes), default=0.0)
    rows.append((os.path.basename(f), sc["office"], sc["standard"]))

def bucket(v):
    return "<0.25" if v < 0.25 else "0.25-0.40" if v < 0.40 else "0.40-0.60" if v < 0.60 else ">=0.60"
for k, i in (("office (in use)", 1), ("standard", 2)):
    b = {}
    for r in rows:
        b[bucket(r[i])] = b.get(bucket(r[i]), 0) + 1
    print(f"{k:16} photos {len(rows)}: " + "  ".join(f"{x}: {b.get(x, 0)}" for x in ("<0.25", "0.25-0.40", "0.40-0.60", ">=0.60")),
          f"  average {sum(r[i] for r in rows) / len(rows):.2f}")
print("\nweakest 12 for the office model (photo, office, standard):")
for name, o, s in sorted(rows, key=lambda r: r[1])[:12]:
    print(f"  {name:58} {o:.2f}  {s:.2f}")
better = sum(1 for _, o, s in rows if s > o + 0.05); worse = sum(1 for _, o, s in rows if o > s + 0.05)
print(f"\nstandard clearly higher on {better} photos, office clearly higher on {worse}")
