import sqlite3, sys, json
c = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
q = lambda s: c.execute(s).fetchone()[0]
print(json.dumps({
    "staff": q("select count(*) from staff"),
    "staff_photos": q("select count(*) from staff_photos"),
    "crossings": q("select count(*) from crossings"),
    "face_sightings": q("select count(*) from face_sightings"),
    "cameras_ai_on": q("select count(*) from cameras where ai_on = 1"),
    "inout": (c.execute("select value from settings where key='inout'").fetchone() or [None])[0],
}))
