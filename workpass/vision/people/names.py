"""Who is it? Several faces of one person together decide the name; a doubtful one stays without a name."""
import json
import logging
import threading
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np

log = logging.getLogger("people")

# likeness of two faces, -1 to 1. Measured on office footage: with these limits 0 to 1.5 % of strangers get a staff name
NAME, AHEAD = 0.38, 0.08                         # enough for a name, and this far ahead of the next person
NAME_LOW, LEAD = 0.30, 0.12                      # or less, with a clear lead
ONE = 0.42                                       # a single good face, when no more will come
STRANGER = 0.20                                  # every good face below this: not staff
SAME, NOT_SAME, FITS = 0.45, 0.28, 0.36          # two faces of one person; below: somebody else; surely theirs
NOT_OWN = 0.15                                   # a staff photo that looks like none of the person's others
MAX_FACES, MAX_PHOTOS = 14, 6


def mean(vecs, weights=None):
    m = np.average(np.stack(vecs), axis=0, weights=weights)
    return m / (np.linalg.norm(m) + 1e-9)


@dataclass
class FaceNotes:
    """The faces of one person seen so far, and what they say."""
    asked: float = 0.0                           # last face check, and how many since the line
    tries: int = 0
    vecs: list = field(default_factory=list)
    weights: list = field(default_factory=list)
    odd: list = field(default_factory=list)      # faces that did not fit: (time, numbers, weight)
    good: int = 0
    staff: str = None                            # id of the staff member
    score: float = None
    margin: float = None
    nearly: str = None
    stranger: bool = False
    version: int = -1                            # of the staff list, when "stranger" was decided
    photos: list = field(default_factory=list)   # best first: {"q", "face", "scene", "vec", "facts", "n"}
    made: int = 0
    saved: set = field(default_factory=set)
    id: str = None

    def fits(self, vec):
        """Does this face clearly look like the person's other ones? Yes while there are fewer than two others."""
        rest = [(v, w) for v, w in zip(self.vecs, self.weights) if v is not vec]
        return len(rest) < 2 or float(vec @ mean(*zip(*rest))) >= FITS

    def start_again(self):
        self.vecs, self.weights, self.odd, self.good, self.tries, self.staff, self.nearly = [], [], [], 0, 0, None, None


class Gallery:
    """All staff photos as numbers. Worked out once per photo and kept in a file."""

    def __init__(self, model, file):
        self.model, self.file, self.version, self.names = model, Path(file), 0, {}
        self._one, self._mean, self._lock = {}, {}, threading.Lock()
        self._todo = 0

    def set(self, staff, wait=False):
        """staff: [{"id", "name", "photos": [full paths]}]. Works in the background; the old list is used until it is ready."""
        self._todo += 1
        t = threading.Thread(target=self._load, args=(staff, self._todo), daemon=True, name="staff-faces")
        t.start()
        if wait:
            t.join()

    def _load(self, staff, turn):
        with self._lock:
            if turn != self._todo:                            # a newer list is waiting already
                return
            try:
                self._take(staff)
            except Exception:  # noqa: BLE001
                log.exception("staff faces not loaded")

    def _take(self, staff):
        t, new, missed, rows, keep = time.time(), 0, [], [], {}
        try:
            known = json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            known = {}
        for s in staff:
            for p in s["photos"]:
                try:
                    st = Path(p).stat()
                except OSError:
                    continue
                key, sign = Path(p).name, [st.st_mtime, st.st_size]
                if (known.get(key) or [None])[0] != sign:
                    img = cv2.imdecode(np.fromfile(p, np.uint8), cv2.IMREAD_COLOR)
                    f = self.model.in_photo(img) if img is not None else None
                    v = self.model.numbers(img, f) if f is not None else None
                    known[key], new = [sign, None if v is None else [round(float(x), 5) for x in v]], new + 1
                keep[key] = known[key]
                if known[key][1] is None:
                    missed.append(f"{s['name']} ({key})")
                else:
                    rows.append((s["id"], np.asarray(known[key][1], np.float32)))
        if new or len(keep) != len(known):
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps(keep), encoding="utf-8")
            tmp.replace(self.file)
        names, one = {s["id"]: s["name"] for s in staff}, defaultdict(list)
        for who, v in self._without_strangers(rows, names):
            one[who].append(v)
        self._one, self._mean, self.names = {k: np.stack(v) for k, v in one.items()}, {k: mean(v) for k, v in one.items()}, names
        self.version += 1
        log.info("staff faces: %d photos of %d people, %d new, %.1f s", sum(map(len, one.values())), len(one), new, time.time() - t)
        if missed:
            log.warning("staff photos without a usable face: %s", ", ".join(missed))

    @staticmethod
    def _without_strangers(rows, names):
        """A photo saved under the wrong person pulls that person's average away: one that looks more like somebody else, or
        like none of the person's own photos, is not used for naming. It stays on the Staff page."""
        ids = np.array([r[0] for r in rows])
        if len(rows) < 8 or len(set(ids.tolist())) < 2:
            return rows
        V, keep, unit = np.stack([r[1] for r in rows]), np.ones(len(rows), bool), lambda v: v / (np.linalg.norm(v) + 1e-9)
        for _ in range(3):
            cent, drop = {p: unit(V[keep & (ids == p)].mean(0)) for p in np.unique(ids[keep])}, []
            for p in cent:
                ix = np.where(keep & (ids == p))[0]
                if len(ix) < 4:                               # too few to say which one is odd
                    continue
                sim = V[ix] @ V[ix].T
                for a, i in enumerate(ix):
                    own = 0.5 * np.sort(np.delete(sim[a], a))[::-1][:3].mean() + 0.5 * float(V[i] @ unit(V[np.delete(ix, a)].mean(0)))
                    other = max(float(V[i] @ c) for q, c in cent.items() if q != p)
                    if own < NOT_OWN or (other >= 0.35 and other > own + 0.05):
                        drop.append((own - other, i, p))
            left = {p: max(1, int(0.34 * (keep & (ids == p)).sum())) for p in cent}      # never most of somebody's photos
            for _, i, p in sorted(drop, key=lambda d: d[0]):
                if left[p] > 0:
                    keep[i], left[p] = False, left[p] - 1
            if not drop:
                break
        gone = Counter(names[ids[i]] for i in np.where(~keep)[0])
        if gone:
            log.info("staff photos that look like somebody else, not used for naming: %s", ", ".join(f"{n} {c}" for n, c in gone.most_common()))
        return [r for r, k in zip(rows, keep) if k]

    def nearest(self, vec):
        """The best single photo of anybody."""
        return max((float((v @ vec).max()) for v in self._one.values()), default=-1.0)

    def rank(self, vec):
        """[(score, staff id)], best first. Half the closest photo, half the average face: one odd photo cannot win alone."""
        means = self._mean
        return sorted(((0.5 * float((v @ vec).max()) + 0.5 * float(vec @ means[k]), k) for k, v in self._one.items() if k in means), reverse=True)


