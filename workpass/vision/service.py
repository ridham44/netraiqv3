"""The vision service: one process for all cameras, started by the core service (core/src/vision.ts).

Both sides talk in lines of JSON, over stdin and stdout, so there is no open port, and no password on a command line, in a
file or in a log. Logs go to stderr.

From the core:   {"start": {"models", "photos", "cache", "gpu"}} first, then {"set": {"cameras", "staff"}} at every change,
                 {"view": [camera ids]} (live pictures wanted), {"still": n, "camera": id}, {"stop": true}
To the core:     {"ready"}, {"entry"}, {"faces"}, {"health"}, {"live": id, "jpeg"}, {"still": n, "jpeg"}"""
import base64
import json
import logging
import os
import queue
import re
import sys
import threading
import time
from pathlib import Path

os.environ.setdefault("OPENCV_LOG_LEVEL", "OFF")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")                # its threads reserve hundreds of MB and are not needed

import cv2  # noqa: E402

from capture.camera import Camera, Cameras  # noqa: E402
from people import photos  # noqa: E402
from people.scene import Scene, look_for_faces  # noqa: E402

log = logging.getLogger("service")
FPS, LIVE_EVERY, KEEP = 10.0, 0.12, 15.0         # pictures a second; live pictures; seconds a camera stays open after use


def keep_awake(on):
    """While cameras are watched Windows must not go to sleep by itself: nobody would be counted. (The screen may.)"""
    if os.name == "nt":
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000001 if on else 0x80000000)


class Quiet:
    """Nobody in view and nothing moves: no need to look for people, except once a second."""

    def __init__(self, idle_after=10.0, every=1.0, shade=25, share=0.003):
        self.idle_after, self.every, self.shade, self.share = idle_after, every, shade, share
        self.small, self.looked, self.busy = None, 0.0, 0.0

    def skip(self, frame, now):
        if now - self.busy < self.idle_after:
            self.small = None
            return False
        g = cv2.GaussianBlur(cv2.cvtColor(cv2.resize(frame, (160, 128), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY), (5, 5), 0)
        moved = self.small is None or float((cv2.absdiff(g, self.small) > self.shade).mean()) >= self.share
        self.small = g
        return not moved and now - self.looked < self.every

    def looked_at(self, people, now):
        self.looked = now
        if people:
            self.busy = now


class Place:
    """One camera: its scene, and what is going on around it."""

    def __init__(self, cfg, gallery, out):
        self.cfg, self.ai = cfg, bool(cfg.get("ai"))
        self.scene = Scene(cfg["id"], cfg.get("lines"), cfg.get("door"), gallery, out) if self.ai else None
        self.quiet, self.size, self.last = Quiet(), (1920, 1080), None
        self.at = self.live = 0.0                # last picture taken over, last live picture sent
        self.answers, self.asking, self.rest = [], False, 0.0


class Out:
    """Saves the photos and tells the core. Track numbers are made unique over restarts: the core compares them."""

    def __init__(self, folder, say):
        self.folder, self.say, self.base = Path(folder), say, int(time.time()) % 10 ** 8 * 10 ** 7

    @staticmethod
    def _when(t):
        return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(t))

    def _write(self, rel, data):
        f = self.folder / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data)
        return rel

    def entry(self, camera, e):
        pid, at, who = re.sub(r"[^\w.-]", "_", f"{camera}-{e.id}"), self._when(e.at), e.p.face
        rec = {"id": pid, "camera_id": camera, "at": at, "dir": e.way, "line": e.line, "track": self.base + e.p.number, "staff_id": who.staff,
               "score": who.score if who.staff else None}
        try:
            if e.photo:
                small, full = photos.jpgs(e.photo)
                day = f"passes/{at[:10].replace('-', '')}/{pid}"
                rec["photo"], rec["scene"] = self._write(f"{day}.jpg", small), self._write(f"{day}_f.jpg", full)
        except OSError as x:                                      # disk full: the count is more important than its photo
            log.error("photo not saved: %s", x)
        self.say(entry=rec)

    def faces(self, camera, r):
        name = lambda n: f"faces/{r['id']}-{n}.jpg"
        try:
            for x in r["fresh"]:
                self._write(name(x["n"]).replace(".jpg", "_f.jpg"), x["scene"])
                self._write(name(x["n"]), x["face"])
        except OSError as x:
            log.error("face photo not saved: %s", x)
            return False
        self.say(faces={"id": r["id"], "camera_id": camera, "at": self._when(r["at"]), "track": self.base + r["track"], "photos": [name(n) for n in r["photos"]],
                        "vec": [round(float(v), 4) for v in r["vec"]], "model": r["model"], "staff_id": r["staff_id"], "name": r["name"],
                        "score": r["score"], "margin": r["margin"], "seen": r["seen"]})
        return True


