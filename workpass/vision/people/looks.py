"""What somebody wears, to tell people apart who walk close together. The tracker only knows places."""
import cv2
import numpy as np

from .finder import overlap
from .person import L_HIP, L_SHOULDER, R_HIP, R_SHOULDER

SAME = 0.80                                      # like() from here on: the same clothes


def look_of(frame, box, points, sure):
    """Colours of the upper and the lower clothes as one list of shares, or None when too little is seen."""
    x1, y1, x2, y2 = [float(v) for v in box]
    w, h, body = x2 - x1, y2 - y1, (L_SHOULDER, R_SHOULDER, L_HIP, R_HIP)
    if all(sure[i] >= 0.4 for i in body):
        px, py = [float(points[i][0]) for i in body], [float(points[i][1]) for i in body]
        cx, half = sum(px) / 4, max(0.12 * w, 0.3 * (max(px) - min(px)))
        parts = [(cx - half, min(py) + 0.1 * (max(py) - min(py)), cx + half, max(py))]
        hx, hy = (px[2] + px[3]) / 2, (py[2] + py[3]) / 2
    else:
        parts = [(x1 + 0.3 * w, y1 + 0.2 * h, x2 - 0.3 * w, y1 + 0.48 * h)]
        hx, hy = (x1 + x2) / 2, y1 + 0.55 * h
    parts.append((hx - 0.15 * w, hy, hx + 0.15 * w, min(y2, hy + 0.25 * h)))
    out, (H, W) = [], frame.shape[:2]
    for a, b, c, d in parts:
        patch = frame[int(max(0, b)):int(min(H, d)), int(max(0, a)):int(min(W, c))]
        if patch.shape[0] < 6 or patch.shape[1] < 4:
            return None
        hsv = cv2.cvtColor(cv2.resize(patch, (24, 32), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2HSV)
        grey = hsv[..., 1] < 45                               # white, grey, black: the hue says nothing
        col = cv2.calcHist([hsv], [0, 2], (~grey).astype(np.uint8), [12, 3], [0, 180, 0, 256])
        col = 0.5 * col + 0.25 * np.roll(col, 1, 0) + 0.25 * np.roll(col, -1, 0)      # softer: the light changes
        g = cv2.calcHist([hsv], [2], grey.astype(np.uint8), [6], [0, 256])
        g = 0.6 * g + 0.2 * np.r_[g[:1], g[:-1]] + 0.2 * np.r_[g[1:], g[-1:]]
        v = np.r_[col.ravel(), g.ravel()]
        out.append(v / (v.sum() + 1e-6))
    return np.sqrt(np.concatenate(out) / 2)


def like(a, b):
    """0 different clothes .. 1 the same; None when one of them was never seen well."""
    return None if a is None or b is None else float(a @ b)


def blend(old, new):
    if old is None:
        return new
    v = 0.85 * old + 0.15 * new
    return v / (np.linalg.norm(v) + 1e-9)


def watch(here, frame, now, door, fps, split, swap):
    """Remembers what everybody wears (not while someone covers them). here: the people in this picture, changed in place
    when a track turns out to be somebody else. split(p, since) and swap(p, q, since) put wrong numbers right."""
    if len(here) > 1:
        over = overlap([p.box for p in here], [p.box for p in here])
        for i, p in enumerate(here):
            for j, q in enumerate(here):
                if i != j and over[i, j] > 0.12:
                    p.met.setdefault(q.number, {"from": now, "votes": 0, "n": 0})["at"] = now
    people = list(here)
    for i, p in enumerate(people):
        p.met = {k: m for k, m in p.met.items() if now - m["at"] <= 3}
        covered = any(now - m["at"] < 0.15 for m in p.met.values())
        p.look_now = None if covered else look_of(frame, p.box, p.walk.points, p.walk.sure)
        if p.look_now is None or p.met:
            continue
        if door:
            # suddenly other clothes for a few pictures in a row: the track jumped to somebody else
            p.changed = p.changed + 1 if p.look is not None and like(p.look, p.look_now) < 0.5 else 0
            if p.changed >= 4:
                p.changed = 0
                new = split(p, now - 4 / max(fps, 2.0))
                new.look = p.look_now
                here[i] = new
            if p.changed or here[i] is not p:
                continue
        p.look = blend(p.look, p.look_now)
    for i, p in enumerate(people):
        for q in people[i + 1:]:
            m = p.met.get(q.number)
            if m is None or m["n"] >= 8 or any(x is None for x in (p.look_now, q.look_now, p.look, q.look)):
                continue
            straight, crossed = like(p.look_now, p.look) + like(q.look_now, q.look), like(p.look_now, q.look) + like(q.look_now, p.look)
            m["n"] += 1
            m["votes"] += 1 if crossed > straight + 0.15 else -1 if straight > crossed else 0
            if m["votes"] >= 3:                               # each wears the other's clothes: numbers were changed
                swap(p, q, m["from"])
                p.met, q.met = {}, {}
            elif m["votes"] <= -3:
                p.met.pop(q.number, None), q.met.pop(p.number, None)