class Naming:
    """others(p): everybody else in view; in_sight(q): in the very latest picture."""

    def __init__(self, gallery, others, in_sight):
        self.gallery, self.others, self.in_sight = gallery, others, in_sight

    def wanted(self, p):
        """Does this person still need a face check?"""
        f = p.face
        return not f.staff and (not f.stranger or f.version != self.gallery.version)

    def face(self, p, vec, weight, now):
        """One more face of p. Returns "other" when the faces now clearly belong to somebody else: the track jumped;
        None when this face was left out; else "kept"."""
        f = p.face
        if f.vecs and sum(f.weights) >= 1 and weight >= 0.4:
            if float(vec @ mean(f.vecs, f.weights)) < NOT_SAME:
                f.odd = [o for o in f.odd if now - o[0] < 4][-3:] + [(now, vec, weight)]
                a = f.odd
                return "other" if len(a) >= 2 and float(a[-1][1] @ a[-2][1]) >= SAME and a[-1][2] + a[-2][2] >= 1.4 else None
            f.odd = []
        f.vecs.append(vec), f.weights.append(weight)
        f.good += weight >= 1
        if len(f.vecs) > MAX_FACES:                           # the weakest, oldest one goes
            k = min(range(len(f.weights) - 1), key=lambda i: (f.weights[i], i))
            del f.vecs[k], f.weights[k]
        if f.stranger and f.version != self.gallery.version:  # staff were added since: look again
            f.stranger = False
        self.decide(p)
        if not f.staff and not f.stranger and self.gallery.names and f.good >= 3 and (f.score or 0) < STRANGER \
                and all(self.gallery.nearest(v) < STRANGER for v in f.vecs[-3:]):
            f.stranger, f.version = True, self.gallery.version
        return "kept"

    def decide(self, p, last=False):
        """last: no more faces will come, one good face alone may say it clearly."""
        f = p.face
        if not f.vecs or f.staff or f.stranger or len(f.odd) >= 2:        # the newest faces say it is somebody else
            return
        ranked = self.gallery.rank(mean(f.vecs, f.weights))
        if not ranked:
            return
        best, who = ranked[0]
        ahead, n = best - (ranked[1][0] if len(ranked) > 1 else -1.0), sum(f.weights)
        f.score = round(best, 2)
        # the average of many faces is steadier, for the right person and for a look-alike: ask more of it
        need = NAME + (0.06 if n >= 8 else 0.04 if n >= 4.5 else 0.02 if n >= 2.5 else 0.0)
        enough, sure = len(f.vecs) >= 2 and n >= 1.4, (best >= need and ahead >= AHEAD) or (best >= NAME_LOW and ahead >= LEAD)
        if last and not enough:
            enough, sure = max(f.weights) >= 1, best >= ONE and ahead >= LEAD
        if not (enough and sure):
            return
        if not last and not (best >= NAME + 0.08 and ahead >= LEAD):      # only just: the next face has to say the same
            sure, f.nearly = f.nearly == who and len(f.vecs) >= 3, who
        if sure and self._free(p, who, best):
            f.staff, f.margin = who, round(ahead, 2)
            log.info("person %d is %s (%.2f, %.2f ahead, %d faces)", p.number, self.gallery.names.get(who), best, ahead, len(f.vecs))

    def _free(self, p, who, score):
        """Nobody is in the picture twice: when somebody else in view has this name, the clearly better match gets it."""
        for q in self.others(p):
            if q.face.staff != who:
                continue
            if score < (q.face.score or 0) + 0.06:
                return False
            if self.in_sight(q):                              # just lost: most likely the same person under a new number
                q.face.start_again()
        return True
