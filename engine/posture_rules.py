"""Rules that decide a person's posture: sitting / standing / bending / lying / "upper" (only head and shoulders seen).
Kept apart from cabin_monitor.py so they can be tested without loading the models (tests/test_posture.py).

Lessons from the Development camera (15 Dec 2026, office desks seen from a high corner):
  1. Behind a desk or a monitor the pose model still draws legs. Those guessed knees / ankles come out straight,
     so a seated person was called "Standing". Leg points now count only when the model is sure of them and they
     are not inside a desk / monitor / laptop / keyboard box.
  2. A person on a chair is almost always sitting. Hips inside a chair box = sitting, unless both legs are clearly
     seen and straight (standing in front of a chair).
  3. Once someone sits, the chair is mostly hidden behind them and the object model stops finding it. Chairs seen
     before are remembered (ChairMemory), so the chair still counts while it is occupied.
"""
import math

import numpy as np

import fall_rules as FR

NOSE, LSHO, RSHO, LELB, RELB, LWRI, RWRI, LHIP, RHIP, LKNE, RKNE, LANK, RANK = 0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16
SEATS = ("chair", "couch", "bench")
DESKS = ("tv", "laptop", "keyboard", "dining table", "desk", "monitor")   # legs inside these are hidden, not seen

DEFAULTS = {
    "leg_conf": 0.55,            # knee / ankle points must be this sure to count (hidden legs are guessed lower)
    "sit_thigh_ratio": 0.6,      # thigh shorter than this x torso (thighs pointing at the camera) = sitting
    "stand_knee_angle": 165,     # both knees straighter than this (degrees), legs clearly seen = standing
    "sit_knee_angle": 155,       # a knee bent more than this = sitting
    "cls_conf": 0.75,            # the trained classifier (models/posture_cls.pt) decides when at least this sure
}


def _pt(p, i, c):
    return p.kps[i] if p.kconf[i] >= c else None


def angle(a, b, c):
    ba, bc = a - b, c - b
    cosv = np.dot(ba, bc) / (np.linalg.norm(ba) * np.linalg.norm(bc) + 1e-6)
    return math.degrees(math.acos(np.clip(cosv, -1, 1)))


def _inside(pt, box, pad=0.0):
    x1, y1, x2, y2 = box
    px, py = (x2 - x1) * pad, (y2 - y1) * pad
    return x1 - px <= pt[0] <= x2 + px and y1 - py <= pt[1] <= y2 + py


def leg_point(p, i, objs, conf):
    """A knee / ankle point only when it is really seen: sure enough, inside the person's box, not behind a desk."""
    v = _pt(p, i, conf)
    if v is None or not _inside(v, p.box, 0.02):
        return None
    if any(label in DESKS and _inside(v, b) for label, b in objs):
        return None
    return v


def on_chair(p, objs):
    """The person's hips are on a chair (or, with no hip points, a chair fills the lower half of their box)."""
    x1, y1, x2, y2 = p.box
    w, h = x2 - x1, y2 - y1
    hips = [v for v in (_pt(p, LHIP, .3), _pt(p, RHIP, .3)) if v is not None]
    for label, c in objs:
        if label not in SEATS:
            continue
        cx1, cy1, cx2, cy2 = c
        cw, ch = cx2 - cx1, cy2 - cy1
        if cw <= 0 or ch <= 0 or min(x2, cx2) - max(x1, cx1) <= min(w, cw) * 0.3:
            continue                                      # not under / behind this person
        if hips:
            hx, hy = np.mean(hips, 0)
            # on the seat: hips within the chair's width, below its top. Someone standing behind a chair has
            # their hips at or above the top of the backrest.
            if cx1 - 0.15 * cw <= hx <= cx2 + 0.15 * cw and cy1 + 0.1 * ch <= hy <= cy2:
                return True
            continue
        if h > w * 2.0:                                   # tall and narrow, no hips: standing in front of a chair
            continue
        mid = y1 + h * 0.5
        if min(y2, cy2) - max(mid, cy1) > (y2 - mid) * 0.3:
            return True
    return False


def bending(p):
    sh = [_pt(p, LSHO, .4), _pt(p, RSHO, .4)]
    hp = [_pt(p, LHIP, .4), _pt(p, RHIP, .4)]
    if any(v is None for v in sh + hp):
        return False
    t = np.mean(sh, 0) - np.mean(hp, 0)
    lean = math.degrees(math.atan2(abs(t[0]), abs(t[1]) + 1e-6))   # 0 = upright, 90 = flat
    return 30 <= lean <= 70


