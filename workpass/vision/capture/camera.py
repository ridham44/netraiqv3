"""All cameras of this PC: keeps each one on the best stream and hands out the newest pictures."""
import logging
import threading
import time
from collections import deque
from dataclasses import dataclass

import numpy as np

from .policy import Policy, sub_address
from .process import Connection

log = logging.getLogger("video")


@dataclass
class Picture:
    number: int                                  # grows by one or more; never goes back, also not when the stream changes
    at: float                                    # wall time
    stream: str                                  # main | sub
    frame: np.ndarray


class Camera:
    def __init__(self, cam_id, url, sub_url=None, fps=10.0, gpu=True, sub_after=40.0, size=(1920, 1080), connect=Connection):
        self.id, self._url, self.every = cam_id, {"main": url, "sub": sub_url or sub_address(url)}, 1.0 / fps
        self.size, self.connect, self.lock = size, connect, threading.Lock()
        self.events = deque(maxlen=200)          # for the health page
        self._from, self._read, self._given = None, 0, 0
        self.last_at = 0.0
        self.policy = Policy(self._open, self._tell, time.monotonic(), has_sub=bool(self._url["sub"]), gpu=gpu,
                             sub_after=sub_after)

    def _open(self, kind, gpu):
        return self.connect(self._url[kind], kind, gpu, *self.size)

    def _tell(self, what, **facts):
        self.events.append({"at": time.time(), "what": what, **facts})
        log.info("camera %s: %s %s", self.id, what, " ".join(f"{k}={v:.0f}" if isinstance(v, float) else f"{k}={v}"
                                                             for k, v in facts.items()))

    def step(self, m):
        with self.lock:
            self.policy.step(m)
            if self.policy.use is not None:
                self.policy.use.want(self.every)

    def picture(self):
        """The newest picture not handed out yet, or None."""
        with self.lock:
            c = self.policy.use
            if c is None:
                return None
            if c is not self._from:
                self._from, self._read = c, 0
            got = c.read(self._read)
            if got is None:
                return None
            self._given += got[0] - self._read if self._read else 1
            self._read, self.last_at = got[0], got[1]
            return Picture(self._given, got[1], c.kind, got[2])

    def health(self):
        with self.lock:
            p = self.policy
            return {"id": self.id, "stream": p.use.kind if p.use else None, "graphics_card": bool(p.use and p.use.on_gpu),
                    "last_picture": self.last_at or None, "error": p.error, "events": list(self.events)}

    def close(self):
        with self.lock:
            for c in (self.policy.use, self.policy.main, self.policy.sub):
                if c is not None:
                    c.stop()


class Cameras:
    """One thread looks after every camera. Starting, changing or removing one never touches the others."""

    def __init__(self):
        self.all, self._stop = {}, threading.Event()
        self.thread = threading.Thread(target=self._run, daemon=True, name="cameras")
        self.thread.start()

    def _run(self):
        while not self._stop.wait(0.1):
            for c in list(self.all.values()):
                try:
                    c.step(time.monotonic())
                except Exception:  # noqa: BLE001
                    log.exception("camera %s", c.id)

    def put(self, camera):
        old = self.all.pop(camera.id, None)
        if old is not None:
            old.close()
        self.all[camera.id] = camera

    def remove(self, cam_id):
        c = self.all.pop(cam_id, None)
        if c is not None:
            c.close()

    def close(self):
        self._stop.set()
        self.thread.join(5)
        for cam_id in list(self.all):
            self.remove(cam_id)
