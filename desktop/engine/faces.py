"""Faces: one face detector + recogniser, shared by the room's identity list (identity.py) and the staff check
(alerts.py), plus the camera's full-resolution snapshot as a sharper source of faces.

  * detector    YuNet (MIT), 5 landmarks per face
  * recogniser  AuraFace (ArcFace ResNet-100, Apache-2.0, trained on commercially usable data):
                models/face/auraface_glintr100.onnx; SFace (Apache-2.0) when that file is missing
  * quality     only faces that are big enough, sharp and turned towards the camera count for naming someone or for
                calling them unknown: a small, blurred or sideways face says little about who it is
  * snapshot    the AI reads the NVR's small substream (704x576): faces there are 15-30 px, too small to recognise.
                The camera's snapshot address gives the same view at full resolution (1920x1080: faces 50-150 px) in
                well under a second, without decoding a second video stream. It is fetched only while someone in view
                still needs a face check, at most every `every_s` seconds.

Thresholds per recogniser (cosine similarity of the embeddings, -1..1) were set on recorded office footage: same person
(one tracked person, faces seconds apart) vs different people (two people in the same picture). See tests/face_eval.md.
"""
import logging
import threading
import time
import urllib.parse
from pathlib import Path

import cv2
import numpy as np

import accel

log = logging.getLogger("faces")

# same / diff: identity list (a face that agrees / disagrees with a person's earlier faces)
# name / margin: staff check (best staff member, and how far ahead of the next one); unknown: below this = not staff
RECOGNISERS = {
    # name 0.38 / margin 0.08, or 0.30 with a clear lead of 0.12 (name_low / lead): with 0.30 / 0.08 the average of several
    # faces gave 5-13% of strangers a staff name, now 0-1.5%, and the staff keep their names (30 Dec, 120 photos, 30 people)
    "auraface": {"file": "face/auraface_glintr100.onnx", "dim": 512, "same": 0.45, "diff": 0.15, "odd": 0.28, "clear": 0.36, "name": 0.38, "margin": 0.08,
                 "name_low": 0.30, "lead": 0.12, "one": 0.42, "unknown": 0.20},
    "sface": {"file": "face/face_recognition_sface_2021dec.onnx", "dim": 128, "same": 0.40, "diff": 0.20, "name": 0.40, "margin": 0.06, "unknown": 0.30},
}
ARCFACE_5PT = np.array([[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]], np.float32)


class Face:
    """One detected face: box (x, y, w, h), detector score, 5 landmarks (eyes, nose, mouth corners), all in the
    coordinates of the picture it was found in."""
    __slots__ = ("box", "score", "lm", "raw")

    def __init__(self, raw):
        self.raw = np.asarray(raw, np.float32)
        self.box = self.raw[:4]
        self.lm = self.raw[4:14].reshape(5, 2)
        self.score = float(self.raw[14])

    @property
    def size(self):
        return float(self.box[3])

    def shifted(self, dx, dy, scale=1.0):
        r = self.raw.copy()
        r[:14] = r[:14] * scale
        r[[0, 4, 6, 8, 10, 12]] += dx                      # x, y of the box and of the 5 points; not its width / height
        r[[1, 5, 7, 9, 11, 13]] += dy
        return Face(r)


