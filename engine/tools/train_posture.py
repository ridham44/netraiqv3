"""Train the sitting / standing classifier (models/posture_cls.pt) from a Roboflow Universe dataset.

  1. downloads the dataset (YOLO boxes) with the Roboflow API key from ROBOFLOW_API_KEY (environment or the repo's
     .env file; never printed), default: occupants-activity-detection / human-activities-detection-v2, latest version
  2. cuts every labelled person out (10 % margin) into data/posture/cls/{train,val,test}/{sitting,standing}/
     class names with "sit" -> sitting, "stand" or "walk" -> standing, anything else is left out (see --map)
  3. trains YOLO11n-cls on the crops (CPU is fine: small images, small model)
  4. prints accuracy per class on the dataset's own validation images and installs the best weights as
     models/posture_cls.pt (+ posture_cls.json). cabin_monitor.py uses it when the file exists.

Run from engine/:  python tools/train_posture.py [--epochs 20] [--version N] [--extra DIR] [--skip-download]
--extra DIR adds our own labelled crops: DIR/sitting/*.jpg, DIR/standing/*.jpg (mostly to training, 1 in 5 to val).
"""
import argparse
import json
import os
import random
import shutil
import sys
import time
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]
REPO = ENGINE.parent
WORK = ENGINE / "data" / "posture"
CLASSES = ("sitting", "standing")


def api_key():
    k = os.environ.get("ROBOFLOW_API_KEY", "").strip()
    if not k and (REPO / ".env").exists():
        for line in (REPO / ".env").read_text(encoding="utf-8").splitlines():
            if line.strip().startswith("ROBOFLOW_API_KEY="):
                k = line.split("=", 1)[1].strip().strip('"').strip("'")
    if not k:
        sys.exit("ROBOFLOW_API_KEY is not set. Add ROBOFLOW_API_KEY=... to the repo's .env file "
                 "(Roboflow > Settings > API Keys, a free account is enough).")
    return k


def get_json(url, wait_generating=False):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "netraiq-train"}), timeout=60) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:                   # never echo the URL: it carries the API key
        body = e.read().decode("utf-8", "replace")[:300]
        if wait_generating and "still generating" in body:
            return {}                                     # the caller waits and asks again
        sys.exit(f"Roboflow API error {e.code}: {body}")


def versions_of(info):
    """Version numbers of a project from the Roboflow API answer (ids look like "workspace/project/3")."""
    vs = info.get("versions") or (info.get("project") or {}).get("versions") or []
    if not isinstance(vs, list):
        return []
    out = []
    for v in vs:
        tail = str(v.get("id", "") if isinstance(v, dict) else v).rsplit("/", 1)[-1]
        if tail.isdigit():
            out.append(int(tail))
    return out


def download(workspace, project, version, fmt="yolov8"):
    key = api_key()
    q = urllib.parse.urlencode({"api_key": key})
    if not version:
        info = get_json(f"https://api.roboflow.com/{workspace}/{project}?{q}")
        vs = versions_of(info)
        if not vs:
            # a forked dataset has no version yet: make one (only possible in our own workspace)
            print("no version yet: asking Roboflow to generate one (original images, no augmentation) ...")
            req = urllib.request.Request(f"https://api.roboflow.com/{workspace}/{project}/generate?{q}", method="POST",
                                         data=json.dumps({"preprocessing": {"auto-orient": True}, "augmentation": {}}).encode(),
                                         headers={"Content-Type": "application/json", "User-Agent": "netraiq-train"})
            try:
                urllib.request.urlopen(req, timeout=120).read()
            except urllib.error.HTTPError as e:
                sys.exit(f"No dataset versions, and generating one failed ({e.code}: {e.read().decode('utf-8', 'replace')[:300]}). "
                         "Fork the dataset into your own workspace on universe.roboflow.com and pass --workspace / --project.")
            for _ in range(60):
                time.sleep(10)
                info = get_json(f"https://api.roboflow.com/{workspace}/{project}?{q}")
                vs = versions_of(info)
                if vs:
                    break
            if not vs:
                sys.exit("Roboflow is still generating the version; run again in a few minutes.")
        version = max(vs)
        lic = (info.get("project") or {}).get("license") or info.get("license")
        print(f"dataset {workspace}/{project}: versions {sorted(vs)}, using {version}; licence: {lic or 'not given by the API'}")
    link = None
    for i in range(120):                                  # the version / export is built on first request: wait for it
        ex = get_json(f"https://api.roboflow.com/{workspace}/{project}/{version}/{fmt}?{q}", wait_generating=True)
        if not ex and i % 6 == 0:
            print("Roboflow is still preparing the dataset ...")
        link = (ex.get("export") or {}).get("link")
        if link:
            break
        time.sleep(5)
    if not link:
        sys.exit("Roboflow did not prepare the export in time; run again in a few minutes.")
    WORK.mkdir(parents=True, exist_ok=True)
    z = WORK / f"{project}-v{version}.zip"
    print("downloading ...")
    urllib.request.urlretrieve(link, z)
    raw = WORK / "raw"
    shutil.rmtree(raw, ignore_errors=True)
    with zipfile.ZipFile(z) as f:
        f.extractall(raw)
    (WORK / "source.json").write_text(json.dumps({"workspace": workspace, "project": project, "version": version,
                                                  "format": fmt, "downloaded": datetime.now().isoformat(timespec="seconds")}))
    return raw


