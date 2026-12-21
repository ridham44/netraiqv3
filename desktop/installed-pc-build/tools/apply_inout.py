"""Apply the IN / OUT camera rules to the database now (app must be closed)."""
import json, sqlite3, sys

db = sqlite3.connect(sys.argv[1])
row = db.execute("select value from settings where key = 'inout'").fetchone()
io = json.loads(row[0]) if row else {}
in_id, out_id = io.get("in"), io.get("out")
for cid, settings, name in db.execute("select id, settings, name from cameras").fetchall():
    s = json.loads(settings or "{}")
    ai = s.get("ai") or {}
    for k in ("count_out", "count_in", "seen"):
        ai.pop(k, None)
    if cid == out_id:
        ai.update(count_out=True, count_in=False, seen=False)
    if cid == in_id:
        ai.update(count_out=False, count_in=True, seen=False)
    if ai:
        s["ai"] = ai
    else:
        s.pop("ai", None)
    db.execute("update cameras set settings = ? where id = ?", (json.dumps(s), cid))
    if cid in (in_id, out_id):
        print(f"{name}: {'IN' if cid == in_id else 'OUT'} -> " + ", ".join(f"{k}={ai[k]}" for k in ("count_in", "count_out", "seen")))
db.commit()
