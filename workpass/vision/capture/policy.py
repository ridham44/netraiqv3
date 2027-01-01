"""Which stream to show, and when to try again. Rules only: no camera, no threads, no clock of its own, so every case can be
tested in a moment. Times are seconds on a clock that never jumps back.

Main stream gone for `sub_after` seconds -> sub-stream, while main is tried in the background -> back to main after 5 s of
steady video, without a gap. A recorder that may have refused the login is asked slowly, so it does not lock this PC out."""
import re

STEADY = 5.0                                     # seconds of unbroken video before a change back to main
SOON = 300.0                                     # main breaking off again within this time counts as unstable


def sub_address(url):
    """The small stream of the same camera (Dahua, Hikvision and alike), None when the address does not tell."""
    for find, put in ((r"(?i)([?&]subtype=)0\b", r"\g<1>1"), (r"(?i)(/Streaming/Channels/\d+)01\b", r"\g<1>02")):
        s = re.sub(find, put, url)
        if s != url:
            return s
    return None


class Policy:
    """open(kind, gpu) -> connection with: kind, gpu, on_gpu, count, first, last, since, error, frozen(m, slept), stop().
    tell(what, **facts) hears every change, for the log and the health page."""

    def __init__(self, open, tell, m, has_sub=True, gpu=True, sub_after=40.0):  # noqa: A002
        self.open, self.tell = open, tell
        self.has_sub, self.gpu_ok, self.sub_after = has_sub, gpu, sub_after
        self.use = self.main = self.sub = None   # shown now; being tried
        self.error = None
        self.seen = self.main_seen = self.tick = self.next_main = m
        self.next_sub, self.slept = 0.0, 0.0
        self.fails = self.sub_fails = self.freezes = 0
        self.proven = self.unstable = self.gpu_worked = self.card_trial = False
        self.returned, self.back = None, 10.0

    # ---- helpers
    @staticmethod
    def _login_maybe_refused(error):
        return "cannot open" in (error or "")

    def _main_wait(self, error):
        if "not reachable" in error:             # that check is no login
            return 3.0
        quick = self.proven and not self._login_maybe_refused(error)
        steps = (1, 2, 3, 5, 8, 10, 10, 15, 15, 20, 30) if quick else (3, 6, 12, 24, 30)
        return float(steps[min(max(self.fails, 1), len(steps)) - 1])

    def _show(self, c):
        self.use, self.error = c, None

    # ---- one look at everything, about ten times a second
    def step(self, m):
        if m - self.tick > 10:                   # the PC slept: nobody is late
            self.slept = self.seen = self.main_seen = m
            self.next_main = min(self.next_main, m + 1)
            self.tell("slept", seconds=m - self.tick)
        self.tick = m
        for c in {id(c): c for c in (self.use, self.main, self.sub) if c is not None}.values():
            if c.error is not None or c.frozen(m, self.slept):
                self._ended(c, m)
        self._choose(m)
        self._note(m)
        self._start(m)

    def _note(self, m):
        u = self.use
        if u is None or not u.count:
            return
        if u.last - self.seen > 5:
            self.tell("back", seconds=u.last - self.seen, stream=u.kind)
        self.seen, self.proven = max(self.seen, u.last), True
        if u.kind == "main":
            if u.last - u.first >= STEADY:       # breaking every few seconds is as good as gone
                self.main_seen = max(self.main_seen, u.last)
            if u.last - u.first >= SOON:
                self.unstable = False
            self.gpu_worked |= u.on_gpu

    def _ended(self, c, m):
        frozen = c.error is None
        error = f"frozen while {'reading' if c.count else 'connecting'}" if frozen else c.error
        if frozen and c.gpu:
            self.freezes += 1
            self.gpu_ok = self.gpu_ok and self.freezes < 2
        c.stop()
        lost = c is self.use
        if lost:
            self.use = None
        if c is self.main:
            self.main = None
        if c is self.sub:
            self.sub = None
        if c.kind == "main":
            if lost:
                self.unstable = self.returned is not None and m - self.returned < SOON
                self.back = min(120.0, self.back * 2) if self.unstable else 10.0
                self.card_trial = False
            elif self.card_trial:
                self.gpu_worked = self.card_trial = False
            self.fails = 1 if lost and c.last - c.first >= 10 else self.fails + 1
            wait = self._main_wait(error)
            if self.use is not None:             # there is a picture: no hurry
                wait, self.back = self.back, min(120.0, self.back * 2)
            self.next_main = m + wait
        else:
            self.sub_fails += 1
            slow = self._login_maybe_refused(error) or not self.proven
            self.next_sub = m + (1.0 if lost else 60.0 if slow else min(30.0, 5.0 * self.sub_fails))
            if lost:
                self.next_main = min(self.next_main, m + 1)
        if self.use is None:
            self.error = error
        self.tell("lost" if lost else "failed", stream=c.kind, reason=error)

    def _choose(self, m):
        u, main = self.use, self.main
        if main is not None and main.count:
            steady = main.count >= 20 and main.last - main.since >= STEADY and m - main.last < 1
            if u is None or steady:
                self._show(main)
                if u is not None:
                    u.stop()
                if u is None or u.kind == "sub":
                    if self.was_sub:
                        self.returned = m
                        self.tell("main", seconds=0.0)
                    self.was_sub = False
                self.main, self.card_trial = None, False
                if steady:
                    self.fails = 0
        if self.use is not None and self.use.kind == "main" and self.sub is not None:
            self.sub.stop()                      # main was faster after all
            self.sub = None
        if self.use is None and self.sub is not None and self.sub.count:
            self._show(self.sub)
            self.sub, self.sub_fails, self.was_sub = None, 0, True
            self.next_main = max(self.next_main, m + 5)
            self.tell("sub", seconds=m - self.main_seen)

    was_sub = False                              # the sub-stream was the last one shown

    def _start(self, m):
        u, gone = self.use, m - self.main_seen
        after = min(10.0, self.sub_after) if self.unstable else self.sub_after
        if (u is None and self.has_sub and self.sub is None and gone >= after - 2 and m >= self.next_sub
                and "not reachable" not in (self.error or "")):
            self.sub = self.open("sub", False)
            if not self.proven or self._login_maybe_refused(self.error):
                self.next_main = max(self.next_main, m + 30)      # this login instead of one for main
        if self.main is not None or m < self.next_main:
            return
        if u is None or u.kind == "sub":
            k = 3 if self.gpu_worked else 2      # now and then without the graphics card, in case the card is the trouble
            self.main = self.open("main", self.gpu_ok and self.fails % k != k - 1)
        elif self.gpu_ok and self.gpu_worked and not u.gpu and u.last - u.first > SOON:
            self.card_trial = True               # back to the graphics card beside the running picture
            self.main = self.open("main", True)
