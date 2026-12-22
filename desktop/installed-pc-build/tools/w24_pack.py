"""Pack the Work24 data for the NetraIQ Work24 installer.
usage: w24_pack.py <NetraIQ data folder> <output folder>
- netraiq.db: consistent snapshot (SQLite backup API, safe while the app runs); NVR password blanked
  (it is encrypted for this Windows user only and cannot be read on another PC)
- photos/ (staff photos, faces, crossings) and slots/ (identity galleries, counts, faces, heatmaps, logs)
- skips each camera's models link (the app recreates it)
- never copies camera.secret (plain camera password; the app writes it again from Setup)
Prints counts only, never secret values.
"""
import os, shutil, sqlite3, sys

src, out = sys.argv[1], sys.argv[2]
if os.path.exists(out):
    shutil.rmtree(out)
os.makedirs(out)

db = os.path.join(out, "netraiq.db")
live = sqlite3.connect(os.path.join(src, "netraiq.db"))
snap = sqlite3.connect(db)
live.backup(snap)
live.close()
n = snap.execute("update hubs set password_enc = null where password_enc is not null").rowcount
snap.execute("update cameras set secret_enc = null where secret_enc is not null")
snap.commit()
snap.execute("pragma journal_mode = delete")
snap.execute("vacuum")
counts = {t: snap.execute(f'select count(*) from "{t}"').fetchone()[0]
          for t in ("staff", "staff_photos", "cameras", "hubs", "departments", "dept_doors", "crossings", "face_sightings", "samples")}
left = snap.execute("select count(*) from hubs where password_enc is not null").fetchone()[0]
snap.close()
print("db snapshot:", counts, f"| NVR passwords blanked: {n}, left: {left}")

skip = shutil.ignore_patterns("camera.secret", "__pycache__", "*.tmp", "models")  # models = link to the app's own models; the app makes it again
for d in ("photos", "slots"):
    shutil.copytree(os.path.join(src, d), os.path.join(out, d), ignore=skip)

secrets = sum(1 for r, _, fs in os.walk(out) for f in fs if f == "camera.secret")
files = sum(len(fs) for _, _, fs in os.walk(out))
size = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(out) for f in fs)
print(f"packed: {files} files, {size / 1048576:.1f} MB, camera.secret files: {secrets}")
print("staff photos:", len(os.listdir(os.path.join(out, "photos", "staff"))),
      "| identity galleries:", sum(len(fs) for _, _, fs in os.walk(os.path.join(out, "slots", "_identity"))))
