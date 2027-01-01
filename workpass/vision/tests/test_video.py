"""The real video processes against a recorder on this PC (about 45 s; cases run side by side).
Run: python tests/test_video.py"""
import sys
import threading
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_recorder import Recorder  # noqa: E402
from capture.camera import Camera, Cameras  # noqa: E402


def watch(events, seconds, sub_after=8.0, before=None):
    """Runs one camera; events: [(seconds after the first picture, action)]. Returns what was seen."""
    rec = Recorder()
    if before:
        before(rec)
    cams, cam = Cameras(), Camera("c", rec.url(), gpu=False, sub_after=sub_after)
    cams.put(cam)
    t0, last, todo = time.monotonic(), None, list(events)
    out = {"gaps": [], "streams": [], "numbers": [], "sizes": set(), "pictures": 0, "rec": rec, "cam": cam}
    while time.monotonic() - t0 < seconds:
        t = time.monotonic() - t0
        while todo and t >= todo[0][0]:
            todo.pop(0)[1](rec, cam)
        p = cam.picture()
        if p is None:
            time.sleep(0.01)
            continue
        if last is None:
            t0, t = time.monotonic(), 0.0
        if last is not None and t - last > 1.5:
            out["gaps"].append((round(last, 1), round(t - last, 1)))
        last = t
        if not out["streams"] or out["streams"][-1] != p.stream:
            out["streams"].append(p.stream)
        out["numbers"].append(p.number)
        out["sizes"].add((p.stream, p.frame.shape[1], p.frame.shape[0]))
        out["pictures"] += 1
    procs = [c.proc for c in (cam.policy.use, cam.policy.main, cam.policy.sub) if c is not None]
    cams.close()
    time.sleep(0.5)
    out["left"] = sum(p.poll() is None for p in procs)
    rec.server.close()
    return out


def cut(*kinds):
    return lambda rec, cam: rec.mode.update({k: "cut" for k in kinds})


def ok(rec, cam):
    rec.mode.update(main="ok", sub="ok")


CASES = {
    "steady": ([], 15),
    "main_cut": ([(8, cut("main")), (24, ok)], 45),
    "silent": ([(8, lambda r, c: r.mode.update(main="silent")), (26, ok)], 45),
    "off": ([(8, lambda r, c: r.off()), (20, lambda r, c: (r.on(), ok(r, c)))], 32),
    "killed": ([(8, lambda r, c: c.policy.use.proc.kill())], 20),
}


class Video(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.r, threads = {}, []
        for name, (ev, s) in CASES.items():
            t = threading.Thread(target=lambda n=name, e=ev, s=s: cls.r.__setitem__(n, watch(e, s)))
            t.start()
            threads.append(t)
        for t in threads:
            t.join()
        for n, r in cls.r.items():
            print(f"{n:9} pictures {r['pictures']:4}  gaps (from s, for s) {r['gaps']}  streams {r['streams']}  logins {r['rec'].logins}")

    def check(self, name):
        r = self.r[name]
        self.assertEqual(r["left"], 0, "a video process was left behind")
        self.assertEqual(r["numbers"], sorted(set(r["numbers"])))
        return r

    def test_steady(self):
        r = self.check("steady")
        self.assertEqual((r["gaps"], r["streams"], r["sizes"]), ([], ["main"], {("main", 320, 176)}))
        self.assertGreater(r["pictures"], 60)

    def test_main_cut(self):
        r = self.check("main_cut")
        self.assertEqual(r["streams"], ["main", "sub", "main"])
        self.assertEqual(len(r["gaps"]), 1)
        self.assertLess(r["gaps"][0][1], 12)

    def test_silent(self):
        r = self.check("silent")
        self.assertEqual(r["streams"], ["main", "sub", "main"])
        self.assertEqual(len(r["gaps"]), 1)

    def test_off(self):
        r = self.check("off")
        self.assertEqual(len(r["gaps"]), 1)
        self.assertLess(r["gaps"][0][1], 20)

    def test_killed(self):
        r = self.check("killed")
        self.assertEqual(r["streams"], ["main"])
        self.assertLess(r["gaps"][0][1], 6)


if __name__ == "__main__":
    unittest.main()
