"""Who came in and who went out: from a step over the line to a finished entry with name and photo."""
import logging
import math
from dataclasses import dataclass

from . import lines as L
from . import photos
from .person import Person, Photo

log = logging.getLogger("people")

NAME_WAIT = 8.0                                  # wait this long for the name
SEEN_WAIT = 12.0
SEEN_HITS = 5                                    # sightings before somebody is listed as "seen"


@dataclass
class Entry:
    p: Person
    at: float
    way: str                                     # in | out | seen
    line: str = ""
    weak: bool = False
    since: float = 0.0                           # stepped over the first line
    photo: Photo = None                          # the moment of the crossing
    face: Photo = None                           # a better one with their face

    @property
    def id(self):
        return "%d-%d-%s" % (int(self.at * 1000), self.p.number, f"{self.line}-{self.way}" if self.line else self.way)


class Entries:
    """ways: directions this camera records; listed: also people who came through the door without a clear crossing.
    last_chance(p): one more try to name somebody; counted(p): now their face photos may be kept; save(entry)."""

    def __init__(self, lines, ways, listed, last_chance, counted, save):
        self.lines, self.ways, self.listed = lines, ways, listed
        self.gates = [L.with_checks(l) if l.get("checks") else None for l in lines]
        self.last_chance, self.counted, self.save = last_chance, counted, save
        self.open, self.seen = [], {}

    def _id(self, i):
        return str(self.lines[i].get("id") or i)

    # ---- a person moved
    def step(self, p, frame, now):
        H, W = frame.shape[:2]
        x, y = float(p.box[0] + p.box[2]) / 2 / W, float(p.box[3]) / H                # the feet
        if p.first_at is None:
            p.first_at = (x, y)
        for i, line in enumerate(self.lines):
            gate = self.gates[i]
            if gate:
                hx, hy, _ = p.head()
                m = L.pass_gate(p.walk.lines.setdefault(i, L.Gate()), gate, x, y, (hx / W, hy / H), now)
            else:
                m = L.pass_line(p.walk.lines.setdefault(i, L.Plain()), line, x, y, now, p.walk.steps)
            if m.stepped:
                self._pictures_from(p, now)
            if gate and m.way:                                # a real walk over all lines: may count again and again
                self._cross(p, i, m, frame, now)
            elif m.back and now - p.counted_at > photos.AFTER:
                p.pictures_from = None                        # turned around: nobody crossed
            elif not gate and m.turned_to:
                wrong = self._take_back_weak(p, i, m.turned_to, now)
                # swaying on the line is not a crossing, and each direction counts once per person
                if m.way and not (wrong and m.came < 2 * L.DEPTH) and m.way not in p.counted:
                    self._cross(p, i, m, frame, now)
        self._photo(p, frame, now)
        self._list(p, x, y, frame, now)

    def _pictures_from(self, p, now):
        for e in self.open:                                   # a crossing just before keeps the picture it has
            if e.p is p:
                self._best_photo(e)
        p.pictures_from, p.photo = now, None
        if not p.face.saved:
            p.face.photos = []
        p.face.tries = 0

    def _take_back_weak(self, p, i, way, now):
        """Counted at the very first glimpse at the line and now walking the other way: that glimpse was wrong."""
        wrong = [e for e in self.open if e.p is p and e.weak and now - e.at < 3 and e.way != way and e.line == self._id(i)]
        for e in wrong:
            self.open.remove(e)
            s = p.walk.lines[i]
            s.far = max(s.far, L.DEPTH)                       # if they do cross after all, that counts
            p.counted.discard(e.way)
            if e.way == "in":
                p.came_in = False
        return bool(wrong)

    def _cross(self, p, i, m, frame, now):
        p.counted.add(m.way)
        if m.way not in self.ways:
            return
        p.counted_at = now
        if p.pictures_from is None:
            self._pictures_from(p, now)
        self.open.append(Entry(p, now, m.way, self._id(i), m.weak, m.since or now, photos.body(frame, p.box, 0, now)))
        self.counted(p)
        if m.way == "in":                                     # one entry per person: it replaces their "seen"
            p.came_in = True
            self.seen.pop(p.number, None)
        log.info("person %d went %s", p.number, m.way)

    # ---- pictures
    def _photo(self, p, frame, now):
        if photos.usable(p, now, True):
            w = float((p.box[2] - p.box[0]) * (p.box[3] - p.box[1])) / 1e6
            score = p.face_points() or w
            if photos.better(p, score, now):
                p.photo = photos.body(frame, p.box, score, now) or p.photo

    def _best_photo(self, e):
        """Their best face between the first line and shortly after the crossing, else the crossing itself."""
        a = e.p.photo
        if a and a.score >= 1000 and a.score > (e.face.score if e.face else 0) \
                and e.since - 0.05 <= a.at <= e.at + (3.0 if a.score >= 2000 else 0.3):
            e.face = a
        return e.face or e.photo

    # ---- "seen": came through the door, but no clear crossing
    def _list(self, p, x, y, frame, now):
        if not self.listed or p.hits < SEEN_HITS or p.listed or p.came_in or p.number in self.seen:
            return
        if not L.inside(self.lines, x, y) or any(isinstance(g, L.Gate) and g.zone != 1 for g in p.walk.lines.values()):
            return
        # people already inside, walking around the room, are not listed again and again
        if L.near(self.lines, *p.first_at) and math.hypot(x - p.first_at[0], y - p.first_at[1]) >= 0.04:
            self.seen[p.number] = Entry(p, now, "seen")
            if p.pictures_from is None:
                self._pictures_from(p, now)
                p.photo = photos.body(frame, p.box, 0, now)
            self.counted(p)

    def may_save(self, p):
        """May their face photos be written? Only of people who were counted or listed."""
        return p.counted_at >= max(1.0, p.pictures_from or 0.0) or p.listed or p.number in self.seen

    # ---- finished entries
    def flush(self, now):
        keep = []
        for e in self.open:
            p, photo = e.p, self._best_photo(e)
            if p.hits < 2:                                    # never became a real person: dropped after a while
                if now - e.at < 2 * NAME_WAIT:
                    keep.append(e)
                continue
            named, age = p.face.staff, now - e.at
            if (e.weak and age < 3) or (not named and age < NAME_WAIT) or (named and age < 1.5 and now - p.last < 1):
                keep.append(e)
                continue
            if not named:
                self.last_chance(p)
            e.photo = photo
            self.save(e)
        self.open = keep
        for n, e in list(self.seen.items()):
            if e.p.face.staff or now - e.p.last > 3 or now - e.at >= SEEN_WAIT:
                del self.seen[n]
                e.p.listed, e.photo = True, e.p.photo
                self.save(e)

    # ---- numbers put right
    def _take_back(self, e):
        self.open.remove(e)
        log.info("person %d: %s taken back, two people only changed numbers", e.p.number, e.way)

    def swap(self, p, q, since):
        """p and q changed numbers when they met: each gets their own track back. What happened before stays."""
        had = {o.number: set(o.counted) if o.counted_at < since else set() for o in (p, q)}
        p.walk, q.walk = q.walk, p.walk
        new = lambda o: o.counted_at >= since
        done = [(set() if new(a) else a.counted) | (b.counted if new(b) else set()) for a, b in ((p, q), (q, p))]

        def move(at, keys, empty):
            a, b = [[getattr(o, k) for k in keys] for o in (p, q)]
            na, nb = (at(p) or 0.0) >= since, (at(q) or 0.0) >= since
            for o, own, new_own, other, new_other in ((p, a, na, b, nb), (q, b, nb, a, na)):
                for k, v in zip(keys, other if new_other else empty if new_own else own):
                    setattr(o, k, v)
        move(lambda o: o.photo.at if o.photo else 0.0, ["photo"], [None])
        move(lambda o: o.pictures_from, ["pictures_from"], [None])
        move(lambda o: o.counted_at, ["counted_at", "came_in"], [0.0, False])
        p.counted, q.counted = done
        for e in list(self.open):
            if e.p not in (p, q):
                continue
            if e.at >= since:                                 # counted under the wrong number meanwhile
                e.p = q if e.p is p else p
                if e.way in had[e.p.number] and not any(self.gates):
                    self._take_back(e)                        # that one had crossed already
            elif e.face and e.face.at >= since:               # their own crossing, with a picture of the other one
                e.face = None
        for i, gate in enumerate(self.gates):
            g, h = p.walk.lines.get(i), q.walk.lines.get(i)
            if gate and g and h:
                self._swap_zones(i, p, q, g, h, since)
        log.info("person %d and %d changed numbers when they met: put right", p.number, q.number)

    def _swap_zones(self, i, p, q, g, h, since):
        """On which side of the check lines each of them was before they met is their own again."""
        own_h, own_g = [x.was if x.turned >= since else x.zone for x in (g, h)]
        if g.since < since and h.since < since:
            g.since, h.since = h.since, g.since
        for who, x, own in ((p, g, own_g), (q, h, own_h)):
            if x.turned < since:
                x.zone = own
            elif own and x.zone == own:                       # on that side all along: nobody crossed there
                for e in [e for e in self.open if e.p is who and e.at >= since and e.line == self._id(i)]:
                    self._take_back(e)
                    who.counted.discard(e.way)
                    if e.way == "in":
                        who.came_in = False

    def split(self, p, new, since):
        """From `since` on the track of p was somebody else: new. What was counted since then is theirs."""
        new.walk, p.walk = p.walk, p.walk.without_lines()
        new.hits, new.first_at = p.hits, p.first_at
        if any(isinstance(g, L.Gate) and g.since for g in new.walk.lines.values()):
            new.pictures_from = since                         # on their way over the lines right now
        for e in self.open:
            if e.p is not p:
                continue
            if e.at >= since:
                e.p = new
                new.counted.add(e.way), p.counted.discard(e.way)
                new.counted_at, new.pictures_from = e.at, max(since, e.since)
                p.counted_at, p.pictures_from = 0.0, None
                if e.way == "in":
                    new.came_in, p.came_in = True, False
            elif e.face and e.face.at >= since - 0.3:
                e.face = None
        if p.photo and p.photo.at >= since - 0.3:
            p.photo = None
        p.last = min(p.last, since)
