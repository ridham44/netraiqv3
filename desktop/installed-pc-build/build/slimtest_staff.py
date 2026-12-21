import logging, os, sys, time
from pathlib import Path

engine, slot = Path(sys.argv[1]), Path(sys.argv[2])
sys.path.insert(0, str(engine))
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
import faces as FC
import alerts as AL

fm = FC.FaceModel(slot, prefer="sface")
al = AL.Alerts({"unknown_person": True}, slot, "Entry", slot, logging.getLogger("t"), faces=fm)
print("staff_dir:", al.staff_dir, "index exists:", (al.staff_dir / "index.json").exists())
t = time.time()
al._staff_refresh()
while getattr(al, "_staff_busy", False) and time.time() - t < 120:
    time.sleep(0.2)
print(f"loaded {len(al.staff)} staff photos in {time.time() - t:.1f}s")
