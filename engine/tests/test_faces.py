"""Tests for faces.py and the face part of alerts.py (no camera needed).
Run:  .venv\\Scripts\\python tests\\test_faces.py
  * faces in a snapshot go to the right tracked person; ambiguous ones to nobody
  * the recogniser: a face and its mirror image match, different staff photos do not
  * quality: tiny / sideways faces do not count
  * staff names need several good faces, a clear best match and a margin; "unknown" needs every recent face far off
  * the snapshot fetcher never hammers a recorder that refuses the login (NVRs lock the account after a few failures)
"""
import json
import logging
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import faces as FC  # noqa: E402
import alerts as AL  # noqa: E402

logging.basicConfig(level=logging.WARNING, format="      %(message)s")
log = logging.getLogger("test")
RESULTS = []


def check(name, cond, detail=""):
    RESULTS.append((name, bool(cond), detail))


def staff_photos():
    st = ROOT.parent / "edge/data/staff"
    try:
        idx = json.loads((st / "index.json").read_text(encoding="utf-8"))
    except OSError:
        return []
    return [(s["id"], s["name"], cv2.imread(str(st / s["photos"][0]))) for s in idx if s.get("photos")]


def face_raw(x, y, w, h, score=0.95):
    """A synthetic YuNet row: box + plausible frontal landmarks."""
    lm = [x + 0.3 * w, y + 0.4 * h, x + 0.7 * w, y + 0.4 * h, x + 0.5 * w, y + 0.6 * h, x + 0.35 * w, y + 0.8 * h, x + 0.65 * w, y + 0.8 * h]
    return FC.Face(np.array([x, y, w, h, *lm, score], np.float32))


def test_assign():
    people = {1: (100, 100, 200, 400), 2: (400, 120, 500, 420)}         # substream boxes
    sx = sy = 2.0                                                        # snapshot twice as big
    f1 = face_raw(270, 230, 60, 60)            # centre (300, 260)/2 = (150, 130): head of person 1
    f2 = face_raw(870, 270, 60, 60)            # centre (900, 300)/2 = (450, 150): head of person 2
    f3 = face_raw(270, 700, 60, 60)            # (150, 365): person 1's legs, not a head
    got = FC.assign_to_people([f1, f2, f3], people, sx, sy)
    check("snapshot faces go to the right people", got.get(1) is f1 and got.get(2) is f2 and len(got) == 2)
    both = {1: (100, 100, 300, 400), 2: (120, 100, 320, 400)}           # two people overlapping: no guessing
    check("a face that fits two people goes to nobody", FC.assign_to_people([f1], both, sx, sy) == {})
    twice = FC.assign_to_people([f1, face_raw(230, 220, 60, 60)], {1: (100, 100, 200, 400)}, sx, sy)
    check("a person with two candidate faces gets none", twice == {})


def test_model(m):
    ph = [p for p in staff_photos() if p[2] is not None][:6]
    if len(ph) < 2:
        check("recogniser on staff photos", True, "no staff photos on this PC: skipped"); return
    embs, mirror = [], []
    for _, _, im in ph:
        f = m.best_in(im)
        if f is None:
            continue
        e = m.embed(im, f)
        fl = cv2.flip(im, 1)
        g = m.best_in(fl)
        mirror.append(float(e @ m.embed(fl, g)) if g is not None else 0.0)
        embs.append(e)
    E = np.stack(embs); S = E @ E.T; off = S[~np.eye(len(E), dtype=bool)]
    check(f"{m.kind}: a face and its mirror image match", min(mirror) > m.same, f"min {min(mirror):.2f} > {m.same}")
    check(f"{m.kind}: different staff do not match", off.max() < m.name_at, f"max {off.max():.2f} < {m.name_at}")
    tiny = cv2.resize(ph[0][2], None, fx=0.12, fy=0.12)
    f = m.best_in(tiny)
    check("a tiny face is not good enough to count", f is None or not m.quality(tiny, f)[0],
          "no face found" if f is None else f"{f.size:.0f}px")