def class_map(names, overrides):
    out = {}
    for i, n in enumerate(names):
        low = n.lower()
        if low in overrides:
            target = overrides[low]
        elif "sit" in low:
            target = "sitting"
        elif "stand" in low or "walk" in low:
            target = "standing"
        else:
            target = "skip"
        out[i] = None if target == "skip" else target
    return out


def crops(raw, overrides, min_px=24, margin=0.1):
    import cv2
    import yaml
    cfg = yaml.safe_load((raw / "data.yaml").read_text(encoding="utf-8"))
    names = cfg["names"] if isinstance(cfg["names"], list) else [cfg["names"][k] for k in sorted(cfg["names"])]
    cmap = class_map(names, overrides)
    print("classes:", ", ".join(f"{n} -> {cmap[i] or 'left out'}" for i, n in enumerate(names)))
    out = WORK / "cls"
    shutil.rmtree(out, ignore_errors=True)
    counts = {}
    for split, dst in (("train", "train"), ("valid", "val"), ("test", "test")):
        imgs = raw / split / "images"
        if not imgs.exists():
            continue
        for im_path in sorted(imgs.iterdir()):
            lab = raw / split / "labels" / (im_path.stem + ".txt")
            if not lab.exists():
                continue
            img = None
            for j, line in enumerate(lab.read_text().splitlines()):
                parts = line.split()
                if len(parts) < 5:
                    continue
                target = cmap.get(int(parts[0]))
                if not target:
                    continue
                if img is None:
                    img = cv2.imread(str(im_path))
                    if img is None:
                        break
                h, w = img.shape[:2]
                if len(parts) == 5:
                    cx, cy, bw, bh = (float(v) for v in parts[1:5])
                else:                                     # polygon label: use its bounding box
                    xs, ys = [float(v) for v in parts[1::2]], [float(v) for v in parts[2::2]]
                    cx, cy, bw, bh = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, max(xs) - min(xs), max(ys) - min(ys)
                x1, x2 = (cx - bw / 2 * (1 + margin * 2)) * w, (cx + bw / 2 * (1 + margin * 2)) * w
                y1, y2 = (cy - bh / 2 * (1 + margin * 2)) * h, (cy + bh / 2 * (1 + margin * 2)) * h
                x1, y1, x2, y2 = max(0, int(x1)), max(0, int(y1)), min(w, int(x2)), min(h, int(y2))
                if x2 - x1 < min_px or y2 - y1 < min_px:
                    continue
                d = out / dst / target
                d.mkdir(parents=True, exist_ok=True)
                cv2.imwrite(str(d / f"{im_path.stem}_{j}.jpg"), img[y1:y2, x1:x2], [cv2.IMWRITE_JPEG_QUALITY, 92])
                counts[(dst, target)] = counts.get((dst, target), 0) + 1
    if not (out / "val").exists():                        # no validation split in the export: take 15 % of train
        rng = random.Random(1)
        for c in CLASSES:
            files = sorted((out / "train" / c).glob("*.jpg")) if (out / "train" / c).exists() else []
            for f in rng.sample(files, len(files) * 15 // 100):
                (out / "val" / c).mkdir(parents=True, exist_ok=True)
                shutil.move(str(f), out / "val" / c / f.name)
                counts[("train", c)] -= 1
                counts[("val", c)] = counts.get(("val", c), 0) + 1
    return out, counts


def balance(out, counts):
    """Repeat the smaller class's training crops until both classes have as many (the training augmentation flips,
    crops and recolours each repeat differently). Validation / test are left as they are."""
    have = {c: sorted((out / "train" / c).glob("*.jpg")) for c in CLASSES}
    top = max(len(v) for v in have.values())
    for c, files in have.items():
        need, k = top - len(files), 0
        while need > 0 and files:
            for f in files[:need]:
                shutil.copy2(f, out / "train" / c / f"rep{k}_{f.name}")
            need -= min(need, len(files))
            k += 1
        counts[("train", c)] = top


def add_extra(out, extra, counts):
    rng = random.Random(2)
    for c in CLASSES:
        for f in sorted((Path(extra) / c).glob("*.jpg")):
            split = "val" if rng.random() < 0.2 else "train"
            d = out / split / c
            d.mkdir(parents=True, exist_ok=True)
            shutil.copy2(f, d / f"own_{f.name}")
            counts[(split, c)] = counts.get((split, c), 0) + 1


def evaluate(model, folder):
    """Accuracy per class on a split folder: {class: (right, total)} and the confusion pairs."""
    res, conf = {}, {}
    for c in CLASSES:
        files = sorted((folder / c).glob("*.jpg")) if (folder / c).exists() else []
        for i in range(0, len(files), 64):
            for r in model.predict([str(f) for f in files[i:i + 64]], imgsz=224, verbose=False, device="cpu"):
                got = r.names[int(r.probs.top1)]
                ok, n = res.get(c, (0, 0))
                res[c] = (ok + (got == c), n + 1)
                conf[(c, got)] = conf.get((c, got), 0) + 1
    return res, conf


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--workspace", default="occupants-activity-detection",
                    help="the dataset owner, or your own workspace after forking it (Universe: Fork Dataset)")
    ap.add_argument("--project", default="human-activities-detection-v2")
    ap.add_argument("--version", type=int, default=0, help="dataset version (default: latest)")
    ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--imgsz", type=int, default=224)
    ap.add_argument("--map", default="", help='class overrides, e.g. "exercising=standing,lying=skip"')
    ap.add_argument("--extra", default="", help="our own crops: DIR/sitting/*.jpg, DIR/standing/*.jpg")
    ap.add_argument("--skip-download", action="store_true", help="reuse data/posture/raw")
    ap.add_argument("--no-install", action="store_true", help="train and report only: leave models/posture_cls.pt alone")
    ap.add_argument("--no-balance", action="store_true", help="do not repeat the smaller class to match the bigger one")
    ap.add_argument("--name", default="cls", help="training run folder name under runs/posture/")
    a = ap.parse_args()

    overrides = dict(kv.split("=", 1) for kv in a.map.lower().split(",") if "=" in kv)
    raw = WORK / "raw" if a.skip_download else download(a.workspace, a.project, a.version)
    out, counts = crops(raw, overrides)
    if a.extra:
        add_extra(out, a.extra, counts)
    if not a.no_balance:
        balance(out, counts)
    for split in ("train", "val", "test"):
        if any(k[0] == split for k in counts):
            print(f"{split:5s}: " + ", ".join(f"{c} {counts.get((split, c), 0)}" for c in CLASSES))
    if not all(counts.get(("train", c)) for c in CLASSES):
        sys.exit("The dataset gave no crops for one of the classes: check the class names above, or use --map.")

    from ultralytics import YOLO
    model = YOLO(str(ENGINE / "models" / "yolo11n-cls.pt"))   # ImageNet-pretrained, downloaded by Ultralytics on first use
    runs = ENGINE / "runs" / "posture"
    model.train(data=str(out), epochs=a.epochs, imgsz=a.imgsz, batch=64, device="cpu", workers=2, patience=6,
                project=str(runs), name=a.name, exist_ok=True, plots=False, verbose=False)
    best = runs / a.name / "weights" / "best.pt"
    trained = YOLO(str(best))
    report = {}
    for split in ("val", "test"):
        if (out / split).exists():
            res, conf = evaluate(trained, out / split)
            total = sum(n for _, n in res.values())
            right = sum(ok for ok, _ in res.values())
            report[split] = {"accuracy": round(right / max(1, total), 4), "images": total,
                             "per_class": {c: round(ok / max(1, n), 4) for c, (ok, n) in res.items()},
                             "confusion": {f"{k[0]}->{k[1]}": v for k, v in sorted(conf.items())}}
            print(f"{split}: accuracy {report[split]['accuracy']:.1%} on {total} crops; per class {report[split]['per_class']}; "
                  f"mistakes {[f'{k} {v}' for k, v in report[split]['confusion'].items() if k.split('->')[0] != k.split('->')[1]]}")
    if a.no_install:
        print(f"not installed (--no-install): weights in {best}")
        return
    dst = ENGINE / "models" / "posture_cls.pt"
    dst.parent.mkdir(exist_ok=True)
    shutil.copy2(best, dst)
    src = json.loads((WORK / "source.json").read_text()) if (WORK / "source.json").exists() else {}
    (ENGINE / "models" / "posture_cls.json").write_text(json.dumps({
        "dataset": src, "extra": bool(a.extra), "classes": list(trained.names.values()), "imgsz": a.imgsz,
        "epochs": a.epochs, "balanced": not a.no_balance, "trained": datetime.now().isoformat(timespec="seconds"), "report": report}, indent=2))
    print(f"installed {dst.relative_to(ENGINE)}: restart the camera AI to use it")


if __name__ == "__main__":
    main()
