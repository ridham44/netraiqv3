"""Counting, numbers, names and the service, with made-up people: no camera, no models, no office pictures (about 5 s).
Run: python tests/test_people.py"""
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from capture.camera import Picture  # noqa: E402
from people import lines as L  # noqa: E402
from people.faces import Face  # noqa: E402
from people.finder import Found  # noqa: E402
from people.names import Gallery, Naming  # noqa: E402
from people.person import Person  # noqa: E402
from people.scene import FaceFound, Scene  # noqa: E402
from people.tracker import Tracker  # noqa: E402
from service import Quiet, Service  # noqa: E402

LINE = {"id": "l1", "a": [0.1, 0.5], "b": [0.9, 0.5], "in": 1}               # inside is below
GATE = {**LINE, "checks": [{"a": [0.1, 0.6], "b": [0.9, 0.6]}, {"a": [0.9, 0.7], "b": [0.1, 0.7]}]}      # the last one drawn backwards
W, H, T0 = 640, 480, 1_800_000_000.0
RED, BLUE, GREEN = (40, 40, 200), (200, 60, 30), (40, 180, 40)


def scene_of(*people):
    """people: (x, feet y, colour) in shares of the picture -> (picture, found people)."""
    img, boxes, pts = np.full((H, W, 3), 127, np.uint8), [], []
    for x, y, colour in people:
        x1, y1, x2, y2 = x * W - 30, y * H - 150, x * W + 30, y * H
        img[int(max(0, y1)):int(y2), int(max(0, x1)):int(x2)] = colour
        boxes.append([x1, y1, x2, y2])
        p = np.zeros((17, 2), np.float32)
        p[:5] = [(x * W + d, y1 + 15) for d in (0, 5, -5, 9, -9)]
        p[5:7], p[11:13], p[13:15], p[15:17] = [(x1 + 50, y1 + 35), (x1 + 10, y1 + 35)], [(x1 + 45, y1 + 85), (x1 + 15, y1 + 85)], [(x1 + 45, y1 + 115), (x1 + 15, y1 + 115)], [(x1 + 45, y2), (x1 + 15, y2)]
        pts.append(p)
    n = len(boxes)
    return img, Found(np.array(boxes, np.float32).reshape(-1, 4), np.full(n, 0.9), np.array(pts, np.float32).reshape(-1, 17, 2), np.full((n, 17), 0.9))


class Out:
    def __init__(self):
        self.entries, self.records = [], []

    def entry(self, camera, e):
        self.entries.append(e)

    def faces(self, camera, r):
        self.records.append(r)
        return True


class NoGallery:
    version, names = 0, {}
    def rank(self, v): return []
    def nearest(self, v): return -1.0


def unit(*v):
    a = np.zeros(8, np.float32)
    a[:len(v)] = v
    return a / np.linalg.norm(a)


class People(Gallery):
    def __init__(self, **staff):
        self.version, self.names = 1, {k: k.title() for k in staff}
        self._one = {k: np.stack([v]) for k, v in staff.items()}
        self._mean = dict(staff)


def walk(paths, line=LINE, door=None, seconds=6.0, gallery=None, each=None):
    """paths: functions time -> (x, y, colour) or None. Returns what was counted."""
    out = Out()
    s = Scene("cam", [line] if line else [], door, gallery or NoGallery(), out)
    for i in range(int(seconds * 10)):
        t = i / 10
        s.step(*scene_of(*[q for q in (p(t) for p in paths) if q]), T0 + t)
        if each:
            each(s, t)
    s.finish()
    return [e.way for e in out.entries if e.way != "seen"], out, s


def straight(x, y0, y1, start=0.0, took=2.5, colour=RED, stay=1.0):
    """Walks from y0 to y1, then stands there for a moment."""
    return lambda t: None if not start <= t <= start + took + stay else (x, y0 + (y1 - y0) * min(1.0, (t - start) / took), colour)


