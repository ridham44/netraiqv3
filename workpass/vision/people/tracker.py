"""Gives everybody in the picture a number that stays the same while they walk (ByteTrack: compares places, not looks).

A Kalman filter guesses where each person will be in the next picture; the found boxes are then given to the nearest guess,
all together, so that the sum of the differences is smallest."""
import lap
import numpy as np

from .finder import overlap

MOVE = np.eye(8) + np.eye(8, k=4)                # place + speed: centre x, y, width / height, height
LOST_DUP = 0.15


class Track:
    def __init__(self, number, z, frame):
        h = z[3]
        self.number, self.first, self.last, self.lost, self.sure = number, frame, frame, False, frame == 1
        self.mean = np.r_[z, np.zeros(4)]
        self.cov = np.diag(np.square([h / 10, h / 10, 1e-2, h / 10, h / 16, h / 16, 1e-5, h / 16]))

    def guess(self):
        if self.lost:
            self.mean[7] = 0
        h = self.mean[3]
        noise = np.square([h / 20, h / 20, 1e-2, h / 20, h / 160, h / 160, 1e-5, h / 160])
        self.mean, self.cov = MOVE @ self.mean, MOVE @ self.cov @ MOVE.T + np.diag(noise)

    def seen(self, z, frame):
        h = self.mean[3]
        s = self.cov[:4, :4] + np.diag(np.square([h / 20, h / 20, 1e-1, h / 20]))
        gain = np.linalg.solve(s, self.cov[:4]).T
        self.mean, self.cov = self.mean + gain @ (z - self.mean[:4]), self.cov - gain @ s @ gain.T
        self.last, self.lost, self.sure = frame, False, True

    @property
    def box(self):
        x, y, a, h = self.mean[:4]
        return np.array([x - a * h / 2, y - h / 2, x + a * h / 2, y + h / 2], np.float32)


def pair(cost, limit):
    """Best pairs as (row, column), then the rows and the columns left over."""
    if not cost.size:
        return [], list(range(cost.shape[0])), list(range(cost.shape[1]))
    rows, cols = lap.lapjv(cost, extend_cost=True, cost_limit=limit, return_cost=False)
    return [(i, int(j)) for i, j in enumerate(rows) if j >= 0], np.where(rows < 0)[0].tolist(), np.where(cols < 0)[0].tolist()


class Tracker:
    """new_from: a box this sure may start a new person; remember: pictures until a lost person is forgotten."""

    def __init__(self, new_from=0.3, remember=12, loose=0.9):
        self.new_from, self.remember, self.loose = new_from, remember, loose
        self.tracks, self.frame, self.next = [], 0, 1

    def step(self, boxes, scores):
        """[(number, box, row of the found box)] of everybody in this picture."""
        self.frame += 1
        b = np.asarray(boxes, np.float64).reshape(-1, 4)
        size = b[:, 2:] - b[:, :2]
        rows = np.where((size > 0).all(1))[0]
        b, size, scores = b[rows], size[rows], np.asarray(scores, np.float64)[rows]
        z = np.c_[(b[:, :2] + b[:, 2:]) / 2, size[:, 0] / np.maximum(size[:, 1], 1e-9), size[:, 1]]
        sure, fresh = [t for t in self.tracks if t.sure and not t.lost], [t for t in self.tracks if not t.sure]
        pool, out = sure + [t for t in self.tracks if t.lost], {}
        for t in pool:
            t.guess()

        def give(tracks, free, limit):
            """Gives the free boxes to the tracks; returns the tracks that got none and the boxes still free."""
            cost = 1 - overlap([t.box for t in tracks], b[free]) * scores[free]
            pairs, left, free_left = pair(cost, limit)
            for i, j in pairs:
                tracks[i].seen(z[free[j]], self.frame)
                out[tracks[i].number] = free[j]
            return [tracks[i] for i in left], [free[j] for j in free_left]

        left, free = give(pool, list(range(len(b))), self.loose)
        for t in left:
            t.lost = True
        gone, free = give(fresh, free, 0.7)                   # somebody seen only once so far
        gone = set(map(id, gone))
        for j in free:
            if scores[j] >= self.new_from:
                self.tracks.append(Track(self.next, z[j], self.frame))
                out[self.next] = j
                self.next += 1
        self.tracks = [t for t in self.tracks if id(t) not in gone and not (t.lost and self.frame - t.last > self.remember)]
        self._one_each()
        return [(t.number, t.box, int(rows[out[t.number]])) for t in self.tracks if t.sure and not t.lost and t.number in out]

    def _one_each(self):
        """A lost track on the very place of a present one is the same person: the one known longer stays."""
        here, lost = [t for t in self.tracks if not t.lost], [t for t in self.tracks if t.lost]
        drop = set()
        for i, j in zip(*np.where(1 - overlap([t.box for t in here], [t.box for t in lost]) < LOST_DUP)):
            a, c = here[i], lost[j]
            drop.add(id(c if a.last - a.first > c.last - c.first else a))
        self.tracks = [t for t in self.tracks if id(t) not in drop]
