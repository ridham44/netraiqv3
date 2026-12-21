"""The camera plan: how this camera should behave, made from its description on the website (AI & reports page).

The website turns the description ("office desks; people eat lunch at their desks 1-2 pm") into a fixed form, the
person confirms it, and the edge app writes it into cabin.yaml as `plan:`. This module answers the questions the
camera AI asks of it. Without a plan (or with "auto") everything works as before.

    plan:
      windows:                          # meal / tea times, office-local time
        - {name: lunch, from: "13:00", to: "14:00", days: [mon, tue, wed, thu, fri, sat]}
      eating: windows                   # auto | windows | always | never
      drinking: auto                    # auto | windows | always | never

  eating / drinking
    auto     the area type decides, as before (a lunch area counts eating; desks need food to be seen)
    windows  counted only inside one of the windows (people eat at their desks at lunch, but not otherwise)
    always   counted at any time (a canteen)
    never    never counted (e.g. a server room where nobody eats)
"""
import re
import time

DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
MODES = ("auto", "windows", "always", "never")
_HHMM = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


def _minutes(hhmm):
    m = _HHMM.match(str(hhmm or ""))
    return int(m.group(1)) * 60 + int(m.group(2)) if m else None


class Plan:
    def __init__(self, cfg=None):
        cfg = cfg if isinstance(cfg, dict) else {}
        self.windows = []                                  # (name, from_min, to_min, days)
        for w in cfg.get("windows") or []:
            if not isinstance(w, dict):
                continue
            a, b = _minutes(w.get("from")), _minutes(w.get("to"))
            days = tuple(d for d in (w.get("days") or DAYS[:6]) if d in DAYS)
            if a is None or b is None or a >= b or not days:
                continue                                   # a broken window is ignored, never guessed
            self.windows.append((str(w.get("name") or "lunch"), a, b, days))
        self.eating = cfg.get("eating") if cfg.get("eating") in MODES else "auto"
        self.drinking = cfg.get("drinking") if cfg.get("drinking") in MODES else "auto"
        if not self.windows:                               # "windows" without any window = nothing allowed
            self.eating = "never" if self.eating == "windows" else self.eating
            self.drinking = "never" if self.drinking == "windows" else self.drinking

    def open_window(self, now=None):
        """The name of the window open now (office-local time), or None."""
        t = time.localtime(time.time() if now is None else now)
        day, m = DAYS[t.tm_wday], t.tm_hour * 60 + t.tm_min
        for name, a, b, days in self.windows:
            if day in days and a <= m < b:
                return name
        return None

    def _ok(self, mode, now):
        if mode == "auto":
            return None
        if mode == "windows":
            return self.open_window(now) is not None
        return mode == "always"

    def eating_ok(self, now=None):
        """True / False when the plan decides whether eating counts now; None = the old rules decide."""
        return self._ok(self.eating, now)

    def drinking_ok(self, now=None):
        return self._ok(self.drinking, now)