def test_alerts(m):
    home = Path(tempfile.mkdtemp())
    (home / "staff").mkdir()
    rng = np.random.default_rng(1)
    unit = lambda v: (v / np.linalg.norm(v)).astype(np.float32)          # noqa: E731
    A, B = unit(rng.normal(size=m.dim)), unit(rng.normal(size=m.dim))
    al = AL.Alerts({"unknown_person": True}, home / "cam", "Test camera", ROOT, log, faces=m)
    al.staff = [("a1", "Asha", A), ("b1", "Bharat", B)]
    al._staff_checked = time.time() + 3600                               # do not reload from disk
    al.staff_sig = "test"
    sent = []
    al.emit = lambda *a, **k: sent.append(a) or {"id": "x"}
    img = np.zeros((200, 200, 3), np.uint8)
    face = face_raw(50, 50, 80, 80)
    near = lambda v, k: unit(v + rng.normal(scale=k, size=m.dim))       # noqa: E731
    p = SimpleNamespace(id=7, box=(0, 0, 100, 200))
    al.face_sample(p, img, face, img, time.time(), vec=near(A, 0.03), good=True, info={"yaw": 0.1})
    check("one good face is not enough for a name", not getattr(p, "staff_name", None))
    al.face_sample(p, img, face, img, time.time(), vec=near(A, 0.03), good=True, info={"yaw": 0.1})
    check("two good faces close to one staff member: named", getattr(p, "staff_name", None) == "Asha")
    q = SimpleNamespace(id=8, box=(0, 0, 100, 200))
    for _ in range(5):
        al.face_sample(q, img, face, img, time.time(), vec=near(A, 0.03), good=False, info={"yaw": 0.9})
    check("poor faces (sideways / small) never name or alert", not getattr(q, "staff_name", None) and not sent)
    r = SimpleNamespace(id=9, box=(0, 0, 100, 200))
    mix = unit(A + B)                                                    # half way between two staff members
    for _ in range(3):
        al.face_sample(r, img, face, img, time.time(), vec=near(mix, 0.01), good=True, info={"yaw": 0.1})
    check("a face between two staff members gets no name (margin)", not getattr(r, "staff_name", None))
    check("... and no unknown alert either", not sent)
    u = SimpleNamespace(id=10, box=(0, 0, 100, 200))
    for i in range(3):
        al.face_sample(u, img, face, img, time.time(), vec=unit(rng.normal(size=m.dim)), good=True, info={"yaw": 0.1})
        if i < 2:
            check(f"no unknown alert after {i + 1} good face(s)", not sent)
    check("three good faces far from all staff: one unknown alert", len(sent) == 1)
    check("the person's best face photo is saved for the website", any((home / "cam" / "faces").glob("*.jpg")))
    # the admin enrols that "unknown" person afterwards: the next faces name them, and no second alert is sent
    newcomer = unit(rng.normal(size=m.dim))
    w = SimpleNamespace(id=11, box=(0, 0, 100, 200))
    for _ in range(3):
        al.face_sample(w, img, face, img, time.time(), vec=near(newcomer, 0.03), good=True, info={"yaw": 0.1})
    alerts_before = len(sent)
    al.staff = al.staff + [("c1", "Chirag", newcomer)]
    al.staff_ver += 1                                                   # what _staff_refresh does when the list changes
    check("after enrolling, the 'not staff' person is checked again", al.wants_face(w))
    for _ in range(2):
        al.face_sample(w, img, face, img, time.time(), vec=near(newcomer, 0.03), good=True, info={"yaw": 0.1})
    check("... and recognised by name", getattr(w, "staff_name", None) == "Chirag")
    check("... with no second unknown alert", len(sent) == alerts_before)


def test_snapshot_backoff():
    hits = []

    class H(BaseHTTPRequestHandler):
        def do_GET(self):
            hits.append(time.time())
            self.send_response(401)
            self.send_header("WWW-Authenticate", 'Digest realm="nvr", nonce="abc", qop="auth"')
            self.end_headers()

        def log_message(self, *a):
            pass

    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    d = Path(tempfile.mkdtemp()); (d / "camera.secret").write_text("wrong")
    s = FC.Snapshots(f"http://127.0.0.1:{srv.server_port}/cgi-bin/snapshot.cgi?channel=1", "admin", d / "camera.secret", every_s=0.05)
    t0 = time.time()
    while time.time() - t0 < 3:
        s.request(); time.sleep(0.02)
    srv.shutdown()
    check("a recorder that refuses the login is asked once, then left alone (no lock-out)", len(hits) <= 2 and s.pause_until > time.time() + 800,
          f"{len(hits)} requests in 3 s, next try in {s.pause_until - time.time():.0f} s")


if __name__ == "__main__":
    test_assign()
    m = FC.FaceModel(ROOT)
    test_model(m)
    test_alerts(m)
    test_snapshot_backoff()
    ok = sum(r[1] for r in RESULTS)
    for name, good, detail in RESULTS:
        print(f"  {'PASS' if good else 'FAIL'}  {name}" + (f"  ({detail})" if detail else ""))
    print(f"\n{ok}/{len(RESULTS)} passed")
    sys.exit(0 if ok == len(RESULTS) else 1)
