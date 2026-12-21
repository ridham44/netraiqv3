import sqlite3, sys, json, re
from datetime import datetime

db = sys.argv[1]
con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
cam = "cam-c23afba2aa"
day = datetime.now().strftime("%Y-%m-%d")
rows = con.execute("select id, at, dir, name, pid from crossings where camera_id=? and day=? and dir='in' order by at desc limit 8",
                   (cam, day)).fetchall()
faces = con.execute("select at, photos from face_sightings where camera_id=? and at like ? and hidden=0", (cam, f"{day}%")).fetchall()
for cid, at, d, name, pid in rows:
    t = datetime.fromisoformat(at.replace(" ", "T")).timestamp()
    best = None
    for fat, photos in faces:
        ph = [x for x in json.loads(photos) if re.search(rf"-{cam}-{pid}-\d+\.jpg$", x)]
        gap = abs(datetime.fromisoformat(fat.replace(" ", "T")).timestamp() - t)
        if ph and pid is not None and gap < 600 and (best is None or gap < best[1]):
            best = (len(ph), gap)
    print(f"{at}  pid={pid}  name={name or '-'}  face_photos={best[0] if best else 0}")
