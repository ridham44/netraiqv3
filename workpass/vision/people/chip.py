"""Puts a model on the PC's Intel graphics chip, or on the processor when there is none or it calculates wrongly."""
import hashlib
import logging
import threading
from pathlib import Path

import numpy as np

log = logging.getLogger("people")


class Model:
    """A loaded model: call it with one input array, get the first output. An error on the graphics chip moves it to the
    processor for good."""

    def __init__(self, chip, path, shape, scale):
        self.chip, self.path, self.shape, self.lock = chip, Path(path), list(shape), threading.Lock()
        self.on, self._req = "CPU", None
        if chip.gpu:
            try:
                self._req = self._load(chip.gpu)
                if self._right(scale):
                    self.on = "GPU"
            except Exception as e:  # noqa: BLE001
                log.warning("%s: not on the graphics chip (%s)", self.path.name, str(e)[:160])
        if self.on == "CPU":
            self._req = self._load("CPU")

    def _load(self, device):
        m = self.chip.core.read_model(str(self.path))
        m.reshape(self.shape)
        cfg = {"PERFORMANCE_HINT": "LATENCY"}
        if device == "CPU":
            cfg["INFERENCE_NUM_THREADS"] = 2
        else:
            cfg["GPU_QUEUE_THROTTLE"] = "LOW"               # else the driver keeps a processor core at 100 % while it waits
            if self.chip.cache:
                cfg["CACHE_DIR"] = str(self.chip.cache)
        return self.chip.core.compile_model(m, device, cfg).create_infer_request()

    @staticmethod
    def _run(req, x):
        req.infer({0: np.ascontiguousarray(x, np.float32)})
        return np.array(req.get_output_tensor(0).data, np.float32)

    def _right(self, scale):
        """Compares the graphics chip with the processor once per model, driver and version."""
        st = self.path.stat()
        key = f"{self.path.name}|{st.st_size}|{self.shape}|{self.chip.name}|{self.chip.version}"
        mark = self.chip.cache / ("ok_" + hashlib.sha1(key.encode()).hexdigest()[:16]) if self.chip.cache else None
        if mark is not None and mark.exists():
            return True
        r = np.random.default_rng(7)
        s, small = self.shape, r.random((*self.shape[:2], 8, 8), np.float32)
        x = np.repeat(np.repeat(small, -(-s[2] // 8), 2), -(-s[3] // 8), 3)[:, :, :s[2], :s[3]]
        x = (0.85 * x + 0.15 * r.random(s, np.float32)) * (scale[1] - scale[0]) + scale[0]
        a, b = (self._run(q, x).ravel().astype(np.float64) for q in (self._req, self._load("CPU")))
        if not np.isfinite(a).all() or float(a @ b) / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-12) < 0.999:
            log.warning("%s: the graphics chip gives different answers, staying on the processor", self.path.name)
            return False
        if mark is not None:
            mark.write_text(key, encoding="utf-8")
        return True

    def __call__(self, x):
        with self.lock:
            try:
                out = self._run(self._req, x)
                if self.on == "CPU" or np.isfinite(out).all():
                    return out
                raise RuntimeError("not a number")
            except Exception as e:  # noqa: BLE001
                if self.on == "CPU":
                    raise
                log.warning("graphics chip failed (%s): %s on the processor from now on", str(e)[:120], self.path.name)
                self.on, self._req = "CPU", self._load("CPU")
                return self._run(self._req, x)


class Chip:
    def __init__(self, cache=None, gpu=True):
        import openvino as ov
        self.core, self.gpu, self.name, self.version = ov.Core(), None, None, ov.__version__
        self.cache = Path(cache) if cache else None
        if self.cache:
            self.cache.mkdir(parents=True, exist_ok=True)
        for d in self.core.available_devices if gpu else ():
            name = str(self.core.get_property(d, "FULL_DEVICE_NAME"))
            if d.startswith("GPU") and "intel" in name.lower():     # others were slower through OpenVINO than the processor
                self.gpu, self.name = d, name
                break

    def load(self, path, shape, scale=(0.0, 1.0)):
        return Model(self, path, shape, scale)