class Service:
    """finder, faces, gallery: the models; say(**message): to the core; open: how a camera is opened (tests use their own)."""

    def __init__(self, finder, faces, gallery, folder, say, gpu=True, open=None):  # noqa: A002
        self.finder, self.faces, self.gallery, self.say, self.gpu = finder, faces, gallery, say, gpu
        self.out, self.cameras, self.places, self.lock = Out(folder, say), Cameras(), {}, threading.RLock()
        self.open = open or (lambda c: Camera(c["id"], c["url"], c.get("sub"), fps=c.get("fps") or FPS, gpu=gpu))
        self.viewed, self.stills, self.used, self.stopping = set(), [], {}, False
        self.jobs, self.worker = queue.Queue(), threading.Thread(target=self._face_work, daemon=True, name="faces")
        self.worker.start()

    # ---- from the core
    def set(self, cameras, staff=None):
        with self.lock:
            if staff is not None:
                self.gallery.set(staff)
            new = {c["id"]: c for c in cameras}
            for i in [i for i in self.places if i not in new]:
                self._finish(self.places.pop(i))
                self.cameras.remove(i)
            for i, c in new.items():
                old = self.places.get(i)
                if old and old.cfg == c:
                    continue
                address = lambda x: (x["url"], x.get("sub"), x.get("fps"))
                if old and address(old.cfg) != address(c):        # only then is the connection closed
                    self.cameras.remove(i)
                if old and old.ai and c.get("ai") and all(old.cfg.get(k) == c.get(k) for k in ("lines", "door")):
                    old.cfg = c                                   # the people in view stay known
                    continue
                if old:
                    self._finish(old)
                self.places[i] = Place(c, self.gallery, self.out)

    def view(self, ids):
        self.viewed = set(ids)

    def still(self, number, camera):
        with self.lock:
            self.stills.append((number, camera, time.monotonic()))

    def health(self):
        return [c.health() for c in list(self.cameras.all.values())]

    def _finish(self, place):
        if place.scene:
            place.scene.finish()

    # ---- pictures
    def _open_close(self, m):
        """AI cameras are always open, the others only while somebody looks at them."""
        asked = {c for _, c, _ in self.stills}
        for i, p in self.places.items():
            if p.ai or i in self.viewed or i in asked:
                self.used[i] = m
                if i not in self.cameras.all and p.cfg.get("url"):
                    self.cameras.put(self.open(p.cfg))
            elif i in self.cameras.all and m - self.used.get(i, 0) > KEEP:
                self.cameras.remove(i)
        for s in [s for s in self.stills if m - s[2] > 20 or s[1] not in self.places]:
            self.stills.remove(s)
            self.say(still=s[0], jpeg=None)

    def step(self):
        """Every camera with a new picture once, the one waiting longest first. False when there was nothing to do."""
        with self.lock:
            self._open_close(time.monotonic())
            did = False
            for p in sorted(self.places.values(), key=lambda p: p.at):
                cam = self.cameras.all.get(p.cfg["id"])
                pic = cam.picture() if cam else None
                if pic is not None:
                    did, p.at = True, time.monotonic()
                    try:
                        self._picture(p, pic)
                    except Exception:  # noqa: BLE001
                        log.exception("camera %s", p.cfg["id"])    # one bad picture must not stop the others
                elif p.scene and time.monotonic() - p.at > 1:
                    p.scene.wait(time.time())
            return did

    def _picture(self, p, pic):
        frame, scale, coarse = pic.frame, 1.0, pic.stream == "sub"
        if coarse:                                                # the small stream is often squeezed: give it the shape of main
            scale = min(1.0, frame.shape[0] / p.size[1])
            frame = cv2.resize(frame, p.size, interpolation=cv2.INTER_LINEAR)
        else:
            p.size = frame.shape[1], frame.shape[0]
        if p.scene:
            self._analyse(p, frame, pic.at, scale, coarse)
        self._show(p, frame)

    def _analyse(self, p, frame, now, scale, coarse):
        s = p.scene
        if now < s.now - 5:                                       # the clock of this PC was set back
            s.finish()
            s = p.scene = Scene(p.cfg["id"], p.cfg.get("lines"), p.cfg.get("door"), self.gallery, self.out)
            p.quiet = Quiet()
        now = max(now, s.now + 0.001)
        if p.quiet.skip(frame, now):
            s.wait(now)
            return
        s.step(frame, self.finder(frame), now, scale, coarse)
        p.quiet.looked_at(len(s.here), now)
        while p.answers:
            a = p.answers.pop(0)
            if a[0] is s:
                s.face_found(a[1])
        if not p.asking and now >= p.rest:
            jobs = s.face_jobs()
            if jobs:
                p.asking = True
                self.jobs.put((p, s, (frame, jobs, now, scale, coarse)))

    def _face_work(self):
        """Slow work aside: counting never waits for a face."""
        while True:
            p, scene, job = self.jobs.get()
            if p is None:
                return
            t = time.time()
            try:
                for a in look_for_faces(self.faces, *job):
                    p.answers.append((scene, a))
            except Exception:  # noqa: BLE001
                log.exception("face check")
            p.rest = time.time() + min(1.0, (time.time() - t) / 2)        # leaves a slow PC time for the counting
            p.asking = False

    def _show(self, p, frame):
        i = p.cfg["id"]
        for s in [s for s in self.stills if s[1] == i]:
            self.stills.remove(s)
            self.say(still=s[0], jpeg=base64.b64encode(photos.scene_jpg(frame)).decode())
        if i in self.viewed and time.monotonic() - p.live >= LIVE_EVERY:
            p.live = time.monotonic()
            self.say(live=i, jpeg=base64.b64encode(photos.scene_jpg(frame, 960, 70)).decode())

    def run(self):
        told, last, awake = 0.0, None, False
        while not self.stopping:
            if not self.step():
                time.sleep(0.008)
            if time.monotonic() - told >= 1:
                told, now = time.monotonic(), self.health()
                if awake != any(p.ai for p in list(self.places.values())):
                    awake = not awake
                    keep_awake(awake)
                facts = [{k: v for k, v in h.items() if k != "last_picture"} for h in now]
                if facts != last or int(told) % 5 == 0:           # at once when something changed, else every 5 s
                    last = facts
                    self.say(health=now)
        with self.lock:
            for p in self.places.values():
                self._finish(p)
            self.cameras.close()
        self.jobs.put((None, None, None))


