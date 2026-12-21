#!/usr/bin/env python3
"""Downloads the pre-trained models the AI engine uses into engine/models (skips files already there).

    python tools/fetch_models.py            (from the engine folder, with the engine's venv)

Standard YOLO11 people / pose and object detectors (Ultralytics, AGPL-3.0), MediaPipe face and hand models
(Apache-2.0) and the MoViNet activity model (Apache-2.0). Office-trained or licence-restricted models (PPE, gender,
clothing) are not downloaded: the edge app switches those features off when their file is missing.
"""
import shutil
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

MODELS = Path(__file__).resolve().parent.parent / "models"
R = "https://github.com/ultralytics/assets/releases/download/v8.3.0"
M = "https://storage.googleapis.com/mediapipe-models"
FILES = {
    "yolo11n-pose.pt": [f"{R}/yolo11n-pose.pt"],
    "yolo11n.pt": [f"{R}/yolo11n.pt"],
    "yolo11s-pose.pt": [f"{R}/yolo11s-pose.pt"],
    "face_landmarker.task": [f"{M}/face_landmarker/face_landmarker/float16/1/face_landmarker.task"],
    "gesture_recognizer.task": [f"{M}/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task"],
    "kinetics_600_labels.txt": ["https://raw.githubusercontent.com/tensorflow/models/master/official/projects/movinet/files/kinetics_600_labels.txt"],
    "face/face_detection_yunet_2023mar.onnx": ["https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx"],
    "face/face_recognition_sface_2021dec.onnx": ["https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx"],
    # AuraFace (fal.ai, Apache-2.0, ArcFace ResNet-100 trained on commercially usable data): the face recogniser of
    # faces.py; only this file of the repository is used (its other files carry InsightFace's non-commercial licence)
    "face/auraface_glintr100.onnx": ["https://huggingface.co/fal/AuraFace-v1/resolve/main/glintr100.onnx"],
    "reid/person_reid_youtu_2021nov.onnx": ["https://github.com/opencv/opencv_zoo/raw/main/models/person_reid_youtureid/person_reid_youtu_2021nov.onnx"],
}
MOVINET = [
    "https://tfhub.dev/tensorflow/lite-model/movinet/a0/stream/kinetics-600/classification/tflite/float16/2?lite-format=tflite",
    "https://www.kaggle.com/api/v1/models/google/movinet/tfLite/a0-stream-kinetics-600-classification-tflite-float16/2/download",
]


def download(url: str, dest: Path) -> bool:
    part = dest.with_suffix(dest.suffix + ".part")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "netraiq-engine"})
        with urllib.request.urlopen(req, timeout=120) as r, open(part, "wb") as f:
            shutil.copyfileobj(r, f)
        part.replace(dest)
        return True
    except Exception as e:
        print(f"  failed {url}: {e}")
        part.unlink(missing_ok=True)
        return False


def main() -> int:
    MODELS.mkdir(parents=True, exist_ok=True)
    bad = 0
    for name, urls in FILES.items():
        dest = MODELS / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists() and dest.stat().st_size > 0:
            print(f"have  {name}")
            continue
        if any(download(u, dest) for u in urls):
            print(f"ok    {name} ({dest.stat().st_size // 1024} KB)")
        else:
            print(f"FAIL  {name}")
            bad += 1
    mv = MODELS / "movinet_a0_stream.tflite"
    if not mv.exists():
        tmp = Path(tempfile.mkdtemp())
        for url in MOVINET:
            got = tmp / "dl"
            if not download(url, got):
                continue
            if tarfile.is_tarfile(got):                     # Kaggle sends a .tar.gz with the .tflite inside
                with tarfile.open(got) as t:
                    for m in t.getmembers():
                        if m.name.endswith(".tflite") and m.isfile():
                            with t.extractfile(m) as src, open(mv, "wb") as out:
                                shutil.copyfileobj(src, out)
                            break
            else:
                shutil.move(str(got), mv)                       # not Path.replace: temp may be on another drive
            if mv.exists() and mv.read_bytes()[4:8] == b"TFL3":
                print("ok    movinet_a0_stream.tflite")
                break
            mv.unlink(missing_ok=True)
        else:
            print("FAIL  movinet_a0_stream.tflite (activity names off)")
        shutil.rmtree(tmp, ignore_errors=True)
    else:
        print("have  movinet_a0_stream.tflite")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
