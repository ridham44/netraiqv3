"""Add (or remove) made-up crossings for 'ZZ Test Person' to test the department visit logic."""
import sqlite3, sys
from datetime import date

db, mode = sys.argv[1], sys.argv[2]
c = sqlite3.connect(db)
day = date.today().isoformat()
if mode == "add":
    dep_a, dep_b = sys.argv[3], sys.argv[4]
    rows = [("10:00:00", "in", dep_a), ("10:30:00", "out", dep_a), ("11:00:00", "in", dep_a),
            ("11:00:40", "in", dep_a),                      # same entry seen twice (< 2 min): ignored
            ("11:20:00", "in", dep_b),                      # seen entering B: auto-exit from A
            ("12:00:00", "out", dep_b), ("12:10:00", "out", dep_a)]   # leaving A without an entry
    for k, (t, d, dep) in enumerate(rows):
        c.execute("insert into crossings (id, camera_id, at, day, hour, dir, line, line_name, pid, name, dept_id) "
                  "values (?, 'zz-test', ?, ?, ?, ?, 'l1', 'Test', ?, 'ZZ Test Person', ?)",
                  (f"zz-test:{k}", f"{day} {t}", day, int(t[:2]), d, 900 + k, dep))
    print(f"added {len(rows)} test crossings")
else:
    n = c.execute("delete from crossings where camera_id = 'zz-test'").rowcount
    print(f"removed {n} test crossings")
c.commit()
