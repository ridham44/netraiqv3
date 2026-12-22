"""Read-only scan: password-like columns, absolute user paths in the DB and slot files (prints counts only, never values)."""
import os, sqlite3, sys
d = sys.argv[1]
con = sqlite3.connect(f"file:{os.path.join(d, 'netraiq.db')}?mode=ro", uri=True)
for (t,) in con.execute("select name from sqlite_master where type='table'"):
    cols = [r[1] for r in con.execute(f'pragma table_info("{t}")')]
    n = con.execute(f'select count(*) from "{t}"').fetchone()[0]
    pw = [c for c in cols if "pass" in c.lower() or "secret" in c.lower() or "token" in c.lower()]
    hits = 0
    for c in cols:
        try:
            hits += con.execute(f'select count(*) from "{t}" where cast("{c}" as text) like ?', ("%Omfinitive%",)).fetchone()[0]
        except Exception:
            pass
    pwset = {c: con.execute(f'select count(*) from "{t}" where "{c}" is not null and "{c}" != \'\'').fetchone()[0] for c in pw}
    print(f"{t}: rows={n} pw_cols={pwset} user_path_hits={hits}")
# settings JSON with password keys?
for (k, v) in con.execute("select key, value from settings"):
    if "pass" in (v or "").lower() or "pass" in k.lower():
        print("settings key mentions password:", k)
for (cid, s) in con.execute("select id, settings from cameras"):
    if "pass" in (s or "").lower():
        print("camera settings mentions password:", cid)
n = 0
for root, _, files in os.walk(os.path.join(d, "slots")):
    for f in files:
        if f.endswith((".json", ".yaml", ".csv", ".log", ".html")):
            try:
                if "Omfinitive" in open(os.path.join(root, f), encoding="utf-8", errors="ignore").read():
                    n += 1
                    if n <= 8:
                        print("slot file with user path:", os.path.relpath(os.path.join(root, f), d))
            except Exception:
                pass
print("slot files with user path:", n)
