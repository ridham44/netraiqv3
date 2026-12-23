"""Does making enrolled photos look like CCTV faces help? Prints counts only.

Studio photo = face >= 170 px; camera photo = face <= 140 px.
Test A (the real problem): for people with both kinds, the gallery holds only their STUDIO photos (plus everyone
else's photos), and their CAMERA photos, 4 at a time, are the live faces. Named right / wrong / undecided.
Test B (safety): each person removed from the gallery entirely; their photos must not be named as someone else.
"""
import itertools, json, random, sys
from pathlib import Path
import cv2, numpy as np

ENGINE = Path(r"C:\Users\Omfinitive\AppData\Local\Programs\NetraIQ Offline\resources\engine")
STAFF = Path(r"C:\Users\Omfinitive\AppData\Roaming\NetraIQ Offline\photos\staff")
sys.path.insert(0, str(ENGINE))
import faces as FC  # noqa: E402

m = FC.FaceModel(ENGINE, prefer="sface")
people = json.loads((STAFF / "index.json").read_text(encoding="utf-8"))


def variants(img, f, mode):
    """Embeddings of one enrolled photo: the photo itself, plus CCTV-like versions when mode == 'aug'."""
    out = [m.embed(img, f)]
    if mode != "aug":
        return out
    h, w = img.shape[:2]
    fl = cv2.flip(img, 1)                                    # mirror: the other side of the face
    ff = m.best_in(fl, 16)
    if ff is not None:
        out.append(m.embed(fl, ff))
    s = 80.0 / max(1.0, f.size)                              # shrink the face to ~80 px, soften, scale back
    if s < 1:
        small = cv2.resize(img, (max(1, int(w * s)), max(1, int(h * s))), interpolation=cv2.INTER_AREA)
        small = cv2.GaussianBlur(small, (3, 3), 0.8)
        back = cv2.resize(small, (w, h), interpolation=cv2.INTER_LINEAR)
        fb = m.best_in(back, 16)
        if fb is not None:
            out.append(m.embed(back, fb))
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)               # even out the lighting
    lab[:, :, 0] = cv2.createCLAHE(2.0, (8, 8)).apply(lab[:, :, 0])
    eq = cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)
    fe = m.best_in(eq, 16)
    if fe is not None:
        out.append(m.embed(eq, fe))
    return [v for v in out if v is not None]


rows = []  # (person, photo, size, live vec, [gallery vecs for 'plain'], [gallery vecs for 'aug'])
for s in people:
    for ph in s.get("photos", []):
        img = cv2.imread(str(STAFF / ph))
        f = m.best_in(img, 16) if img is not None else None
        if f is None:
            continue
        live = m.embed(img, f)
        if live is None:
            continue
        rows.append((s["name"], ph, float(f.size), live, variants(img, f, "plain"), variants(img, f, "aug")))


def rank(vec, gal):
    per = {}
    for n, vs in gal:
        for g in vs:
            c = float(vec @ g)
            if c > per.get(n, -1):
                per[n] = c
    return sorted(((c, n) for n, c in per.items()), reverse=True)


def decide(vecs, gal):
    r = rank(m.template(vecs), gal)
    best, who = r[0]
    second = r[1][0] if len(r) > 1 else -1
    return who if best >= 0.40 and best - second >= 0.06 else None   # the engine's current rule, unchanged


by = {}
for r in rows:
    by.setdefault(r[0], []).append(r)
random.seed(2)
for mode, idx in (("plain", 4), ("aug", 5)):
    ok = wrong = und = trials = 0
    for n, items in by.items():
        studio = [r for r in items if r[2] >= 170]
        cam = [r for r in items if r[2] <= 140]
        if not studio or len(cam) < 2:
            continue
        gal = [(r[0], r[idx]) for r in rows if r[0] != n] + [(n, r[idx]) for r in studio]
        combos = list(itertools.combinations(range(len(cam)), min(4, len(cam))))
        random.shuffle(combos)
        for c in combos[:30]:
            d = decide([cam[i][3] for i in c], gal)
            trials += 1
            ok += d == n
            wrong += bool(d) and d != n
            und += d is None
    fp = 0
    for n, items in by.items():
        gal = [(r[0], r[idx]) for r in rows if r[0] != n]
        vecs = [r[3] for r in items][:4]
        vecs = (vecs * 4)[:4]
        fp += bool(decide(vecs, gal))
    print(f"{mode:>5}: camera faces vs studio photo only -> right {ok}/{trials}, wrong {wrong}, undecided {und}; strangers wrongly named {fp}/{len(by)}")
print("people with both studio and camera photos:", sum(1 for n, it in by.items() if any(r[2] >= 170 for r in it) and sum(r[2] <= 140 for r in it) >= 2))