def posture(p, objs=(), frame_wh=None, rules=None, hint=None):
    """p: has .box (x1, y1, x2, y2), .kps (17 x 2) and .kconf (17). objs: [(label, box)], remembered chairs included.
    hint: ("sitting" | "standing", confidence) from the trained classifier on the person's picture, or None.
    Order: lying > both legs clearly straight > on a chair > a sure classifier > the other leg rules.
    Returns "lying", "sitting", "standing", "bending" or "upper" (decided by the caller from movement)."""
    r = {**DEFAULTS, **{k: v for k, v in (rules or {}).items() if k in DEFAULTS}}
    lie = FR.lying(p.box, p.kps, p.kconf, frame_wh)
    if lie:
        return "lying"
    if lie is None:
        return "upper"
    objs = list(objs)
    sh = [_pt(p, LSHO, .4), _pt(p, RSHO, .4)]
    hp = [_pt(p, LHIP, .4), _pt(p, RHIP, .4)]
    kn = [leg_point(p, LKNE, objs, r["leg_conf"]), leg_point(p, RKNE, objs, r["leg_conf"])]
    an = [leg_point(p, LANK, objs, r["leg_conf"]), leg_point(p, RANK, objs, r["leg_conf"])]

    # facing the camera while seated, the thighs point at the lens and look short (test video: median 0.55
    # of torso length; standing people 0.63-0.71)
    ratios = [np.linalg.norm(kn[i] - hp[i]) / max(1.0, float(np.linalg.norm(hp[i] - sh[i])))
              for i in range(2) if hp[i] is not None and kn[i] is not None and sh[i] is not None]
    knees = [angle(hp[i], kn[i], an[i]) for i in range(2) if hp[i] is not None and kn[i] is not None and an[i] is not None]
    # clearly standing: both legs seen, both straight, thighs full length (beats a chair behind the person)
    straight = (len(knees) == 2 and min(knees) >= r["stand_knee_angle"]
                and (not ratios or np.median(ratios) >= r["sit_thigh_ratio"] + 0.05))
    if straight:
        return "bending" if bending(p) else "standing"
    if on_chair(p, objs):
        return "sitting"
    if hint and hint[0] in ("sitting", "standing") and hint[1] >= r["cls_conf"]:
        return "bending" if hint[0] == "standing" and bending(p) else hint[0]
    if ratios and np.median(ratios) < r["sit_thigh_ratio"]:
        return "sitting"
    if knees:
        if max(knees) <= r["sit_knee_angle"]:
            return "sitting"
        return "bending" if bending(p) else "standing"
    if bending(p):
        return "bending"
    for i in range(2):                                    # knees seen, ankles hidden: thigh direction
        if hp[i] is not None and kn[i] is not None:
            thigh = kn[i] - hp[i]
            return "sitting" if abs(thigh[0]) > abs(thigh[1]) * 0.8 else "standing"
    return "upper"          # only head / shoulders seen (desk, monitor or chair in front): decided by the caller


def hands_at_mouth(p, wrist_conf=0.5, near=0.55):
    """Wrists raised to the mouth: (hands, mouth point, body scale), hands = [] when none.
    Lesson from the Work24 office (14-15 Dec 2026): "Eating (likely)" on 15-30 % of people at their desks. The
    wrists were taken at 25 % confidence (behind a monitor the pose model guesses them) and any wrist near the face
    counted; seen from a high camera, hands on a keyboard sit just below the face in the picture. Now a wrist counts
    only when the model is sure of it and it is raised: above its elbow and at about shoulder height or higher."""
    nose = _pt(p, NOSE, .3)
    if nose is None:
        return [], None, None
    ls, rs = _pt(p, LSHO, .3), _pt(p, RSHO, .3)
    scale = float(np.linalg.norm(ls - rs)) if ls is not None and rs is not None else (p.box[2] - p.box[0]) * 0.5
    scale = max(scale, 1.0)
    mouth = nose + np.array([0, scale * 0.15])
    sh_y = (ls[1] + rs[1]) / 2 if ls is not None and rs is not None else mouth[1] + scale * 0.3
    hands = []
    for wi, ei in ((LWRI, LELB), (RWRI, RELB)):
        w, e = _pt(p, wi, wrist_conf), _pt(p, ei, .4)
        if w is None or np.linalg.norm(w - mouth) >= scale * near:
            continue
        if w[1] > sh_y + scale * 0.1:                     # below the shoulders: on the desk / keyboard, not raised
            continue
        if e is not None and w[1] >= e[1]:                # forearm not pointing up: the hand did not come up
            continue
        hands.append(w)
    return hands, mouth, scale


