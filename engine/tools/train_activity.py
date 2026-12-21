"""Train the "what is this person doing" classifier: laptop / phone / other, on a picture of one person.

The object detector finds "Working on laptop" only when it also sees the laptop next to the person. From a ceiling
camera the laptop is often hidden by the person's arms or the screen lid, so most desk workers end up with no task.
This classifier looks at the person's own picture instead (hands on a keyboard, head towards a screen) and gives the
camera AI a second opinion; cabin_monitor.py uses it only when it is sure (rules.laptop_cls_conf / phone_cls_conf).

Data: the public Human Action Recognition dataset (Hugging Face Bingsu/Human_Action_Recognition, 12,600 labelled
photos, 15 actions). Mapped to our classes:
    using_laptop                                    -> laptop
    calling, texting                                -> phone
    sitting, eating, drinking, laughing, sleeping,  -> other   (what else people do at a desk)
    listening_to_music, clapping
    cycling, dancing, fighting, hugging, running    -> left out (not office scenes)
The photos are web pictures, not CCTV, so every training photo also gets a CCTV-style copy (small, soft, JPEG-heavy,
some black and white like night cameras). --extra adds our own crops (DIR/laptop/*.jpg, DIR/phone/*.jpg,
DIR/other/*.jpg), which helps most of all.

    .venv/Scripts/python tools/train_activity.py               # download, train, test, install models/activity_cls.pt
    .venv/Scripts/python tools/train_activity.py --epochs 12 --extra data/my_crops
    .venv/Scripts/python tools/train_activity.py --reuse       # train again on the pictures already prepared
"""
import argparse
import io
import json
import random
import shutil
import sys
import urllib.request
from datetime import datetime
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]
WORK = ENGINE / "data" / "activity"
URL = "https://huggingface.co/datasets/Bingsu/Human_Action_Recognition/resolve/main/data/train-00000-of-00001.parquet"
LABELS = ["calling", "clapping", "cycling", "dancing", "drinking", "eating", "fighting", "hugging", "laughing",
          "listening_to_music", "running", "sitting", "sleeping", "texting", "using_laptop"]
MAP = {"using_laptop": "laptop", "calling": "phone", "texting": "phone",
       **{k: "other" for k in ("sitting", "eating", "drinking", "laughing", "sleeping", "listening_to_music", "clapping")}}
CLASSES = ("laptop", "other", "phone")


def download() -> Path:
    dst = WORK / "raw" / "train.parquet"
    if dst.exists() and dst.stat().st_size > 100_000_000:
        print(f"using {dst.relative_to(ENGINE)}")
        return dst
    dst.parent.mkdir(parents=True, exist_ok=True)
    print("downloading the Human Action Recognition dataset (229 MB) ...")
    tmp = dst.with_suffix(".part")
    with urllib.request.urlopen(URL, timeout=60) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f, 1 << 20)
    tmp.replace(dst)
    return dst


def cctv_copy(img, rng):
    """A web photo made to look like a person cut out of an office CCTV frame."""
    from PIL import Image, ImageFilter
    w, h = img.size
    short = rng.randint(70, 140)                         # people are small in a CCTV frame
    s = short / min(w, h)
    img = img.resize((max(1, int(w * s)), max(1, int(h * s))), Image.BILINEAR)
    if rng.random() < 0.5:
        img = img.filter(ImageFilter.GaussianBlur(rng.uniform(0.3, 1.0)))
    if rng.random() < 0.3:
        img = img.convert("L").convert("RGB")          # night / IR cameras
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=rng.randint(30, 60))
    return Image.open(io.BytesIO(buf.getvalue())).convert("RGB")


