"""One loader that puts the AI models on the PC's Intel graphics chip (OpenVINO), used by faces.py and reid.py.

  * the graphics chip is chosen like the person model does it: Intel only (NVIDIA / AMD through OpenVINO was slower)
  * GPU_QUEUE_THROTTLE LOW: without it the driver keeps a processor core at 100% while it waits for the graphics chip
    (AuraFace: 70 ms of processor time per face without, 4 ms with it, same speed)
  * every model is loaded in the background: the engine starts on the processor and moves over when the graphics chip
    is ready (first start 5-15 s per model, later starts read the compiled model from the cache folder)
  * before a model is used its answers are compared once with the processor's; a driver that calculates wrongly is
    not used. Any error at run time puts that model back on the processor for good.

Nothing here raises: no OpenVINO, no Intel graphics or models.accel: cpu simply means "CPU".
"""
import hashlib
import logging
import os
import threading
import time
from pathlib import Path

import numpy as np

log = logging.getLogger("accel")

_S = {"on": True, "cache": None, "core": None, "dev": None, "name": None, "tried": False}
_LOCK = threading.RLock()                 # one Core per process, one compile at a time
_JOBS = []


def configure(accel="auto", cache_dir=None):
    """Call before the first model is loaded. accel: models.accel of cabin.yaml (auto | cpu); cache_dir: a writable
    folder for compiled models (may be shared by all cameras), None = no cache."""
    _S["on"] = str(accel).lower() not in ("cpu", "off", "false", "0")
    _S["cache"] = str(cache_dir) if cache_dir else None


def core():
    """The process's OpenVINO Core, or None when this PC has no OpenVINO."""
    with _LOCK:
        if not _S["tried"]:
            _S["tried"] = True
            try:
                import openvino as ov
                _S["core"] = c = ov.Core()
                for d in c.available_devices:
                    if d.startswith("GPU"):
                        name = str(c.get_property(d, "FULL_DEVICE_NAME"))
                        if "intel" in name.lower():
                            _S["dev"], _S["name"] = d, name
                            break
            except Exception as ex:  # noqa: BLE001
                log.info("no OpenVINO (%s)", str(ex)[:120])
        return _S["core"]


def gpu():
    """(device, name) of the Intel graphics chip, or (None, None)."""
    if not _S["on"] or core() is None:
        return None, None
    return _S["dev"], _S["name"]


def quiet_ultralytics():
    """Make the YOLO person model wait for the graphics chip without spinning a processor core as well. Ultralytics
    makes its own OpenVINO Core and takes no extra settings, so Core.compile_model gets the setting added.
    Call before YOLO(..._openvino_model) is used. Returns True when active."""
    try:
        import openvino as ov
        if getattr(ov.Core, "_nq_quiet", False):
            return True
        orig = ov.Core.compile_model

        def compile_model(self, model, device_name=None, config=None, **kw):
            if str(device_name or "").startswith("GPU"):
                config = {"GPU_QUEUE_THROTTLE": "LOW", **(config or {})}
            return orig(self, model, device_name, config, **kw)
        ov.Core.compile_model, ov.Core._nq_quiet = compile_model, True
        return True
    except Exception:  # noqa: BLE001
        return False


class _CacheLock:
    """Several camera engines share the cache folder: only one compiles (and writes) at a time."""

    def __init__(self, folder):
        self.p = Path(folder) / "compile.lock" if folder else None
        self.mine = False

    def __enter__(self):
        end = time.time() + 90
        while self.p is not None and time.time() < end:
            try:
                self.p.parent.mkdir(parents=True, exist_ok=True)
                os.close(os.open(str(self.p), os.O_CREAT | os.O_EXCL))
                self.mine = True
                break
            except FileExistsError:
                try:
                    if time.time() - self.p.stat().st_mtime > 120:       # left behind by a stopped engine
                        self.p.unlink()
                except OSError:
                    pass
                time.sleep(0.3)
            except PermissionError:                                       # Windows: file is being deleted right now
                time.sleep(0.3)
            except OSError:
                break
        return self

    def __exit__(self, *_):
        if self.mine:
            try:
                self.p.unlink()
            except OSError:
                pass


