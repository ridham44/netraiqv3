"""Checks for camera_plan.py (the camera plan made from the camera's description). Run: python tests/test_camera_plan.py"""
import sys
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import camera_plan as CP  # noqa: E402

fails = 0


def check(name, got, want):
    global fails
    ok = got == want
    fails += not ok
    print(("PASS" if ok else "FAIL"), name, "->", got, "" if ok else f"(wanted {want})")


def at(y, mo, d, h, mi):                  # office-local time, as the camera AI sees it
    return time.mktime(datetime(y, mo, d, h, mi).timetuple())


TUE_1330, TUE_1200, TUE_1400 = at(2026, 12, 15, 13, 30), at(2026, 12, 15, 12, 0), at(2026, 12, 15, 14, 0)
SUN_1330 = at(2026, 12, 20, 13, 30)
LUNCH = {"name": "lunch", "from": "13:00", "to": "14:00"}

desk = CP.Plan({"windows": [LUNCH], "eating": "windows", "drinking": "auto"})
check("desk: eating counts at 13:30", desk.eating_ok(TUE_1330), True)
check("desk: eating does not count at 12:00", desk.eating_ok(TUE_1200), False)
check("desk: the window ends at 14:00 (14:00 itself is outside)", desk.eating_ok(TUE_1400), False)
check("desk: no lunch window on Sunday by default (Mon-Sat)", desk.eating_ok(SUN_1330), False)
check("desk: drinking auto -> the old rules decide", desk.drinking_ok(TUE_1200), None)
check("desk: the open window is named", desk.open_window(TUE_1330), "lunch")

sun = CP.Plan({"windows": [{**LUNCH, "days": ["sun"]}], "eating": "windows"})
check("days are followed: Sunday only", (sun.eating_ok(SUN_1330), sun.eating_ok(TUE_1330)), (True, False))

check("no plan: everything as before", (CP.Plan(None).eating_ok(), CP.Plan(None).drinking_ok()), (None, None))
check("canteen: always", CP.Plan({"eating": "always"}).eating_ok(TUE_1200), True)
check("server room: never", CP.Plan({"eating": "never", "drinking": "never"}).drinking_ok(TUE_1330), False)
check("unknown mode -> auto", CP.Plan({"eating": "sometimes"}).eating_ok(TUE_1330), None)

two = CP.Plan({"windows": [LUNCH, {"name": "tea", "from": "16:30", "to": "16:45"}], "eating": "windows", "drinking": "windows"})
check("tea window counts too", (two.drinking_ok(at(2026, 12, 15, 16, 40)), two.open_window(at(2026, 12, 15, 16, 40))), (True, "tea"))
check("between lunch and tea: no", two.drinking_ok(at(2026, 12, 15, 15, 0)), False)

broken = CP.Plan({"windows": [{"from": "14:00", "to": "13:00"}, {"from": "1 pm", "to": "2 pm"}, "x"], "eating": "windows"})
check("broken windows are dropped, never guessed", len(broken.windows), 0)
check("'windows' with no valid window -> nothing allowed", broken.eating_ok(TUE_1330), False)
check("bad days are dropped", CP.Plan({"windows": [{**LUNCH, "days": ["funday"]}]}).windows, [])

print("\nall passed" if not fails else f"\n{fails} FAILED")
sys.exit(1 if fails else 0)
