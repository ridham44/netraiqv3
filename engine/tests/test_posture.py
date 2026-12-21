"""Sitting / standing rules (posture_rules.py) with synthetic keypoints: no camera, no model.
Run:  python tests/test_posture.py
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import posture_rules as PR  # noqa: E402

FRAME = (1000, 1000)
NOSE, LSHO, RSHO, LELB, RELB, LWRI, RWRI, LHIP, RHIP, LKNE, RKNE, LANK, RANK = 0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16


class P:
    def __init__(self, pts, box, leg_conf=0.9, hip_conf=0.9):
        self.kps = np.zeros((17, 2), np.float32)
        self.kconf = np.zeros(17, np.float32)
        for i, (x, y) in pts.items():
            self.kps[i] = (x, y)
            self.kconf[i] = leg_conf if i in (LKNE, RKNE, LANK, RANK) else hip_conf if i in (LHIP, RHIP) else 0.9
        self.box = box


UPPER = {NOSE: (500, 200), LSHO: (470, 260), RSHO: (530, 260), LHIP: (480, 400), RHIP: (520, 400)}
STRAIGHT_LEGS = {LKNE: (480, 520), RKNE: (520, 520), LANK: (480, 640), RANK: (520, 640)}
BENT_LEGS = {LKNE: (460, 460), RKNE: (540, 460), LANK: (460, 560), RANK: (540, 560)}
TALL_BOX = (440, 180, 560, 660)
CHAIR = ("chair", (440, 330, 560, 560))                   # seat around the hips
DESK = ("dining table", (380, 470, 620, 700))             # covers the person's legs

fails = 0


def check(name, got, want):
    global fails
    ok = got != want[4:] if isinstance(want, str) and want.startswith("not ") else got == want
    fails += not ok
    print(("PASS" if ok else "FAIL"), name, "->", got, "" if ok else f"(wanted {want})")


def post(p, objs=()):
    return PR.posture(p, objs, FRAME)


# 1. Standing in the open, legs clearly seen
check("standing, legs seen", post(P({**UPPER, **STRAIGHT_LEGS}, TALL_BOX)), "standing")
# 2. Sitting with bent knees seen
check("sitting, bent knees seen", post(P({**UPPER, **BENT_LEGS}, (440, 180, 560, 580))), "sitting")
# 3. The screenshot case: seated behind a desk, the model guesses straight legs with middling confidence
seated_guess = P({**UPPER, **STRAIGHT_LEGS}, TALL_BOX, leg_conf=0.5)
check("guessed legs + chair -> sitting", post(seated_guess, [CHAIR]), "sitting")
# 4. Guessed legs that are sure but inside the desk box: hidden, not seen
seated_desk = P({**UPPER, **STRAIGHT_LEGS}, TALL_BOX, leg_conf=0.8)
check("legs inside desk box + chair -> sitting", post(seated_desk, [CHAIR, DESK]), "sitting")
check("legs inside desk box, no chair -> not standing", post(seated_desk, [DESK]), "not standing")
# 5. On a chair the object model no longer sees: the remembered chair still counts
mem = PR.ChairMemory(keep_s=600)
mem.update([CHAIR], now=0)
mem.update([], now=300)
check("remembered chair -> sitting", post(P(UPPER, (440, 180, 560, 560)), mem.objs()), "sitting")
# 6. Standing in front of a chair with both legs clearly seen and straight
check("standing in front of chair", post(P({**UPPER, **STRAIGHT_LEGS}, TALL_BOX), [CHAIR]), "standing")
# 7. Standing behind a chair: hips at the top of the backrest, legs hidden by it
behind = P({**UPPER, **STRAIGHT_LEGS}, TALL_BOX, leg_conf=0.2)
check("standing behind chair -> not sitting", post(behind, [("chair", (440, 395, 560, 640))]), "not sitting")
# 8. Old rule kept: no chair, no legs = "upper" (the camera loop decides from movement)
check("head and shoulders only -> upper", post(P(UPPER, (440, 180, 560, 420))), "upper")
# 9. A chair beside the person (not under them) does not count
check("chair beside -> standing", post(P({**UPPER, **STRAIGHT_LEGS}, TALL_BOX, leg_conf=0.6), [("chair", (600, 330, 720, 560))]), "standing")
# 10. Lying still wins
flat = {NOSE: (300, 500), LSHO: (360, 480), RSHO: (360, 520), LHIP: (520, 480), RHIP: (520, 520),
        LKNE: (640, 480), RKNE: (640, 520), LANK: (760, 480), RANK: (760, 520)}
check("lying", post(P(flat, (290, 460, 780, 540)), [CHAIR]), "lying")

# 11. Trained classifier hint: used when sure, but a chair and clearly straight legs still come first
legs_hidden = P(UPPER, (440, 180, 560, 560))
check("sure classifier decides (standing)", PR.posture(legs_hidden, [], FRAME, None, ("standing", 0.9)), "standing")
check("sure classifier decides (sitting)", PR.posture(legs_hidden, [], FRAME, None, ("sitting", 0.9)), "sitting")
check("unsure classifier ignored", PR.posture(legs_hidden, [], FRAME, None, ("standing", 0.5)), "upper")
check("chair beats classifier", PR.posture(legs_hidden, [CHAIR], FRAME, None, ("standing", 0.95)), "sitting")
check("straight legs beat classifier", PR.posture(P({**UPPER, **STRAIGHT_LEGS}, TALL_BOX), [], FRAME, None, ("sitting", 0.95)), "standing")
check("cls_conf from settings", PR.posture(legs_hidden, [], FRAME, {"cls_conf": 0.95}, ("standing", 0.9)), "upper")

# 12. Hand at the mouth (eating / drinking): only a sure wrist, raised above its elbow, near the mouth
def mouth(wrist, elbow, conf=0.9):
    q = P({**UPPER, RWRI: wrist, RELB: elbow}, (440, 180, 560, 560))
    q.kconf[RWRI] = conf
    return len(PR.hands_at_mouth(q)[0])
check("hand raised to the mouth", mouth((505, 215), (480, 300)), 1)
check("guessed wrist (30 %) at the mouth ignored", mouth((505, 215), (480, 300), conf=0.3), 0)
check("forearm flat (typing, seen from above) ignored", mouth((505, 235), (530, 228)), 0)
bowed = {**UPPER, NOSE: (500, 250), RWRI: (505, 280), RELB: (470, 330)}   # head bowed over the desk, hand on it
check("wrist below the shoulders ignored (head bowed)", len(PR.hands_at_mouth(P(bowed, (440, 180, 560, 560)))[0]), 0)
check("no face, no check", PR.hands_at_mouth(P({LSHO: (470, 260), RSHO: (530, 260), RWRI: (505, 215)}, (440, 180, 560, 560)))[1], None)

# ChairMemory: partial sightings keep a chair, it is dropped after keep_s unseen, a rolled chair is followed
m = PR.ChairMemory(keep_s=100)
m.update([("chair", (0, 0, 100, 100))], now=0)
m.update([("chair", (10, 40, 90, 100))], now=50)          # only the base seen (someone on it)
check("partial sighting keeps the whole chair", (len(m.items), tuple(m.items[0][0].tolist()), m.items[0][1]), (1, (0.0, 0.0, 100.0, 100.0), 50))
m.update([], now=140)
check("kept within keep_s", len(m.items), 1)
m.update([], now=151)
check("dropped after keep_s", len(m.items), 0)
m.update([("chair", (0, 0, 100, 100))], now=0)
m.update([("chair", (10, 0, 110, 100))], now=1)
check("rolled chair followed", (len(m.items), m.items[0][0][0].item()), (1, 10.0))
m.update([("tv", (300, 300, 400, 400))], now=2)
check("only seats remembered", len(m.items), 1)

# 13. Laptop / phone from the activity classifier: 90 % + a desk thing near, or 97 % when seated; phone 95 %
box, desk, far = (400, 200, 500, 450), [("dining table", (380, 380, 640, 520))], [("laptop", (1500, 300, 1600, 380))]
clue = lambda post, hint, objs=(), near=(): PR.activity_clue(post, box, list(near), list(objs), hint)
check("laptop 92 % at a desk -> on laptop", clue("sitting", ("laptop", 0.92), desk), "on laptop")
check("laptop 92 % with no desk seen -> nothing", clue("sitting", ("laptop", 0.92)), None)
check("laptop 98 % seated, no desk seen -> on laptop", clue("sitting", ("laptop", 0.98)), "on laptop")
check("laptop 98 % standing, no desk seen -> nothing", clue("standing", ("laptop", 0.98)), None)
check("a laptop far across the room is not a desk", clue("sitting", ("laptop", 0.92), far), None)
check("laptop already seen by the detector -> no double", clue("sitting", ("laptop", 0.95), desk, ["on laptop"]), None)
check("lying -> never laptop", clue("lying", ("laptop", 0.99), desk), None)
check("phone 96 % -> on phone", clue("sitting", ("phone", 0.96)), "on phone")
check("phone 90 % -> nothing", clue("sitting", ("phone", 0.9)), None)
check("phone while at a laptop -> nothing", clue("sitting", ("phone", 0.99), desk, ["typing"]), None)
check("other -> nothing", clue("sitting", ("other", 0.99), desk), None)
check("no classifier -> nothing", clue("sitting", None, desk), None)

print("\nall passed" if not fails else f"\n{fails} FAILED")
sys.exit(1 if fails else 0)
