#!/usr/bin/env python3
"""PC only: converts the YOLO models to OpenVINO (about 2x faster on Intel / AMD processors) into
engine/models/openvino/, where the edge app finds them. Run once after tools/fetch_models.py:

    python tools/export_openvino.py
"""
import shutil
import sys
from pathlib import Path

from ultralytics import YOLO

MODELS = Path(__file__).resolve().parent.parent / "models"
OUT = MODELS / "openvino"


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    for name in ("yolo11s-pose", "yolo11n-pose", "yolo11n", "yolo11n-pose_office", "yolo11n_office"):
        pt = MODELS / f"{name}.pt"
        dest = OUT / f"{name}_openvino_model"
        if not pt.exists() or dest.exists():
            continue
        print(f"exporting {pt.name} ...")
        made = Path(YOLO(str(pt)).export(format="openvino", imgsz=640))
        shutil.move(str(made), str(dest))
        print(f"ok    {dest.relative_to(MODELS)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
