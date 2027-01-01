"""Everybody in the view of one camera: puts the other parts together. Gets pictures with found people, gives entries and
face photos. It starts no threads and reads no clock, so a recorded video gives the same result every time."""
import logging
import math
import time
from dataclasses import dataclass

import numpy as np

from . import faces as F
from . import looks, photos
from .entries import Entries
from .finder import overlap
from .names import MAX_PHOTOS, Naming, mean
from .person import Person
from .tracker import Tracker

log = logging.getLogger("people")

BODY_POINTS, BODY_HEIGHT = 4, 0.06               # a new person: points the model is sure of, share of the picture height
KNOWN_HITS = 6                                   # sightings after which a lost person is looked for again
FORGET = 30.0
FACE_EVERY = 0.25


@dataclass
class FaceJob:
    number: int
    head: tuple
    others: list


@dataclass
class FaceFound:
    """An answer to a FaceJob; at: when the picture was taken, not when the answer came."""
    number: int
    frame: object
    at: float
    face: F.Face
    weight: float
    facts: dict
    numbers: object
    coarse: bool                                 # from the sub-stream: not for training photos


def look_for_faces(model, frame, jobs, at, scale=1.0, coarse=False):
    """Does the face jobs of one picture. Slow: runs outside the loop that counts."""
    for j in jobs:
        f = model.of_head(frame, j.head, j.others)
        if f is None:
            continue
        weight, facts = F.quality(frame, f, scale)
        numbers = model.numbers(frame, f) if weight > 0 else None
        if numbers is not None:
            yield FaceFound(j.number, frame, at, f, weight, facts, numbers, coarse)