def _iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


class ChairMemory:
    """Chairs seen in the last keep_s seconds. A chair with someone on it is mostly hidden, so the object model
    finds only part of it or nothing; the box seen while it was empty is kept until the chair is not seen at all
    for keep_s (a partial sighting of the same chair keeps it alive)."""

    def __init__(self, keep_s=1800.0, max_n=80):
        self.keep_s, self.max_n = keep_s, max_n
        self.items = []                                   # [box (np.float32 x4), last seen]

    def update(self, objs, now):
        for label, b in objs:
            if label not in SEATS:
                continue
            b = np.asarray(b, np.float32)
            area = max(1e-6, float((b[2] - b[0]) * (b[3] - b[1])))
            best, score = None, 0.0
            for m in self.items:
                s = _iou(m[0], b)
                if s > score:
                    best, score = m, s
            if best is not None and score > 0.5:          # the same chair seen whole: follow it if it rolled
                best[0], best[1] = b, now
                continue
            part = next((m for m in self.items if _iou(m[0], b) > 0 and
                         (min(m[0][2], b[2]) - max(m[0][0], b[0])) * (min(m[0][3], b[3]) - max(m[0][1], b[1])) / area > 0.6), None)
            if part is not None:                          # part of a remembered chair (someone on it): keep that one
                part[1] = now
            else:
                self.items.append([b, now])
        self.items = [m for m in self.items if now - m[1] <= self.keep_s][-self.max_n:]

    def objs(self):
        return [("chair", m[0]) for m in self.items]


# ---- what a person is doing, from the trained activity classifier (models/activity_cls.pt, tools/train_activity.py)
ACTIVITY_DEFAULTS = {
    # set on the test pictures (16 Dec 2026): "laptop" >= 90 % was right 75 % of the time, >= 97 % about 83 %;
    # "phone" >= 95 % was right 90 %. Below that the classifier guessed too often.
    "laptop_cls_conf": 0.9,        # "laptop" this sure + a desk / laptop / keyboard / screen near the person
    "laptop_cls_conf_alone": 0.97,  # "laptop" with no desk thing seen: only when seated and this sure
    "phone_cls_conf": 0.95,        # "phone" this sure, and not already at a laptop
}
DESK_THINGS = ("laptop", "keyboard", "mouse", "tv", "monitor", "dining table", "desk")
AT_COMPUTER = ("on laptop", "typing", "using computer")
ON_PHONE = ("on phone", "talking on phone", "texting", "looking at phone")


def activity_clue(posture_now, box, near, objs, hint, rules=None):
    """The near-clue the activity classifier adds ("on laptop" / "on phone"), or None.

    The object detector says "on laptop" only when it also sees the laptop; from a ceiling camera it is often hidden
    by the person's arms or the lid. The classifier looks at the person's own picture, but it was trained on web
    photos, so it counts only when it is sure, and more sure still when nothing desk-like is seen near the person."""
    if not hint:
        return None
    r = {**ACTIVITY_DEFAULTS, **(rules or {})}
    label, conf = hint
    if label == "laptop":
        if posture_now == "lying" or any(n in near for n in AT_COMPUTER):
            return None
        x1, y1, x2, y2 = box
        pw, ph = x2 - x1, y2 - y1
        desk = any(lab in DESK_THINGS and ox1 < x2 + pw * 0.5 and ox2 > x1 - pw * 0.5 and oy1 < y2 + ph * 0.3 and oy2 > y1
                   for lab, (ox1, oy1, ox2, oy2) in objs)
        if desk and conf >= r["laptop_cls_conf"]:
            return "on laptop"
        if posture_now == "sitting" and conf >= r["laptop_cls_conf_alone"]:
            return "on laptop"
        return None
    if label == "phone":
        if any(n in near for n in AT_COMPUTER + ON_PHONE) or conf < r["phone_cls_conf"]:
            return None
        return "on phone"
    return None
