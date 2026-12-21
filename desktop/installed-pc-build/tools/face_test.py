import sys, json
from pathlib import Path
import cv2
import numpy as np

engine, home = Path(sys.argv[1]), Path(sys.argv[2])
sys.path.insert(0, str(engine))
import faces as FC

idx = json.loads((home / "photos" / "staff" / "index.json").read_text(encoding="utf-8")) \
    if (home / "photos" / "staff" / "index.json").exists() else None
staff_dir = home / "photos" / "staff"
if idx is None:
    raise SystemExit("no staff index at " + str(staff_dir))
today = sorted((home / "slots" / "cam-c23afba2aa" / "faces").glob("20261221-*.jpg"))
yday = sorted((home / "slots" / "cam-c23afba2aa" / "faces").glob("20261218-*-17-*.jpg"))   # Ridham, named yesterday

for kind in ("sface", "auraface"):
    m = FC.FaceModel(engine, prefer=kind)
    gal = []
    for s in idx:
        for ph in s.get("photos", []):
            img = cv2.imread(str(staff_dir / ph))
            f = m.best_in(img, 16) if img is not None else None
            v = m.embed(img, f) if f is not None else None
            if v is not None:
                gal.append((s["name"], v))
    spec = FC.RECOGNISERS[m.kind]
    print(f"== {m.kind}: name if >= {spec['name']} and {spec['margin']} ahead; unknown below {spec['unknown']}")
    for p in yday[:1] + today:
        img = cv2.imread(str(p))
        f = m.best_in(img, 16) if img is not None else None
        if f is None:
            print(f"  {p.name}: no face found"); continue
        v = m.embed(img, f)
        per = {}
        for n, g in gal:
            per[n] = max(per.get(n, -1), float(v @ g))
        r = sorted(per.items(), key=lambda x: -x[1])
        print(f"  {p.name}: face {int(f.size)}px  best {r[0][0]} {r[0][1]:.2f}  next {r[1][0]} {r[1][1]:.2f}")