def build(parquet: Path, seed=7):
    """data/activity/cls/{train,val,test}/<class>/*.jpg: 80 / 10 / 10 of every class; train also gets CCTV copies."""
    import polars as pl
    from PIL import Image
    out = WORK / "cls"
    if out.exists():
        shutil.rmtree(out)
    df = pl.read_parquet(parquet)
    rng = random.Random(seed)
    rows = {}
    for img, lab in zip(df["image"], df["labels"]):
        c = MAP.get(LABELS[lab])
        if c:
            rows.setdefault(c, []).append(img["bytes"])
    counts = {}
    for c, items in rows.items():
        rng.shuffle(items)
        n = len(items)
        parts = {"val": items[:n // 10], "test": items[n // 10:n // 5], "train": items[n // 5:]}
        for split, part in parts.items():
            d = out / split / c
            d.mkdir(parents=True, exist_ok=True)
            for i, b in enumerate(part):
                img = Image.open(io.BytesIO(b)).convert("RGB")
                img.save(d / f"{i:05d}.jpg", quality=92)
                k = 1
                if split == "train":
                    cctv_copy(img, rng).save(d / f"{i:05d}_cctv.jpg", quality=92)
                    k = 2
                elif rng.random() < 0.5:                 # test like the cameras too: half of val / test as CCTV copies
                    cctv_copy(img, rng).save(d / f"{i:05d}.jpg", quality=92)
                counts[(split, c)] = counts.get((split, c), 0) + k
    return out, counts


def add_extra(out: Path, extra: str, counts):
    for c in CLASSES:
        files = sorted((Path(extra) / c).glob("*.jpg"))
        for i, f in enumerate(files):
            split = "val" if i % 10 == 0 else "train"
            shutil.copy2(f, out / split / c / f"x_{f.name}")
            counts[(split, c)] = counts.get((split, c), 0) + 1
        print(f"extra {c}: {len(files)}")


def balance(out: Path, counts, cap: int, seed=7):
    """Every class in train to the same size: the big class (other) is cut down to `cap`, small ones repeated."""
    rng = random.Random(seed)
    target = min(cap, max(counts[("train", c)] for c in CLASSES))
    for c in CLASSES:
        d = out / "train" / c
        files = sorted(d.glob("*.jpg"))
        if len(files) > target:
            for f in rng.sample(files, len(files) - target):
                f.unlink()
        else:
            for i in range(target - len(files)):
                f = files[i % len(files)]
                shutil.copy2(f, d / f"rep{i}_{f.name}")
        counts[("train", c)] = target


def evaluate(model, folder: Path, imgsz=224):
    res, conf = {}, {}
    for c in CLASSES:
        files = sorted((folder / c).glob("*.jpg"))
        for i in range(0, len(files), 64):
            for r in model.predict([str(f) for f in files[i:i + 64]], imgsz=imgsz, verbose=False, device="cpu"):
                got = r.names[int(r.probs.top1)]
                ok, n = res.get(c, (0, 0))
                res[c] = (ok + (got == c), n + 1)
                conf[(c, got)] = conf.get((c, got), 0) + 1
    return res, conf


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--epochs", type=int, default=8)
    ap.add_argument("--imgsz", type=int, default=160, help="people are small in CCTV frames: 160 is enough and fast")
    ap.add_argument("--cap", type=int, default=1200, help="train pictures per class after balancing")
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--workers", type=int, default=0, help="data loader processes; 0 = none (each one loads torch: RAM)")
    ap.add_argument("--reuse", action="store_true", help="reuse data/activity/cls as it is (no rebuild)")
    ap.add_argument("--extra", default="", help="our own crops: DIR/laptop, DIR/phone, DIR/other")
    ap.add_argument("--no-install", action="store_true", help="train and report only: leave models/activity_cls.pt alone")
    ap.add_argument("--name", default="cls", help="training run folder name under runs/activity/")
    a = ap.parse_args()

    if a.reuse and (WORK / "cls" / "train").exists():
        out = WORK / "cls"
        counts = {(sp, c): len(list((out / sp / c).glob("*.jpg"))) for sp in ("train", "val", "test") for c in CLASSES}
    else:
        out, counts = build(download())
        if a.extra:
            add_extra(out, a.extra, counts)
    balance(out, counts, a.cap)
    for split in ("train", "val", "test"):
        print(f"{split:5s}: " + ", ".join(f"{c} {counts.get((split, c), 0)}" for c in CLASSES), flush=True)

    from ultralytics import YOLO
    model = YOLO(str(ENGINE / "models" / "yolo11n-cls.pt"))
    runs = ENGINE / "runs" / "activity"
    model.train(data=str(out), epochs=a.epochs, imgsz=a.imgsz, batch=a.batch, device="cpu", workers=a.workers, patience=3,
                project=str(runs), name=a.name, exist_ok=True, plots=False, verbose=False)
    best = runs / a.name / "weights" / "best.pt"
    trained = YOLO(str(best))
    report = {}
    for split in ("val", "test"):
        res, conf = evaluate(trained, out / split, a.imgsz)
        total = sum(n for _, n in res.values())
        right = sum(ok for ok, _ in res.values())
        report[split] = {"accuracy": round(right / max(1, total), 4), "images": total,
                         "per_class": {c: round(ok / max(1, n), 4) for c, (ok, n) in res.items()},
                         "confusion": {f"{k[0]}->{k[1]}": v for k, v in sorted(conf.items())}}
        print(f"{split}: accuracy {report[split]['accuracy']:.1%} on {total} pictures; per class {report[split]['per_class']}; "
              f"mistakes {[f'{k} {v}' for k, v in report[split]['confusion'].items() if k.split('->')[0] != k.split('->')[1]]}")
    if a.no_install:
        print(f"not installed (--no-install): weights in {best}")
        return
    dst = ENGINE / "models" / "activity_cls.pt"
    shutil.copy2(best, dst)
    (ENGINE / "models" / "activity_cls.json").write_text(json.dumps({
        "dataset": "huggingface.co/datasets/Bingsu/Human_Action_Recognition", "map": MAP, "extra": bool(a.extra),
        "classes": list(trained.names.values()), "imgsz": a.imgsz, "epochs": a.epochs,
        "trained": datetime.now().isoformat(timespec="seconds"), "report": report}, indent=2))
    print(f"installed {dst.relative_to(ENGINE)}: restart the camera AI to use it")


if __name__ == "__main__":
    sys.exit(main())
