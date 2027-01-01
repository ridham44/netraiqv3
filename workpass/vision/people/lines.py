"""Counting lines: who walked from one side to the other, and which way. Only geometry, no pictures.

A line may have check lines: then only somebody who went over all of them, one way, is counted."""
import math
from collections import deque
from dataclasses import dataclass, field

MARGIN = 0.03                                    # dead band around a line (share of the picture), against swaying
ENDS = 0.2                                       # a little beside the ends still counts (share of the line)
DEPTH = 0.03                                     # somebody must have been this far on the old side
GATE_MARGIN, GATE_ENDS = 0.012, 0.3              # the same for lines with check lines
GATE_JUMP = 0.2                                  # feet that move further within half a second did not walk
NEAR_DOOR = 0.15


def side_of(line, x, y):
    """Distance of (x, y) from the line, + on one side and - on the other, and the place along it (0 at a, 1 at b)."""
    (ax, ay), (bx, by) = line["a"], line["b"]
    dx, dy = bx - ax, by - ay
    n = math.hypot(dx, dy) or 1e-9
    return (dx * (y - ay) - dy * (x - ax)) / n, ((x - ax) * dx + (y - ay) * dy) / (n * n)


def with_checks(line):
    """The line and its check lines as (line, sign): sign x distance is + inside, whichever way round each was drawn."""
    (ax, ay), (bx, by), s = line["a"], line["b"], int(line.get("in", 1))
    out = [(line, s)]
    for c in line.get("checks") or []:
        (cx, cy), (dx, dy) = c["a"], c["b"]
        if math.hypot(dx - cx, dy - cy) >= 0.02:              # both ends on one point: not a line
            out.append((c, s if (bx - ax) * (dx - cx) + (by - ay) * (dy - cy) >= 0 else -s))
    return out


@dataclass
class Plain:
    """One person at one line without check lines."""
    side: int = 0
    far: float = 0.0                             # furthest point reached on the present side
    over: float = 0.0                            # since when on the other side of the line itself


@dataclass
class Gate:
    """One person at a line with check lines."""
    sides: dict = field(default_factory=dict)    # check line -> side
    zone: int = 0                                # 1 inside all, -1 outside all, 0 not known yet
    was: int = 0                                 # the zone before, and when it changed
    turned: float = 0.0
    beside: bool = False                         # walked around the end of a line
    since: float = 0.0                           # over the first line since
    passed: set = field(default_factory=set)
    start: tuple = None                          # feet, head and time at the first sighting
    at: tuple = None
    feet: deque = field(default_factory=lambda: deque(maxlen=3))

    def again(self):
        self.sides, self.zone, self.beside, self.passed, self.since, self.start = {}, 0, False, set(), 0.0, None


@dataclass
class Move:
    """What one sighting means. way: "in" / "out" when the line was crossed now."""
    way: str = None
    stepped: bool = False                        # over the (first) line right now: pictures count from here on
    back: bool = False                           # turned around: nobody crossed
    weak: bool = False                           # seen only once or twice before the line
    since: float = 0.0                           # when they stepped over the first line
    came: float = 0.0                            # how far they had been on the old side
    turned_to: str = None                        # now on the other side, also when that is too little to count


def pass_line(s: Plain, line, x, y, now, sightings):
    """Plain line: a crossing needs a clear step from one side to the other."""
    d, t = side_of(line, x, y)
    if t < -ENDS or t > 1 + ENDS:
        return Move()
    side, m = 1 if d > 0 else -1, Move()
    if s.side and abs(d) >= 0.003:
        if side == s.side:
            s.over = 0.0
        elif not s.over:
            s.over, m.stepped = now, True
    if not s.side:                                            # at a door people appear right at the line
        if abs(d) >= 0.003:
            s.side, s.far = side, abs(d)
        return m
    if side == s.side:
        s.far = max(s.far, abs(d))
        return m
    if abs(d) < MARGIN:
        return m
    deep = s.far >= DEPTH
    m.turned_to = "in" if side == int(line.get("in", 1)) else "out"
    if deep or sightings <= 2:
        m.way, m.weak = m.turned_to, not deep
    m.came, m.since = s.far, s.over
    s.side, s.far, s.over = side, abs(d), 0.0
    return m


def pass_gate(g: Gate, lines, x, y, head, now):
    """Line with check lines: from beyond all of them on one side to beyond all on the other, between their ends. Turning
    back half way, swaying, or feet that jump (body partly hidden, two people swapping numbers) count nothing."""
    m = Move()
    if g.at is None and g.start is None:
        g.start = (x, y, *head, now)
    g.feet.append((x, y))
    if len(g.feet) < 3:
        return m
    x, y = sorted(q[0] for q in g.feet)[1], sorted(q[1] for q in g.feet)[1]      # the middle of 3: one odd sighting is ignored
    last, g.at = g.at, (x, y, now)
    if last and now - last[2] < 0.5 and math.hypot(x - last[0], y - last[1]) > GATE_JUMP:
        g.again()
    for k, (line, sign) in enumerate(lines):
        d, t = side_of(line, x, y)
        side, old = (1 if d * sign > 0 else -1), g.sides.get(k)
        if side == old or abs(d) < GATE_MARGIN:
            continue
        g.sides[k] = side
        if old is not None:
            g.passed.add((k, side))
            if not g.since:
                g.since, m.stepped = now, True
            if not -GATE_ENDS <= t <= 1 + GATE_ENDS:
                g.beside = True
    zones = set(g.sides.values())
    if len(g.sides) < len(lines) or len(zones) != 1:
        return m                                              # between the lines
    zone, before, beside, passed = zones.pop(), g.zone, g.beside, g.passed
    m.since = g.since
    if zone != before:
        g.was, g.turned = before, now
    g.zone, g.beside, g.passed, g.since = zone, False, set(), 0.0
    crossed = bool(before) and zone != before and not beside
    if not before and g.start and now - g.start[4] >= 0.6 and not beside and len(lines) > 1 \
            and len({k for k, s in passed if s == zone}) >= max(1, len(lines) - 1):
        # first seen between the lines, behind somebody in a group, and then over all the others. The head has to move
        # along: feet alone also move when a hidden body comes into view
        feet, top = math.hypot(x - g.start[0], y - g.start[1]), math.hypot(head[0] - g.start[2], head[1] - g.start[3])
        crossed = feet >= 0.08 and top >= 0.45 * feet
    if crossed:
        m.way = "in" if zone == 1 else "out"
    else:
        m.back = zone == before and bool(m.since)
    return m


def inside(lines, x, y):
    """Is the point on the inside of every line, and clearly so?"""
    return all(abs(d) >= MARGIN and (1 if d > 0 else -1) == int(l.get("in", 1)) for l in lines for d, _ in [side_of(l, x, y)])


def near(lines, x, y):
    return any(abs(d) <= NEAR_DOOR and -ENDS <= t <= 1 + ENDS for d, t in (side_of(l, x, y) for l in lines))
