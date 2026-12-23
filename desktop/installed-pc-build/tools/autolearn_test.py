"""Live test of self-learning, then full clean-up. usage: autolearn_test.py run|clean"""
import json, shutil, sqlite3, sys, time
from pathlib import Path

D = Path(r"C:\Users\Omfinitive\AppData\Roaming\NetraIQ Offline")
SLOT = D / "slots" / "cam-c23afba2aa" / "faces"
NAME = "Jitendra Dadhaniya"
DAY = time.strftime("%Y%m%d")
IDS = {"good": f"{DAY}-cam-c23afba2aa-altest1", "weak": f"{DAY}-cam-c23afba2aa-altest2"}
db = sqlite3.connect(D / "netraiq.db", timeout=30)
sid = db.execute("select id from staff where name = ?", (NAME,)).fetchone()[0]


def clean():
    out = {}
    for fid in IDS.values():
        for p in SLOT.glob(fid + "*"):
            p.unlink()
        for p in (D / "photos" / "faces" / DAY).glob(fid + "*"):
            p.unlink()
        rows = db.execute("select file from staff_photos where camera_face like ?", (f"{DAY}/{fid}%",)).fetchall()
        for (f,) in rows:
            (D / "photos" / "staff" / f).unlink(missing_ok=True)
        out[fid] = len(rows)
        db.execute("delete from staff_photos where camera_face like ?", (f"{DAY}/{fid}%",))
        db.execute("delete from face_sightings where id = ?", (fid,))
        try:
            db.execute("delete from staff_autolearn where face_id = ?", (fid,))
        except sqlite3.OperationalError:
            pass
    db.commit()
    idx_p = D / "photos" / "staff" / "index.json"
    files = {r[0] for r in db.execute("select file from staff_photos")}
    idx = json.loads(idx_p.read_text(encoding="utf-8"))
    for s in idx:
        s["photos"] = [p for p in s["photos"] if p in files]
    idx_p.write_text(json.dumps(idx), encoding="utf-8")
    left = sum(1 for _ in SLOT.glob("*altest*"))
    print("cleaned: staff photos removed", out, "| test files left:", left,
          "| staff_photos now:", db.execute("select count(*) from staff_photos").fetchone()[0],
          "| Jitendra photos:", db.execute("select count(*) from staff_photos where staff_id = ?", (sid,)).fetchone()[0])


if sys.argv[1] == "clean":
    clean()
    sys.exit()

before = db.execute("select count(*) from staff_photos where staff_id = ?", (sid,)).fetchone()[0]
src = D / "photos" / "staff" / db.execute("select file from staff_photos where staff_id = ? order by id limit 1", (sid,)).fetchone()[0]
for kind, fid in IDS.items():
    shutil.copyfile(src, SLOT / f"{fid}-0.jpg")
    rec = {"id": fid, "camera": "Entry", "person_no": None, "ts": time.time(), "at": time.strftime("%Y-%m-%dT%H:%M:%S+05:30"),
           "image": f"{fid}-0.jpg", "photos": [f"{fid}-0.jpg"], "vec": [0.0] * 128, "model": "sface", "name": NAME,
           "score": 0.62, "margin": 0.21 if kind == "good" else 0.05, "faces": 4, "px": 100, "yaw": 0.1, "blur": 900, "det": 0.95}
    (SLOT / f"{fid}.json").write_text(json.dumps(rec), encoding="utf-8")
print("test records written; waiting for the app to import them...")
for _ in range(36):
    time.sleep(5)
    got = db.execute("select count(*) from face_sightings where id in (?, ?)", tuple(IDS.values())).fetchone()[0]
    if got == 2:
        time.sleep(3)
        break
print("imported face records:", got)
try:
    learned = {k: bool(db.execute("select 1 from staff_autolearn where face_id = ?", (v,)).fetchone()) for k, v in IDS.items()}
except sqlite3.OperationalError:
    learned = "no staff_autolearn table yet"
after = db.execute("select count(*) from staff_photos where staff_id = ?", (sid,)).fetchone()[0]
in_index = any(p.startswith(sid) and p not in {r[0] for r in db.execute("select file from staff_photos where staff_id = ? and camera_face not like ?", (sid, f"{DAY}/%altest%"))}
               for s in json.loads((D / "photos" / "staff" / "index.json").read_text(encoding="utf-8")) if s["id"] == sid for p in s["photos"])
print("learned:", learned, f"| Jitendra photos {before} -> {after} | new photo in the engine's staff index: {in_index}")