def main():
    from people.chip import Chip
    from people.faces import FaceModel
    from people.finder import Finder
    from people.names import Gallery

    logging.basicConfig(level=logging.INFO, stream=sys.stderr, format="%(asctime)s %(levelname).1s %(name)s: %(message)s")
    wire, lock = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n"), threading.Lock()
    os.dup2(2, 1)                                                 # whatever a library prints must not end up between our lines

    def say(**message):
        with lock:
            try:
                wire.write(json.dumps(message, separators=(",", ":")) + "\n")
                wire.flush()
            except OSError:
                pass

    lines = iter(sys.stdin.buffer.readline, b"")
    cfg = json.loads(next(lines))["start"]
    models, t = Path(cfg["models"]), time.time()
    chip = Chip(cfg.get("cache"), cfg.get("gpu", True))
    finder = Finder(chip, models / "yolo11n-pose_openvino_model" / "yolo11n-pose.xml")
    faces = FaceModel(chip, models / "face")
    s = Service(finder, faces, Gallery(faces, Path(cfg["cache"]) / "staff-faces.json"), cfg["photos"], say, cfg.get("gpu", True))
    log.info("ready in %.1f s: people on %s, faces on %s", time.time() - t, finder.model.on, faces.on)
    say(ready={"people": finder.model.on, "faces": faces.on, "chip": chip.name})

    def listen():
        for line in lines:
            try:
                m = json.loads(line)
                if "set" in m:
                    s.set(**m["set"])
                elif "view" in m:
                    s.view(m["view"])
                elif "still" in m:
                    s.still(m["still"], m["camera"])
                elif "stop" in m:
                    break
            except Exception as x:  # noqa: BLE001
                log.error("message not understood: %s", type(x).__name__)     # the text could hold an address with a password
        s.stopping = True                                         # also when the core ended

    threading.Thread(target=listen, daemon=True, name="core").start()
    s.run()
    wire.flush()
    os._exit(0)


if __name__ == "__main__":
    main()