class Scene:
    """out: has entry(camera, entry) and faces(camera, record), which says True once the photos are saved. door: "in", "out" or None for both."""

    def __init__(self, camera, lines, door, gallery, out):
        self.camera, self.gallery, self.out = camera, gallery, out
        self.lines = [l for l in lines or [] if len(l.get("a") or []) == 2 and len(l.get("b") or []) == 2]
        self.door = bool(self.lines)
        # at a door the next person soon stands where the last one was: the tracker forgets quickly, looks decide
        self.tracker = Tracker(remember=12 if self.door else 60)
        self.people, self.alias, self._new, self.now, self.fps = {}, {}, 1_000_000, 0.0, 10.0
        self._times = []
        self.naming = Naming(gallery, lambda p: [q for q in self.people.values() if q is not p and self.now - q.last < 2.0],
                             lambda q: self.now - q.last < max(0.5, 2.5 / max(self.fps, 0.5)))
        self.entries = Entries(self.lines, {door} if door else {"in", "out"}, door != "out",
                               lambda p: self.naming.decide(p, last=True), self._save_faces, self._save_entry)
        self.here, self.frame, self.coarse, self.scale = [], None, False, 1.0

    # ---- one picture
    def step(self, frame, found, now, scale=1.0, coarse=False):
        self.now, self.frame, self.coarse, self.scale = now, frame, coarse, scale
        self._times = [t for t in self._times if now - t <= 2] + [now]
        if len(self._times) > 4:
            self.fps = (len(self._times) - 1) / max(0.1, now - self._times[0])
        here, edge = [], np.array([frame.shape[1], frame.shape[0]] * 2, np.float32)
        for number, box, row in self.tracker.step(found.boxes, found.scores):
            box = box.clip(0, edge)                           # the guess may reach over the edge of the picture
            p = self._whose(number, box, found.points[row], found.sure[row], here)
            if p is None:
                continue
            p.see(box, found.points[row], found.sure[row], now)
            if self.door:                                     # from the first picture on: people appear right at the door
                self.entries.step(p, frame, now)
            here.append(p)
        looks.watch(here, frame, now, self.door, self.fps, self._split, self._swap)
        self.here = here
        self.entries.flush(now)
        for n in [n for n, p in self.people.items() if now - p.last > FORGET]:
            del self.people[n]
            self.alias = {t: k for t, k in self.alias.items() if k != n}

    def wait(self, now):
        """No picture at the moment (camera reconnecting): entries still get finished."""
        self.now = max(self.now, now)
        self.entries.flush(self.now)

    def finish(self):
        """The service stops: save what was counted, with or without a name."""
        self.entries.flush(self.now + 60)

    def _number(self):
        self._new += 1
        return self._new

    def _whose(self, track, box, points, sure, here):
        """The person behind a track number; a new one if need be; None for a chair, a coat or a reflection."""
        n = self.alias.get(track, track)
        if any(p.number == n for p in here):                  # two tracks of one person at the same moment: two people
            n = self.alias[track] = self._number()
        p = self.people.get(n)
        if p is not None and not self._same(p, box, points, sure):
            n, p = self._number(), None
            self.alias[track] = n
        if p is not None:
            return p
        if float(box[3] - box[1]) < BODY_HEIGHT * self.frame.shape[0] or int((sure >= 0.5).sum()) < BODY_POINTS:
            if self.alias.get(track) not in self.people:
                self.alias.pop(track, None)
            return None
        old = self._back_again(box, looks.look_of(self.frame, box, points, sure))
        if old is not None and old not in here:
            self.alias[track] = old.number
            return old
        p = self.people[n] = Person(n, self.now)
        return p

    def _same(self, p, box, points, sure):
        """The tracker found a lost person again. It only compares places, so at a door the next person got the number."""
        if not self.door or p.look is None or self.now - p.last < max(0.35, 2.5 / max(self.fps, 0.5)):
            return True
        a = looks.like(looks.look_of(self.frame, box, points, sure), p.look)
        return a is None or a >= looks.SAME - 0.1

    def _back_again(self, box, look):
        """A new track close to where a known person was lost a moment ago, in the same clothes, is that person."""
        best, best_score = None, 0.0
        for q in self.people.values():
            gap = self.now - q.last
            if q.box is None or q.hits < KNOWN_HITS or not 0 < gap <= (2.0 if self.door else 20.0):
                continue
            w = max(1.0, float(q.box[2] - q.box[0]))
            dist = math.hypot(box[0] + box[2] - q.box[0] - q.box[2], box[1] + box[3] - q.box[1] - q.box[3]) / 2 / w
            near, like = float(overlap(box, q.box)[0, 0]), looks.like(look, q.look)
            if like is None and self.door and (gap > 1.0 or near < 0.5):
                continue
            need = looks.SAME - (0.25 if not self.door else 0.1 if gap < 0.6 and near >= 0.6 else 0.0)
            if like is not None and like < need:
                continue
            # covered for a moment while walking on: further away, when the clothes are clearly the same
            walked = like is not None and like >= looks.SAME + 0.05 and gap < 2.5 and dist < 0.5 + 0.8 * gap
            score = near + max(0.0, 1 - dist) * 0.5 + (0.1 if walked else 0.0)
            if (near >= 0.3 or dist < 0.5 or walked) and score > best_score:
                best, best_score = q, score
        return best

    # ---- numbers put right
    def _point(self, *pairs):
        """Track numbers that led to one person now lead to another: pairs of (old, new) person numbers."""
        to = dict(pairs)
        for t in set(self.alias) | {a for a in to if a not in self.alias}:
            n = self.alias.get(t, t)
            if n in to:
                self.alias[t] = to[n]

    def _swap(self, p, q, since):
        self._point((p.number, q.number), (q.number, p.number))
        self.entries.swap(p, q, since)

    def _split(self, p, since=None):
        odd, p.face.odd = (p.face.odd[-2:] if since is None else []), []
        since = odd[0][0] if since is None else since
        new = Person(self._number(), self.now)
        self.people[new.number] = new
        new.last = p.last
        self.entries.split(p, new, since)
        if odd:
            new.face.vecs, new.face.weights, new.face.good = [o[1] for o in odd], [o[2] for o in odd], sum(o[2] >= 1 for o in odd)
        self._point((p.number, new.number))
        log.info("the track of person %d is somebody else now: person %d", p.number, new.number)
        return new

    # ---- faces: looked for outside, several times a second, only of people who still need it
    def face_jobs(self):
        todo = []
        for p in self.here:
            f = p.face
            if p.hits < 2:
                continue
            wanted = self.naming.wanted(p)
            # named: now and then, to notice a track that jumps to somebody else. Often again at the line (tries from 0)
            wait = 1.0 if f.tries >= 16 or (f.staff and f.tries >= 8) else FACE_EVERY
            if f.tries >= 60 or not (f.staff or wanted):
                wait = 2.0
            if not self.door and not wanted:
                wait = 20.0
            if self.now - f.asked >= wait - 0.02:
                todo.append(p)
        heads, jobs = {p.number: p.head() for p in self.here} if todo else {}, []
        for p in sorted(todo, key=lambda p: p.face.asked)[:3]:
            p.face.asked, p.face.tries = self.now, p.face.tries + 1
            jobs.append(FaceJob(p.number, heads[p.number], [h for n, h in heads.items() if n != p.number]))
        return jobs

    def face_found(self, a: FaceFound):
        p = self.people.get(a.number)
        if p is None:
            return
        usable, before = photos.usable(p, a.at, self.door), p.face.staff
        what = self.naming.face(p, a.numbers, a.weight, a.at)
        if what == "other":
            new = self._split(p)
            self.here = [new if q is p else q for q in self.here]
            return
        kept = what == "kept" and usable and not a.coarse and self._keep(p, a)
        if (kept or p.face.staff != before) and (not self.door or self.entries.may_save(p)):
            self._save_faces(p)
        if what != "kept" or not usable:
            return
        if self.door and not p.face.odd and p.face.fits(a.numbers):        # surely their own face: the picture to show
            score = 2000 + a.face.size * a.weight
            if photos.better(p, score, a.at):
                p.photo = photos.portrait(a.frame, a.face, score, a.at) or p.photo

    def _keep(self, p, a):
        """Keeps the best few face photos, each a bit different: together they enrol somebody far better than one."""
        f, q = p.face, a.face.size * a.face.score * (1 - min(1.0, a.facts["turn"])) * a.weight
        if any(float(a.numbers @ x["vec"]) > 0.92 for x in f.photos):
            return False
        if len(f.photos) >= MAX_PHOTOS:
            if q <= f.photos[-1]["q"]:
                return False
            f.photos.pop()
        pic = F.crop(a.frame, a.face)
        if pic is None:
            return False
        f.photos.append({"q": q, "face": photos.face_jpg(pic), "scene": photos.scene_jpg(a.frame, 960, 78), "vec": a.numbers, "facts": a.facts, "n": f.made})
        f.made += 1
        f.photos.sort(key=lambda x: -x["q"])
        return True

    # ---- results
    def _save_faces(self, p):
        f = p.face
        f.photos = [x for x in f.photos if x["n"] in f.saved or f.fits(x["vec"])]        # surely theirs, for training
        if not f.photos:
            return
        f.id = f.id or f"{time.strftime('%Y%m%d-%H%M%S', time.localtime(self.now))}-{self.camera}-{p.number}"
        fresh = [x for x in f.photos if x["n"] not in f.saved]
        if self.out.faces(self.camera, {"id": f.id, "at": self.now, "track": p.number, "photos": [x["n"] for x in f.photos], "fresh": fresh,
                                        "vec": mean([x["vec"] for x in f.photos]), "model": F.KIND, "staff_id": f.staff, "name": self.gallery.names.get(f.staff),
                                        "score": f.score, "margin": f.margin, "seen": f.good}):
            f.saved |= {x["n"] for x in fresh}
            for x in fresh:
                x["face"] = x["scene"] = None

    def _save_entry(self, e):
        self.out.entry(self.camera, e)
