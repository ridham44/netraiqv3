"""Hours of camera trouble in simulated time. Run: python tests/test_policy.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from capture.policy import Policy, sub_address  # noqa: E402


class Fake:
    """world(kind, t, age) -> ok | cut | deny | off | hang"""

    def __init__(self, sim, kind, gpu):
        self.sim, self.kind, self.gpu, self.on_gpu, self.born = sim, kind, gpu, False, sim.m
        self.count, self.first, self.last, self.since, self.error, self.beat, self.stopped = 0, 0.0, 0.0, 0.0, None, sim.m, False

    def run(self):
        m, age = self.sim.m, self.sim.m - self.born
        w = self.sim.world(self.kind, m - 1000, age)
        if w == "hang" or self.error:
            return
        if w != "ok" and (self.count or age >= 0.5):
            self.error = {"cut": "the stream ended", "deny": "cannot open the stream", "off": "not reachable on the network"}[w]
            if w == "deny":
                self.sim.logins.append(m - 1000)
            return
        self.beat = m
        if age >= 1.0:
            if not self.count:
                self.sim.logins.append(m - 1000)
                self.first = self.since = m
                self.on_gpu = self.gpu and self.sim.card
            elif m - self.last > 1.5:
                self.since = m
            self.count, self.last = self.count + 2, m

    def frozen(self, m, slept=0.0):
        return self.error is None and m - max(self.beat, slept) > 12

    def stop(self):
        self.stopped = True


class Sim:
    def __init__(self, world, seconds, card=True, jump=None, **kw):
        self.m, self.world, self.card = 1000.0, world, card
        self.logins, self.opened, self.told, self.spans = [], [], [], []
        p = self.p = Policy(self.open, lambda what, **f: self.told.append((round(self.m - 1000), what, f)), self.m, **kw)
        while self.m < 1000 + seconds:
            self.m = round(self.m + 0.1, 1)
            if jump and self.m - 1000 >= jump[0]:
                self.m, jump = self.m + jump[1], None
            for c in self.opened:
                if not c.stopped:
                    c.run()
            p.step(self.m)
            assert sum(not c.stopped for c in self.opened) <= 2, "more than two connections at once"
            u, t = p.use, self.m - 1000
            kind = u.kind if u is not None and self.m - u.last < 1 else None
            if not self.spans or self.spans[-1][0] != kind:
                self.spans.append([kind, t, t])
            self.spans[-1][2] = t

    def open(self, kind, gpu):
        self.opened.append(Fake(self, kind, gpu))
        return self.opened[-1]

    def dark(self, after=5.0):
        return [(round(a), round(b - a)) for k, a, b in self.spans if k is None and a > after]

    def kinds(self):
        return [k for k, a, b in self.spans if k]


class Rules(unittest.TestCase):
    def test_short_cut_stays_on_main(self):
        s = Sim(lambda k, t, age: "cut" if 60 <= t < 62 else "ok", 200)
        self.assertEqual(set(s.kinds()), {"main"})
        self.assertLess(s.dark()[0][1], 8)

    def test_sub_after_40_s_and_back_without_a_gap(self):
        s = Sim(lambda k, t, age: "cut" if k == "main" and 60 <= t < 300 else "ok", 600)
        self.assertEqual(s.kinds(), ["main", "sub", "main"])
        self.assertEqual(len(s.dark()), 1)
        self.assertTrue(36 <= s.dark()[0][1] <= 42, s.dark())
        self.assertLess(s.spans[-1][1], 300 + 130)

    def test_main_that_breaks_every_2_s_leads_to_sub(self):
        s = Sim(lambda k, t, age: "cut" if k == "main" and t > 30 and age > 3 else "ok", 1200)
        self.assertIn("sub", s.kinds())
        self.assertGreater(sum(b - a for k, a, b in s.spans if k == "sub"), 1000)

    def test_sub_breaks_while_main_is_fine_again(self):
        for cut in range(1005, 1130, 20):
            s = Sim(lambda k, t, age: "cut" if (k == "main" and 100 <= t < cut) or (k == "sub" and t >= cut) else "ok", 1400)
            self.assertLessEqual(max([b for a, b in s.dark() if a >= cut - 2] or [0]), 4, cut)

    def test_recorder_off_comes_back_fast_without_logins(self):
        s = Sim(lambda k, t, age: "off" if 60 <= t < 660 else "ok", 800)
        self.assertEqual(sum(60 < t < 660 for t in s.logins), 0)
        self.assertLess(s.dark()[0][1], 606)

    def test_wrong_password_is_tried_slowly(self):
        s = Sim(lambda k, t, age: "deny", 600)
        self.assertLessEqual(len(s.logins), 23)          # as many as the old app

    def test_password_changed_while_running(self):
        s = Sim(lambda k, t, age: "ok" if t < 100 else "deny", 700)
        self.assertLessEqual(sum(100 <= t < 130 for t in s.logins), 4)
        self.assertLessEqual(sum(100 <= t < 700 for t in s.logins), 23)

    def test_frozen_connection_is_replaced(self):
        s = Sim(lambda k, t, age: "hang" if t >= 60 and age > t - 60 else "ok", 200)
        self.assertTrue(12 <= s.dark()[0][1] <= 17, s.dark())
        self.assertEqual(set(s.kinds()), {"main"})

    def test_graphics_card_off_after_two_freezes(self):
        s = Sim(lambda k, t, age: "hang" if age > 50 and t < 200 else "ok", 400)
        self.assertFalse(s.p.gpu_ok)
        self.assertFalse(s.opened[-1].gpu)

    def test_sleep(self):
        s = Sim(lambda k, t, age: "cut" if t > 3600 and age > 1000 else "ok", 3900, jump=(60, 3600))
        self.assertEqual(set(s.kinds()), {"main"})
        self.assertNotIn("sub", [c.kind for c in s.opened])

    def test_back_to_the_graphics_card_only_when_it_helps(self):
        s = Sim(lambda k, t, age: "cut" if 60 <= t < 64 else "ok", 2000, card=False)
        self.assertLessEqual(len(s.opened), 6)

    def test_camera_without_sub_stream(self):
        s = Sim(lambda k, t, age: "cut" if 60 <= t < 200 else "ok", 300, has_sub=False)
        self.assertEqual(set(s.kinds()), {"main"})

    def test_unstable_main_uses_sub_sooner(self):
        s = Sim(lambda k, t, age: "cut" if k == "main" and (60 <= t < 120 or 160 <= t < 260) else "ok", 700)
        self.assertEqual(s.kinds()[-1], "main")
        self.assertLess(s.dark()[1][1], 15, s.dark())

    def test_addresses(self):
        self.assertEqual(sub_address("rtsp://h/cam/realmonitor?channel=1&subtype=0"), "rtsp://h/cam/realmonitor?channel=1&subtype=1")
        self.assertEqual(sub_address("rtsp://h/Streaming/Channels/301"), "rtsp://h/Streaming/Channels/302")
        self.assertIsNone(sub_address("rtsp://h/live"))


if __name__ == "__main__":
    unittest.main()
