"""Grab one picture from a camera's video stream the way the fallback does (grab.py). Never prints the password."""
import subprocess, sys, time
from pathlib import Path
from urllib.parse import quote
import yaml

D = Path(r"C:\Users\Omfinitive\AppData\Roaming\NetraIQ Offline\slots")
ENGINE = Path(r"C:\Users\Omfinitive\AppData\Local\Programs\NetraIQ Offline\resources\engine")
PY = Path(r"C:\Users\Omfinitive\AppData\Local\Programs\NetraIQ Offline\resources\python\python.exe")
for cam in sys.argv[1:]:
    cfg = yaml.safe_load((D / cam / "cabin.yaml").read_text(encoding="utf-8"))
    url = (cfg.get("camera") or {}).get("rtsp_url") or ""
    pw = (D / cam / "camera.secret").read_text(encoding="utf-8")
    if not url:
        print(cam, "no video address")
        continue
    t = time.time()
    r = subprocess.run([str(PY), str(ENGINE / "grab.py"), url.replace("{password}", quote(pw, safe=""))], capture_output=True, timeout=30)
    ok = r.stdout[:2] == b"\xff\xd8"
    print(f"{cam}: {'picture OK' if ok else 'FAILED'} ({len(r.stdout) // 1024} KB, {time.time() - t:.1f} s)")
