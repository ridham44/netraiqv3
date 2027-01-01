"""What is known about one person while they are in view."""
import math
from dataclasses import dataclass, field

import numpy as np

from .names import FaceNotes

NOSE, L_EYE, R_EYE, L_SHOULDER, R_SHOULDER, L_HIP, R_HIP = 0, 1, 2, 5, 6, 11, 12


@dataclass
class Walk:
    """Where a track is and what it did at the lines. When two people changed numbers they get their own one back."""
    box: np.ndarray = None
    points: np.ndarray = None
    sure: np.ndarray = None
    steps: int = 0                               # sightings
    lines: dict = field(default_factory=dict)    # line number -> lines.Plain or lines.Gate

    def without_lines(self):
        return Walk(self.box, self.points, self.sure, self.steps)


@dataclass
class Photo:
    """A picture of one moment, turned into JPEGs only when it is saved. score: below 1000 no face, 1000 + distance of the
    eyes when the body points show a face, 2000 + size when the face check found this very person's face."""
    frame: np.ndarray
    cut: tuple
    score: float
    at: float


class Person:
    def __init__(self, number, now):
        self.number, self.first, self.last, self.hits = number, now, now, 0
        self.walk, self.first_at = Walk(), None
        self.counted = set()                     # directions counted at plain lines: each only once
        self.counted_at, self.came_in, self.listed = 0.0, False, False
        self.pictures_from = None                # stepped over the line then: pictures from before are not used
        self.line_since = None
        self.photo = None
        self.look, self.look_now, self.met, self.changed = None, None, {}, 0
        self.face = FaceNotes()

    box = property(lambda s: s.walk.box)

    def see(self, box, points, sure, now):
        w = self.walk
        w.box, w.points, w.sure, w.steps = box, points, sure, w.steps + 1
        self.hits, self.last = self.hits + 1, now

    def point(self, i, sure=0.5):
        return self.walk.points[i] if self.walk.sure[i] >= sure else None

    def head(self):
        """(x, y, size) in picture pixels: from nose, eyes and ears, else from the shoulders or the body."""
        x1, y1, x2, y2 = [float(v) for v in self.walk.box]
        h = y2 - y1
        sh = [p for p in (self.point(L_SHOULDER, .4), self.point(R_SHOULDER, .4)) if p is not None]
        size = 0.13 * h
        if len(sh) == 2:
            size = max(size, 0.5 * math.hypot(float(sh[0][0] - sh[1][0]), float(sh[0][1] - sh[1][1])))
        size = min(size, 0.3 * h)
        pts = [p for p in (self.point(i, .35) for i in range(5)) if p is not None]
        if pts:
            return float(np.mean([q[0] for q in pts])), float(np.mean([q[1] for q in pts])), size
        return (float(np.mean([q[0] for q in sh])) if sh else (x1 + x2) / 2), y1 + 0.55 * size, size

    def face_points(self):
        """How well the body points show a face: 0 or 1000 + distance of the eyes."""
        nose, a, b = self.point(NOSE), self.point(L_EYE), self.point(R_EYE)
        if nose is None or (a is None and b is None):
            return 0.0
        if a is None or b is None:                            # head bent down or turned: one eye is enough
            return 1000.0 + 0.2 * self.head()[2]
        return 1000.0 + math.hypot(float(a[0] - b[0]), float(a[1] - b[1]))
