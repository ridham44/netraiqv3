import sqlite3, sys

con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
for (name,) in con.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name"):
    n = con.execute(f"select count(*) from [{name}]").fetchone()[0]
    cols = [r[1] for r in con.execute(f"pragma table_info([{name}])")]
    print(f"{name:24s} {n:>7}  {', '.join(cols)[:110]}")
