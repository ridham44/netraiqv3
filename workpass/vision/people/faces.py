"""Finds a face, judges how good it is and turns it into numbers that can be compared (YuNet and AuraFace)."""
import threading
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

KIND = "auraface"
PLACES = np.array([[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]], np.float32)
GOOD_PX, GOOD_TURN, GOOD_SHARP = 48, 0.35, 25.0


@dataclass
class Face:
    box: np.ndarray                              # x, y, width, height in the picture
    marks: np.ndarray                            # 5 x 2: eyes, nose, corners of the mouth
    score: float

    @classmethod
    def of(cls, raw, k=1.0, dx=0.0, dy=0.0):
        r, move = np.asarray(raw, np.float32), np.array([dx, dy], np.float32)
        return cls(np.r_[r[:2] / k + move, r[2:4] / k], r[4:14].reshape(5, 2) / k + move, float(r[14]))

    @property
    def size(self):
        return float(self.box[3])


def quality(frame, face, scale=1.0):
    """(weight, facts). weight: 1 = big, sharp, turned to the camera; 0.4 = good enough to add to others; 0 = says too
    little. scale: below 1 when the picture was enlarged, so that the face counts with its real size."""
    a, b, nose = face.marks[:3]
    turn = abs(float(nose[0] - (a[0] + b[0]) / 2)) / (float(np.linalg.norm(b - a)) + 1e-6)
    x, y, w, h = [int(v) for v in face.box]
    patch = frame[max(0, y):max(0, y) + max(1, h), max(0, x):max(0, x) + max(1, w)]
    sharp = float(cv2.Laplacian(cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var()) if patch.size else 0.0
    px, facts = face.size * scale, {"px": round(face.size * scale), "turn": round(turn, 2), "sharp": round(sharp), "sure": round(face.score, 2)}
    if px >= GOOD_PX and turn <= GOOD_TURN and sharp >= GOOD_SHARP and face.score >= 0.8:
        return 1.0, facts
    f, side = facts, facts["turn"] <= 0.6 or (facts["turn"] <= 1.5 and facts["sure"] >= 0.8 and facts["px"] >= 48)
    return (0.4 if f["sure"] >= 0.7 and f["px"] >= 32 and side and f["sharp"] >= 15 else 0.0), facts


def crop(frame, face, pad=0.6, size=160):
    """A square photo of the face with some hair and chin around it."""
    x, y, w, h = face.box
    cx, cy, s = x + w / 2, y + h / 2, max(w, h) * (1 + pad)
    part = frame[int(max(0, cy - s / 2)):int(min(frame.shape[0], cy + s / 2)), int(max(0, cx - s / 2)):int(min(frame.shape[1], cx + s / 2))]
    return cv2.resize(part, (size, size), interpolation=cv2.INTER_AREA) if part.size else None


class FaceModel:
    def __init__(self, chip, folder):
        folder = Path(folder)
        yunet = str(folder / "face_detection_yunet_2023mar.onnx")
        # YuNet stays on the processor: on the graphics chip its points moved enough to change who a small face looks like
        self._photo = cv2.FaceDetectorYN.create(yunet, "", (320, 320), 0.7, 0.3, 50)
        self._head = cv2.FaceDetectorYN.create(yunet, "", (320, 320), 0.55, 0.3, 10)      # less strict: heads look down on stairs
        self._lock, self._net = threading.Lock(), chip.load(folder / "auraface_fp16.onnx", (1, 3, 112, 112), (-1.0, 1.0))

    on = property(lambda s: s._net.on)

    def _detect(self, net, pic):
        with self._lock:
            net.setInputSize((pic.shape[1], pic.shape[0]))
            found = net.detect(pic)[1]
        return found if found is not None else ()

    def in_photo(self, img, min_px=16):
        """The biggest clear face of a staff photo, or None."""
        k = max(1.0, 160.0 / max(img.shape[:2]))
        pic = cv2.resize(img, (int(img.shape[1] * k), int(img.shape[0] * k)), interpolation=cv2.INTER_CUBIC) if k > 1 else img
        faces = [f for f in (Face.of(r, k) for r in self._detect(self._photo, pic)) if f.size >= min_px]
        return max(faces, key=lambda f: f.score * f.box[2] * f.box[3], default=None)

    def of_head(self, frame, head, others=(), min_px=26):
        """The face of ONE walking person, or None. head: (x, y, size); others: the heads of the people around them. Only
        their own head is looked at, enlarged and also turned a little, because heads bend down on stairs and lean at the
        edge of a wide picture. A face nearer to somebody else's head is never taken."""
        cx, cy, hs = head
        H, W = frame.shape[:2]
        r = 1.4 * hs
        x1, y1, x2, y2 = int(max(0, cx - r)), int(max(0, cy - r)), int(min(W, cx + r)), int(min(H, cy + r))
        if x2 - x1 < 20 or y2 - y1 < 20:
            return None
        k = min(4.0, 320.0 / max(x2 - x1, y2 - y1))
        im = cv2.resize(frame[y1:y2, x1:x2], None, fx=k, fy=k, interpolation=cv2.INTER_CUBIC if k > 1 else cv2.INTER_AREA)
        h, w = im.shape[:2]
        best, points = None, 0.0
        for turn in (0, -25, 25):
            if turn and best is not None and best.score >= 0.85:
                break
            m = cv2.getRotationMatrix2D((w / 2, h / 2), turn, 1.0) if turn else None
            pic = im if m is None else cv2.warpAffine(im, m, (w, h), borderMode=cv2.BORDER_REPLICATE)
            for q in self._detect(self._head, pic):
                q = np.array(q, np.float32)
                if m is not None:                             # back to the picture as it is; the box keeps its size
                    back = cv2.invertAffineTransform(m)
                    c = back @ np.array([q[0] + q[2] / 2, q[1] + q[3] / 2, 1.0])
                    q[0], q[1] = c[0] - q[2] / 2, c[1] - q[3] / 2
                    q[4:14] = (np.c_[q[4:14].reshape(5, 2), np.ones(5)] @ back.T).ravel()
                f = Face.of(q, k, x1, y1)
                if f.size < min_px:
                    continue
                fx, fy = float(f.box[0] + f.box[2] / 2), float(f.box[1] + f.box[3] / 2)
                away = lambda x, y, s: ((fx - x) ** 2 + (fy - y) ** 2) ** 0.5 / max(s, 1.0)
                own = away(cx, cy, hs)
                if own > 0.5 or any(away(*o) < own + 0.15 for o in others):
                    continue
                s = f.score * min(1.0, f.size / 48.0) * (1.0 - 0.3 * own) - (0.03 if turn else 0.0)
                if s > points:
                    best, points = f, s
        return best

    def numbers(self, frame, face):
        """512 numbers of length 1 that say who it is, or None."""
        m, _ = cv2.estimateAffinePartial2D(face.marks, PLACES, method=cv2.LMEDS)
        if m is None:
            return None
        v = self._net(cv2.dnn.blobFromImage(cv2.warpAffine(frame, m, (112, 112), borderValue=0), 1 / 127.5, (112, 112), (127.5,) * 3, swapRB=True)).ravel()
        n = float(np.linalg.norm(v))
        return (v / n).astype(np.float32) if n > 0 else None