class FaceModel:
    def __init__(self, base, prefer="auraface", min_score=0.7, good_px=48, good_yaw=0.35, good_blur=25.0):
        base = Path(base)
        models = base / "models"
        det = models / "face/face_detection_yunet_2023mar.onnx"
        if not det.exists():
            raise FileNotFoundError(det)
        self.det = cv2.FaceDetectorYN.create(str(det), "", (320, 320), min_score, 0.3, 50)
        # AuraFace: the half-size file (124 MB, weights stored as 16-bit, same faces: 1.0000) or else the full 249 MB one.
        # Run by OpenVINO where the PC has it (4.5x less processor), otherwise by OpenCV (every install has that).
        self.ov, aura = None, None
        if prefer == "auraface":
            aura = next((models / f for f in ("face/auraface_fp16.onnx", RECOGNISERS["auraface"]["file"])
                         if (models / f).exists()), None)
        if aura is not None:
            try:
                import openvino as ov
                self.ov = ov.Core().compile_model(str(aura), "CPU", {"INFERENCE_NUM_THREADS": 2, "PERFORMANCE_HINT": "LATENCY"})
            except Exception:  # noqa: BLE001  no OpenVINO on this PC: OpenCV below
                self.ov = None
        self.kind = "auraface" if aura is not None else "sface"
        spec = RECOGNISERS[self.kind]
        if self.kind == "auraface":
            self.net = None if self.ov is not None else cv2.dnn.readNetFromONNX(str(aura))
        else:
            self.net = cv2.FaceRecognizerSF.create(str(models / spec["file"]), "")
        self.dim = spec["dim"]
        self.same, self.diff = spec["same"], spec["diff"]
        # below this a face does not belong to the same track: with 0.15 nearly half of the faces of somebody next to them
        # were let in, now 2-3 of 100, and 1 of 100 of their own is left out (30 Dec)
        self.odd = spec.get("odd", spec["diff"])
        self.clear = spec.get("clear", self.odd)            # for training photos and the photo of an entry: surely theirs
        self.name_at, self.margin, self.unknown_below = spec["name"], spec["margin"], spec["unknown"]
        self.name_low, self.lead = spec.get("name_low", spec["name"]), spec.get("lead", spec["margin"])
        self.one = spec.get("one")                          # a single good face is enough from this score on (with the lead)
        self.good_px, self.good_yaw, self.good_blur = good_px, good_yaw, good_blur
        # a second detector for walking people (head_face): less strict, because heads look down on stairs
        self.det_head, self.head_lock = cv2.FaceDetectorYN.create(str(det), "", (320, 320), 0.55, 0.3, 10), threading.Lock()
        self.lock = threading.Lock()                        # OpenCV nets are not safe to share between threads
        self.det_lock = threading.Lock()                    # finding faces does not wait for recognising one
        # graphics chip (accel.py): everything above stays loaded until the GPU version is ready and checked
        self.gpu = None
        self._rec_file = aura if aura is not None else models / spec["file"]
        accel.background(self._load_gpu, "faces")

    def _load_gpu(self):
        run, dev = accel.compile_gpu(self._rec_file, (1, 3, 112, 112),
                                     scale=(-1.0, 1.0) if self.kind == "auraface" else (0.0, 255.0))
        if dev == "GPU":
            with self.lock:
                self.gpu = run
                if self.kind == "auraface":                 # SFace keeps its OpenCV net: it also aligns the faces
                    self.ov = self.net = None
        log.info("[ok]  face models: recogniser on the %s, detector on the %s", self.device, self.det_device)

    @property
    def device(self):
        """Where faces are recognised now: "GPU" or "CPU"."""
        return "GPU" if self.gpu is not None else "CPU"

    @property
    def det_device(self):
        """YuNet stays on the processor: on the graphics chip the boxes and eye / mouth points moved a little, enough
        to change who a small face looks like (29 Dec, 354 faces: same-face score 0.95 on average, 0.19 at worst)."""
        return "CPU"

    def _cpu_auraface(self, blob):
        if self.ov is None and self.net is None:            # the graphics chip failed after the change-over
            c = accel.core()
            if c is not None:
                self.ov = c.compile_model(str(self._rec_file), "CPU", {"INFERENCE_NUM_THREADS": 2, "PERFORMANCE_HINT": "LATENCY"})
            else:
                self.net = cv2.dnn.readNetFromONNX(str(self._rec_file))
        if self.ov is not None:
            return np.asarray(self.ov(blob)[0]).ravel()
        self.net.setInput(blob)
        return self.net.forward().ravel()

    def _vector(self, al):
        """Aligned 112x112 face -> raw embedding, on the graphics chip when it is ready."""
        if self.kind == "auraface":
            blob = cv2.dnn.blobFromImage(al, 1 / 127.5, (112, 112), (127.5, 127.5, 127.5), swapRB=True)
        elif self.gpu is not None:
            blob = cv2.dnn.blobFromImage(al, 1.0, (112, 112), (0, 0, 0), swapRB=True)      # what SFace's feature() does
        if self.gpu is not None:
            try:
                e = self.gpu(blob)[0].ravel()
                if np.isfinite(e).all():
                    return e
                raise RuntimeError("not a number")
            except Exception as ex:  # noqa: BLE001
                log.warning("graphics chip failed (%s): faces recognised on the processor again", str(ex)[:120])
                self.gpu = None
        return self._cpu_auraface(blob) if self.kind == "auraface" else self.net.feature(al).ravel()

    # ---------------------------------------------------------------- detection
    def detect(self, img, min_px=0):
        """All faces in a picture (small pictures are enlarged first so YuNet sees small faces)."""
        if img is None or img.size == 0:
            return []
        h, w = img.shape[:2]
        s = 160.0 / max(h, w) if max(h, w) < 160 else 1.0
        im = cv2.resize(img, (int(w * s), int(h * s)), interpolation=cv2.INTER_CUBIC) if s != 1.0 else img
        with self.det_lock:
            self.det.setInputSize((im.shape[1], im.shape[0]))
            _, f = self.det.detect(im)
        if f is None:
            return []
        out = [Face(r).shifted(0, 0, 1.0 / s) if s != 1.0 else Face(r) for r in f]
        return [x for x in out if x.size >= min_px]

    def best_in(self, crop, min_px=0):
        """The face of the person in a person / head crop: the biggest confident face, or None."""
        fs = self.detect(crop, min_px)
        return max(fs, key=lambda f: f.score * f.box[2] * f.box[3]) if fs else None

    HEAD_TURNS = (0, -25, 25)                               # degrees: heads lean in the corners of a wide camera picture

    def head_face(self, img, head, others=(), min_px=26):
        """The face of ONE walking person, or None. head: (x, y, size) of their head in img, others: the same for the
        people around them. Looked for only around their own head, enlarged, and also turned a little: heads bent down on
        stairs or leaning in the picture are missed otherwise. A face closer to somebody else's head is never taken."""
        cx, cy, hs = head
        H, W = img.shape[:2]
        r = 1.4 * hs
        x1, y1, x2, y2 = int(max(0, cx - r)), int(max(0, cy - r)), int(min(W, cx + r)), int(min(H, cy + r))
        if x2 - x1 < 20 or y2 - y1 < 20:
            return None
        crop = img[y1:y2, x1:x2]
        k = min(4.0, 320.0 / max(crop.shape[:2]))
        im = cv2.resize(crop, None, fx=k, fy=k, interpolation=cv2.INTER_CUBIC if k > 1 else cv2.INTER_AREA)
        h, w = im.shape[:2]
        best, bq = None, 0.0
        for turn in self.HEAD_TURNS:
            if turn and best is not None and best.score >= 0.85:
                break
            M = cv2.getRotationMatrix2D((w / 2, h / 2), turn, 1.0) if turn else None
            pic = im if M is None else cv2.warpAffine(im, M, (w, h), borderMode=cv2.BORDER_REPLICATE)
            with self.head_lock:
                self.det_head.setInputSize((w, h))
                _, found = self.det_head.detect(pic)
            for q in found if found is not None else ():
                q = np.array(q, np.float32)
                if M is not None:                           # back to the picture as it is (the box keeps its size)
                    back = cv2.invertAffineTransform(M)
                    c = back @ np.array([q[0] + q[2] / 2, q[1] + q[3] / 2, 1.0])
                    q[0], q[1] = c[0] - q[2] / 2, c[1] - q[3] / 2
                    q[4:14] = (np.c_[q[4:14].reshape(5, 2), np.ones(5)] @ back.T).ravel()
                f = Face(q).shifted(x1, y1, 1.0 / k)
                if f.size < min_px:
                    continue
                fx, fy = float(f.box[0] + f.box[2] / 2), float(f.box[1] + f.box[3] / 2)
                own = ((fx - cx) ** 2 + (fy - cy) ** 2) ** 0.5 / hs
                if own > 0.5 or any(((fx - ox) ** 2 + (fy - oy) ** 2) ** 0.5 / max(os_, 1.0) < own + 0.15 for ox, oy, os_ in others):
                    continue
                score = f.score * min(1.0, f.size / 48.0) * (1.0 - 0.3 * own) - (0.03 if turn else 0.0)
                if score > bq:
                    best, bq = f, score
        return best

    def weight(self, good, info):
        """How much one face counts for a name: 1 = big, sharp, turned to the camera; 0.4 = seen well enough to add to
        others (smaller, head bent down or turned); 0 = says too little about who it is."""
        if good:
            return 1.0
        side = info["yaw"] <= 0.6 or (info["yaw"] <= 1.5 and info["det"] >= 0.8 and info["px"] >= 48)      # seen from the side
        return 0.4 if info["det"] >= 0.7 and info["px"] >= 32 and side and info["blur"] >= 15 else 0.0

    # ---------------------------------------------------------------- recognition
    def _aligned(self, img, face):
        if self.kind == "auraface":
            M, _ = cv2.estimateAffinePartial2D(face.lm.astype(np.float32), ARCFACE_5PT, method=cv2.LMEDS)
            if M is None:
                return None
            return cv2.warpAffine(img, M, (112, 112), borderValue=0)
        return self.net.alignCrop(img, face.raw)

    def embed(self, img, face, aligned=None):
        """Unit-length embedding of a face, or None."""
        with self.lock:
            al = aligned if aligned is not None else self._aligned(img, face)
            if al is None:
                return None
            e = self._vector(al)
        n = float(np.linalg.norm(e))
        return (e / n).astype(np.float32) if n > 0 else None

    def quality(self, img, face, scale=1.0):
        """(good, info): good = big, sharp and frontal enough to say who it is; info for logs and face photos.
        scale: below 1 when the picture was enlarged (sub-stream): the face counts with its real size."""
        re, le, no = face.lm[0], face.lm[1], face.lm[2]
        eye = float(np.linalg.norm(le - re)) + 1e-6
        yaw = abs(float(no[0] - (re[0] + le[0]) / 2)) / eye                 # 0 = looking at the camera
        x, y, w, h = [int(v) for v in face.box]
        patch = img[max(0, y):max(0, y) + max(1, h), max(0, x):max(0, x) + max(1, w)]
        blur = float(cv2.Laplacian(cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var()) if patch.size else 0.0
        good = face.size * scale >= self.good_px and yaw <= self.good_yaw and blur >= self.good_blur and face.score >= 0.8
        return good, {"px": round(face.size * scale), "yaw": round(yaw, 2), "blur": round(blur), "det": round(face.score, 2)}

    def usable(self, vec):
        return vec is not None and len(vec) == self.dim

    @staticmethod
    def template(vecs, weights=None):
        """Mean of several embeddings of one person, unit length: steadier than any single face."""
        m = np.average(np.stack(vecs), axis=0, weights=weights)
        return m / (np.linalg.norm(m) + 1e-9)

    def face_crop(self, img, face, pad=0.6, size=160):
        """A square photo of the face (with some hair / chin around it) for the website's face photos."""
        x, y, w, h = face.box
        c, s = (x + w / 2, y + h / 2), max(w, h) * (1 + pad)
        x1, y1 = int(max(0, c[0] - s / 2)), int(max(0, c[1] - s / 2))
        x2, y2 = int(min(img.shape[1], c[0] + s / 2)), int(min(img.shape[0], c[1] + s / 2))
        crop = img[y1:y2, x1:x2]
        return cv2.resize(crop, (size, size), interpolation=cv2.INTER_AREA) if crop.size else None


def match_heads(faces, heads, sx=1.0, sy=1.0):
    """Which face belongs to whom, for faces found in a full-resolution snapshot. The snapshot was taken a moment before or
    after the analysed pictures and people walk on, so the heads of the last seconds are tried and the moment where they fit
    the faces best is used, for everybody together: people side by side do not get each other's face.
    faces: centres (x, y) in snapshot pixels; heads: [(time, {pid: (x, y, size)})] in the analysed picture; sx, sy: snapshot
    size / analysed size. Returns ({pid: number of the face}, heads of that moment or None)."""
    best, best_score, best_heads = {}, 0.0, None
    for _, hs in heads:
        d = sorted((((fx / sx - x) ** 2 + (fy / sy - y) ** 2) ** 0.5 / max(s, 1.0), i, pid)
                   for i, (fx, fy) in enumerate(faces) for pid, (x, y, s) in hs.items())
        got, used, score = {}, set(), 0.0
        for dist, i, pid in d:
            if dist > 0.9:
                break
            if i in used or pid in got:
                continue
            # as close to another person's head or another face as near: no guessing
            if any((j == i) != (q == pid) and e < dist + 0.2 for e, j, q in d):
                used.add(i)
                continue
            got[pid] = i
            used.add(i)
            score += 1.0 - 0.7 * dist
        if score > best_score:
            best, best_score, best_heads = got, score, hs
    return best, best_heads


class Snapshots:
    """The camera's full-resolution picture from its snapshot address (NVR / IP camera, HTTP digest or basic login),
    fetched in the background on request. latest() -> (picture, time it was asked for) or (None, 0)."""

    def __init__(self, url, user="", password_file=None, every_s=2.0, timeout_s=4.0):
        import requests                                     # comes with ultralytics
        self.requests = requests
        self.url, self.user, self.every_s, self.timeout_s = url, user or "", every_s, timeout_s
        self.password_file = Path(password_file) if password_file else None
        self.img, self.t, self.asked, self.busy = None, 0.0, 0.0, False
        self.fails, self.ok, self.disabled = 0, 0, False
        self.refused, self.pause_until = 0, 0.0           # login refused: wait long, never hammer the recorder
        self.cv = threading.Condition()
        threading.Thread(target=self._run, daemon=True, name="snapshots").start()

    def _auth(self):
        pw = self.password_file.read_text(encoding="utf-8").strip() if self.password_file and self.password_file.exists() else ""
        if not self.user:
            return None
        from requests.auth import HTTPDigestAuth
        return HTTPDigestAuth(self.user, pw)

    def _fetch(self):
        url = self.url
        if "{password}" in url and self.password_file and self.password_file.exists():
            url = url.replace("{password}", urllib.parse.quote(self.password_file.read_text(encoding="utf-8").strip(), safe=""))
        auth = self._auth()
        r = self.requests.get(url, auth=auth, timeout=self.timeout_s, verify=False, allow_redirects=False)
        if r.status_code in (301, 302, 307, 308) and r.headers.get("location"):    # e.g. NVR: http -> https
            r = self.requests.get(r.headers["location"], auth=auth, timeout=self.timeout_s, verify=False)
        challenge = r.headers.get("www-authenticate", "").lower()
        if r.status_code == 401 and auth is not None and "basic" in challenge and "digest" not in challenge:
            # a camera that only offers a basic login (one try: every failed login counts towards a lock-out)
            r = self.requests.get(r.url, auth=(self.user, self.password_file.read_text(encoding="utf-8").strip()),
                                  timeout=self.timeout_s, verify=False)
        if r.status_code in (401, 403):
            raise PermissionError(f"login refused (HTTP {r.status_code})")
        r.raise_for_status()
        img = cv2.imdecode(np.frombuffer(r.content, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError("not a picture")
        return img

    def request(self):
        """Ask for a fresh picture (ignored while one is on its way or one was asked for less than every_s ago)."""
        if self.disabled:
            return
        with self.cv:
            now = time.time()
            if self.busy or now - self.asked < self.every_s or now < self.pause_until:
                return
            self.asked, self.busy = now, True
            self.cv.notify()

    def _run(self):
        try:
            import urllib3
            urllib3.disable_warnings()                      # NVRs use their own (self-signed) https certificate
        except Exception:
            pass
        while True:
            with self.cv:
                while not self.busy:
                    self.cv.wait()
                asked = self.asked
            try:
                img = self._fetch()
                with self.cv:
                    self.img, self.t = img, asked
                self.ok += 1
                if self.ok == 1:
                    log.info("[ok]  full-resolution snapshots for faces: %dx%d", img.shape[1], img.shape[0])
                self.fails = self.refused = 0
            except PermissionError as e:
                # NVRs lock the account (for every app using it, the video too) after a few failed logins: after a
                # refused login wait 15 minutes, and after 3 refusals in a row stop asking until the AI restarts
                self.refused += 1
                self.pause_until = time.time() + 900
                log.warning("face snapshot: %s; next try in 15 minutes (%d/3)", e, self.refused)
                if self.refused >= 3:
                    self.disabled = True
                    log.warning("face snapshots switched off: the recorder refuses the login; faces come from the video")
            except Exception as e:
                self.fails += 1
                # a slow answer (the NVR takes ~2 s for 1920x1080; longer on a busy PC) is retried soon; an address
                # that does not answer at all waits longer and longer (10 s .. 5 min)
                slow = isinstance(e, self.requests.exceptions.Timeout) and self.ok > 0
                self.pause_until = time.time() + (min(30, 5 * 2 ** min(self.fails, 6)) if slow else min(300, 5 * 2 ** min(self.fails, 6)))
                if self.fails <= 3 or self.fails % 10 == 0:
                    log.warning("face snapshot failed (%s): %s", self.fails, str(e)[:120])
                if self.fails >= 30 and self.ok == 0:
                    self.disabled = True
                    log.warning("face snapshots switched off: the snapshot address never worked; faces come from the video")
            finally:
                with self.cv:
                    self.busy = False

    def latest(self, since=0.0):
        with self.cv:
            return (self.img, self.t) if self.img is not None and self.t > since else (None, 0.0)
