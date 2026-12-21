"""Reset all people data of NetraIQ Offline, keeping the saved staff faces. Run only while the app is closed.
Everything removed is moved into a backup folder first (nothing is deleted outright)."""
import shutil
import sqlite3
import sys
import time
from pathlib import Path

home = Path(sys.argv[1])
db_path = home / "netraiq.db"
bak = home / f"backup-before-reset-{time.strftime('%Y%m%d-%H%M%S')}"
bak.mkdir()

src = sqlite3.connect(db_path)
dst = sqlite3.connect(bak / "netraiq.db")
src.backup(dst)
dst.close()

keep_faces = {r[0].replace("\\", "/") for r in src.execute("select camera_face from staff_photos where camera_face is not null")}


def move(p):
    if not p.exists():
        return 0
    n = sum(1 for _ in p.rglob("*") if _.is_file())
    target = bak / p.relative_to(home)
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(p), str(target))
    p.mkdir(parents=True, exist_ok=True)              # same empty folder back for the app / engine
    return n


moved = {}
moved["photos/crossings"] = move(home / "photos" / "crossings")
faces_dir = home / "photos" / "faces"
moved["photos/faces"] = move(faces_dir)
kept = 0
for rel in keep_faces:                                   # put back the face photos the saved staff faces point to
    s = bak / "photos" / "faces" / rel
    if s.exists():
        (faces_dir / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(s, faces_dir / rel)
        kept += 1
slots = home / "slots"
for slot in slots.iterdir():
    if not slot.is_dir():
        continue
    if slot.name == "_identity":
        for room in [d for d in slot.iterdir() if d.is_dir()]:
            moved[f"slots/_identity/{room.name}"] = move(room)
        continue
    for sub in ("counts", "faces", "heatmap_data", "logs", "alerts", "identity_data"):
        n = move(slot / sub)
        if n:
            moved[f"slots/{slot.name}/{sub}"] = n

rows = {}
for t in ("crossings", "crossings_deleted", "face_sightings", "samples", "daily_summaries"):
    rows[t] = src.execute(f"select count(*) from [{t}]").fetchone()[0]
    src.execute(f"delete from [{t}]")
src.commit()
src.execute("vacuum")
staff = src.execute("select count(*) from staff").fetchone()[0]
photos = src.execute("select count(*) from staff_photos").fetchone()[0]
src.close()

print(f"backup: {bak}")
print("database rows cleared:", ", ".join(f"{k} {v}" for k, v in rows.items()))
print("files moved to backup:", ", ".join(f"{k} {v}" for k, v in moved.items()))
print(f"kept: {staff} staff, {photos} staff photos, {kept} of {len(keep_faces)} camera faces used for training")
