"""Check the enrolled staff photos the same way the camera AI uses them.

For every photo: is a face found, how big / turned it is, its best match among the SAME person's other photos and
among OTHER people's photos. A photo is OK when it matches its own person well enough to name them and clearly
better than anyone else.

Run (NetraIQ can stay open):
  "C:\\Users\\Omfinitive\\AppData\\Local\\Programs\\NetraIQ Offline\\resources\\python\\python.exe" -I staff_selftest.py [sface|auraface]
"""
import json
import sys
from pathlib import Path

import cv2

ENGINE = Path(r"C:\Users\Omfinitive\AppData\Local\Programs\NetraIQ Offline\resources\engine")
STAFF = Path(r"C:\Users\Omfinitive\AppData\Roaming\NetraIQ Offline\photos\staff")
sys.path.insert(0, str(ENGINE))
import faces as FC  # noqa: E402

kind = sys.argv[1] if len(sys.argv) > 1 else "sface"
model = FC.FaceModel(ENGINE, prefer=kind)
spec = FC.RECOGNISERS[model.kind]
name_at, margin = spec["name"], spec["margin"]
people = json.loads((STAFF / "index.json").read_text(encoding="utf-8"))

rows = []
for s in people:
    for ph in s.get("photos", []):
        img = cv2.imread(str(STAFF / ph))
        f = model.best_in(img, 16) if img is not None else None
        if f is None:
            rows.append((s["name"], ph, None, None))
            continue
        _, info = model.quality(img, f)
        rows.append((s["name"], ph, model.embed(img, f), info))

print(f"model {model.kind}: names someone at >= {name_at:.2f} and {margin:.2f} ahead of the next person\n")
bad = 0
for who in sorted({r[0] for r in rows}, key=str.lower):
    mine = [r for r in rows if r[0] == who]
    print(f"{who}  ({len(mine)} photos)")
    for _, ph, v, info in mine:
        if v is None:
            print(f"   {ph:22s} NO FACE FOUND - this photo is not used"); bad += 1
            continue
        same = max((float(v @ w) for n, p2, w, _ in rows if n == who and p2 != ph and w is not None), default=None)
        other = max(((float(v @ w), n) for n, _, w, _ in rows if n != who and w is not None), default=(-1.0, "-"))
        if same is None:
            verdict = "only photo of this person"
        elif same >= name_at and same - other[0] >= margin:
            verdict = "OK"
        else:
            verdict = "WEAK - looks like " + other[1] if other[0] >= same else "WEAK - low match"
            bad += 1
        s_txt = f"{same:.2f}" if same is not None else "  - "
        print(f"   {ph:22s} face {info['px']:>4}px turn {info['yaw']:.2f}  same {s_txt}  other {other[0]:.2f} ({other[1]})  {verdict}")
print(f"\n{bad} photo(s) need attention" if bad else "\nall photos OK")