class Compiled:
    """A compiled model; call it with one input array, returns the list of outputs (copies)."""

    def __init__(self, cm):
        self.cm, self.req, self.lock = cm, cm.create_infer_request(), threading.Lock()
        self.n = len(cm.outputs)

    def __call__(self, x):
        with self.lock:
            self.req.infer({0: np.ascontiguousarray(x, np.float32)})
            return [np.array(self.req.get_output_tensor(i).data, np.float32) for i in range(self.n)]


def _probe(shape, scale):
    """The same made-up picture every time: smooth blobs + noise, like a photo."""
    r = np.random.default_rng(7)
    small = r.random((shape[0], shape[1], 8, 8), np.float32)
    x = np.repeat(np.repeat(small, -(-shape[2] // 8), 2), -(-shape[3] // 8), 3)[:, :, :shape[2], :shape[3]]
    x = 0.85 * x + 0.15 * r.random(shape, np.float32)
    return (x * (scale[1] - scale[0]) + scale[0]).astype(np.float32)


def _agree(a, b):
    for u, v in zip(a, b):
        u, v = u.ravel().astype(np.float64), v.ravel().astype(np.float64)
        if not np.isfinite(u).all():
            return False
        if np.abs(u - v).max() < 0.02:
            continue
        if float(u @ v) / (np.linalg.norm(u) * np.linalg.norm(v) + 1e-12) < 0.999:
            return False
    return True


def compile_gpu(path, shape, scale=(-1.0, 1.0)):
    """Model file -> (Compiled, "GPU"), or (None, "CPU") when it cannot or should not run on the graphics chip.
    shape: fixed input size (the graphics chip compiles per size); scale: value range of the input, for the check."""
    dev, name = gpu()
    if dev is None:
        return None, "CPU"
    try:
        c, cfg = core(), {"PERFORMANCE_HINT": "LATENCY", "GPU_QUEUE_THROTTLE": "LOW"}
        if _S["cache"]:
            cfg["CACHE_DIR"] = _S["cache"]
        with _LOCK, _CacheLock(_S["cache"]):
            m = c.read_model(str(path))
            m.reshape(list(shape))
            run = Compiled(c.compile_model(m, dev, cfg))
            x = _probe(shape, scale)
            got = run(x)
            st = Path(path).stat()
            key = f"{Path(path).name}|{st.st_size}|{shape}|{name}|{_ver(c, dev)}"
            mark = Path(_S["cache"]) / ("ok_" + hashlib.sha1(key.encode()).hexdigest()[:16]) if _S["cache"] else None
            if mark is None or not mark.exists():
                ref = Compiled(c.compile_model(m, "CPU", {"PERFORMANCE_HINT": "LATENCY", "INFERENCE_NUM_THREADS": 2}))
                if not _agree(got, ref(x)):
                    log.warning("%s: the graphics chip gives different answers, staying on the processor", Path(path).name)
                    return None, "CPU"
                if mark is not None:
                    mark.write_text(key, encoding="utf-8")
        return run, "GPU"
    except Exception as ex:  # noqa: BLE001
        log.warning("%s: not on the graphics chip (%s)", Path(path).name, str(ex)[:160])
        return None, "CPU"


def _ver(c, dev):
    try:
        import openvino as ov
        return ov.__version__ + "|" + str(c.get_property(dev, "GPU_UARCH_VERSION"))
    except Exception:  # noqa: BLE001
        return ""


def background(job, name):
    """Run job() in a background thread (model loading); wait() waits for all of them (tests)."""
    if gpu()[0] is None:
        return None
    t = threading.Thread(target=job, daemon=True, name="gpu-" + name)
    _JOBS.append(t)
    t.start()
    return t


def wait(timeout=180):
    end = time.time() + timeout
    for t in list(_JOBS):
        t.join(max(0.0, end - time.time()))
    return not any(t.is_alive() for t in _JOBS)