class Counting(unittest.TestCase):
    def test_in_and_out(self):
        for line in (LINE, GATE):
            self.assertEqual(walk([straight(.5, .4, .9)], line)[0], ["in"])
            self.assertEqual(walk([straight(.5, .9, .4)], line)[0], ["out"])

    def test_in_camera_records_only_in(self):
        self.assertEqual(walk([straight(.5, .9, .4)], door="in")[0], [])
        self.assertEqual(walk([straight(.5, .4, .9)], door="out")[0], [])
        self.assertEqual(walk([straight(.5, .9, .4)], door="out")[0], ["out"])

    def test_turning_back_counts_nobody(self):
        there_and_back = lambda t: (.5, .4 + .25 * np.sin(np.pi * min(1, t / 4)), RED)           # over two lines, not the third
        self.assertEqual(walk([there_and_back], GATE)[0], [])

    def test_swaying_on_the_line(self):
        self.assertEqual(walk([lambda t: (.5, .5 + .02 * np.sin(6 * t), RED)])[0], [])
        self.assertEqual(walk([lambda t: (.5, .6 + .02 * np.sin(6 * t), RED)], GATE)[0], [])

    def test_walking_past_beside_the_line(self):
        short = {**LINE, "a": [0.1, 0.5], "b": [0.3, 0.5]}
        self.assertEqual(walk([straight(.7, .4, .9)], short)[0], [])

    def test_back_and_forth_counts_every_real_walk_over_check_lines(self):
        self.assertEqual(walk([lambda t: (.5, .65 - .25 * np.cos(np.pi * t / 3), RED)], GATE, seconds=9.5)[0], ["in", "out", "in"])

    def test_two_side_by_side(self):
        ways, out, _ = walk([straight(.35, .4, .9), straight(.65, .4, .9, colour=BLUE)], GATE)
        self.assertEqual(ways, ["in", "in"])
        self.assertEqual(len({e.p.number for e in out.entries}), 2)

    def test_next_person_in_the_doorway_is_somebody_else(self):
        """Red leaves through the door, and blue comes in just where red was last seen."""
        ways, out, _ = walk([straight(.5, .9, .4, 0, 2, RED, 0), straight(.5, .4, .9, 2.6, 2, BLUE)], seconds=8)
        self.assertEqual(ways, ["out", "in"])
        self.assertEqual(len({e.p.number for e in out.entries if e.way != "seen"}), 2)

    def test_covered_for_a_moment_stays_one_person(self):
        p = straight(.5, .4, .9, took=3)
        ways, _, s = walk([lambda t: None if 1.3 < t < 2.0 else p(t)], GATE)
        self.assertEqual(ways, ["in"])

    def test_a_chair_is_nobody(self):
        out, img_found = Out(), scene_of((.5, .6, RED))
        img_found[1].sure[:] = 0.1
        s = Scene("cam", [LINE], None, NoGallery(), out)
        for i in range(20):
            s.step(*img_found, T0 + i / 10)
        self.assertEqual(len(s.people), 0)

    def test_photo_is_never_from_before_the_line(self):
        _, out, _ = walk([straight(.5, .4, .9)], GATE)
        e = out.entries[0]
        self.assertGreaterEqual(e.photo.at, e.since - 0.05)
        self.assertLessEqual(e.photo.at, e.at + 3)

    def test_changed_numbers_are_put_right(self):
        """Red and blue meet; from then on each has the other's number. Afterwards each has their own walk again."""
        s = Scene("cam", [GATE], None, NoGallery(), Out())
        for i in range(8):
            s.step(*scene_of((.3, .4, RED), (.7, .8, BLUE)), T0 + i / 10)
        red, blue = s.here
        r, b = red.walk, blue.walk
        s._swap(red, blue, T0 + 0.5)
        self.assertIs(red.walk, b)
        self.assertEqual((s.alias[red.number], s.alias[blue.number]), (blue.number, red.number))
        s._swap(red, blue, T0 + 0.5)
        self.assertIs(red.walk, r)


class Tracking(unittest.TestCase):
    def test_numbers_stay(self):
        t, seen = Tracker(), set()
        for i in range(30):
            a = [100 + 6 * i, 100, 160 + 6 * i, 250]
            b = [500 - 6 * i, 110, 560 - 6 * i, 260]
            got = t.step([a, b] if i not in (10, 11) else [b], [.9, .8][:2 if i not in (10, 11) else 1])
            seen |= {n for n, _, _ in got}
        self.assertEqual(seen, {1, 2})

    def test_unsure_boxes_start_nobody(self):
        t = Tracker()
        self.assertEqual([t.step([[0, 0, 50, 100]], [.28]) for _ in range(5)], [[]] * 5)

    def test_nothing_in_the_picture(self):
        t = Tracker()
        t.step([[0, 0, 50, 100]], [.9])
        self.assertEqual([t.step([], []) for _ in range(20)][-1], [])
        self.assertEqual(t.tracks, [])


class Names(unittest.TestCase):
    def setUp(self):
        self.asha, self.ravi = unit(1), unit(0, 1)
        self.n = Naming(People(asha=self.asha, ravi=self.ravi), lambda p: self.others, lambda q: True)
        self.others = []

    def faces(self, p, *vs, w=1.0):
        return [self.n.face(p, v, w, T0 + i) for i, v in enumerate(vs)]

    def test_clear_match_needs_two_faces(self):
        p = Person(1, T0)
        self.faces(p, unit(.8, 0, .6))
        self.assertIsNone(p.face.staff)
        self.faces(p, unit(.8, .1, .6))
        self.assertEqual(p.face.staff, "asha")

    def test_between_two_people_gives_no_name(self):
        p = Person(1, T0)
        self.faces(p, *[unit(.7, .7, .1 * i) for i in range(6)])
        self.assertIsNone(p.face.staff)

    def test_stranger(self):
        p = Person(1, T0)
        self.faces(p, *[unit(0, 0, 1, .1 * i) for i in range(3)])
        self.assertTrue(p.face.stranger)
        self.assertFalse(self.n.wanted(p))
        self.n.gallery.version += 1                                          # staff were added: look again
        self.assertTrue(self.n.wanted(p))

    def test_one_good_face_when_no_more_come(self):
        p = Person(1, T0)
        self.faces(p, unit(.8, 0, .6))
        self.n.decide(p, last=True)
        self.assertEqual(p.face.staff, "asha")

    def test_track_that_jumped_to_somebody_else(self):
        p, x, y = Person(1, T0), unit(.45, 0, 0, .9), unit(0, 0, 1)
        self.assertEqual(self.faces(p, x, x), ["kept", "kept"])
        self.assertEqual(self.faces(p, y, y), [None, "other"])

    def test_no_name_while_the_newest_faces_disagree(self):
        """First a few faces of somebody waiting at the door, then side faces of the person who really came in."""
        p = Person(1, T0)
        self.n.gallery._one, self.n.gallery._mean = {}, {}
        self.faces(p, unit(.5, 0, .85), unit(.5, 0, .85))
        self.faces(p, unit(0, 0, 0, 1), unit(0, 0, 0, 0, 1), w=0.4)
        g = People(asha=self.asha)
        self.n.gallery = g
        self.n.decide(p, last=True)
        self.assertIsNone(p.face.staff)

    def test_nobody_is_twice_in_the_picture(self):
        p, q = Person(1, T0), Person(2, T0)
        self.faces(q, unit(.6, 0, .8), unit(.6, 0, .8))
        self.others = [q]
        self.faces(p, self.asha, self.asha)
        self.assertEqual((p.face.staff, q.face.staff), ("asha", None))

    def test_name_and_face_photos_reach_the_entry(self):
        g, n = People(asha=self.asha, ravi=self.ravi), [0]

        def each(s, t):
            for j in s.face_jobs():
                n[0] += 1
                f = Face(np.array([j.head[0] - 20, j.head[1] - 20, 40, 50], np.float32), np.zeros((5, 2), np.float32), .9)
                s.face_found(FaceFound(j.number, s.frame, s.now, f, 1.0, {"turn": .1}, unit(.8, .1 * (n[0] % 3), .5 * (n[0] % 4)), False))
        ways, out, _ = walk([straight(.5, .4, .9)], GATE, gallery=g, each=each)
        self.assertEqual((ways, out.entries[0].p.face.staff), (["in"], "asha"))
        self.assertGreaterEqual(out.entries[0].photo.score, 2000)
        self.assertEqual(out.records[-1]["staff_id"], "asha")
        self.assertGreater(len(out.records[-1]["photos"]), 1)


class FakeCamera:
    def __init__(self, cfg, pictures):
        self.id, self.pictures, self.closed = cfg["id"], pictures, False
    def step(self, m): pass
    def picture(self): return self.pictures.pop(0) if self.pictures else None
    def health(self): return {"id": self.id, "stream": "main", "events": []}
    def close(self): self.closed = True


class TheService(unittest.TestCase):
    def test_from_pictures_to_an_entry_with_photos(self):
        said, opened, p = [], {}, straight(.5, .4, .9)
        todo = [scene_of(*[q for q in [p(i / 10)] if q]) for i in range(60)]
        found = iter([f for _, f in todo])

        def open(c):  # noqa: A001
            opened[c["id"]] = FakeCamera(c, [Picture(i, time.time() + i / 10, "main" if i != 20 else "sub", f) for i, (f, _) in enumerate(todo)] if c["ai"] else
                                         [Picture(0, time.time(), "main", todo[0][0])] * 3)
            return opened[c["id"]]
        with tempfile.TemporaryDirectory() as d:
            s = Service(lambda frame: next(found), None, NoGallery(), d, lambda **m: said.append(m), open=open)
            s.jobs.put((None, None, None))                                # no face models here
            cams = [{"id": "a", "url": "x", "ai": True, "door": "in", "lines": [GATE]}, {"id": "b", "url": "y", "ai": False}]
            s.set(cams)
            while s.step():
                pass
            self.assertEqual(list(opened), ["a"])                         # b: nobody looks at it
            s.view(["b"])
            s.still(5, "b")
            for _ in range(3):
                s.step()
            self.assertEqual([m.get("live") or m.get("still") for m in said if "jpeg" in m][:2], [5, "b"])
            keep = s.places["a"]
            s.set([{**cams[0], "name": "new"}, cams[1]])
            self.assertIs(s.places["a"], keep)                            # people in view stay known
            s.set(cams[1:])
            self.assertTrue(opened["a"].closed)
            e, = [m["entry"] for m in said if "entry" in m]
            self.assertEqual((e["camera_id"], e["dir"], e["line"], e["staff_id"]), ("a", "in", "l1", None))
            for k in ("photo", "scene"):
                self.assertTrue((Path(d) / e[k]).read_bytes().startswith(b"\xff\xd8"), k)
            json.dumps(said)
            s.cameras.close()

    def test_quiet_camera_is_looked_at_once_a_second(self):
        q, a, looked = Quiet(), scene_of()[0], 0
        b = scene_of((.5, .8, RED))[0]
        for i in range(100):
            if not q.skip(a, T0 + i / 10):
                looked += 1
                q.looked_at(0, T0 + i / 10)
        self.assertIn(looked, range(9, 13))
        self.assertFalse(q.skip(b, T0 + 10.05))                           # something moved


if __name__ == "__main__":
    unittest.main(verbosity=1)
