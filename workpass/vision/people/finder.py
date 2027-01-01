"""Finds people with their body points in one picture."""
from dataclasses import dataclass

import cv2
import numpy as np

SIZE = 640


@dataclass
class Found:
    boxes: np.ndarray                            # n x 4: left, top, right, bottom in picture pixels
    scores: np.ndarray                           # n
    points: np.ndarray                           # n x 17 x 2 (nose, eyes, ears, shoulders, elbows, wrists, hips, knees, ankles)
    sure: np.ndarray                             # n x 17: how sure the model is of each point

    def __len__(self):
        return len(self.boxes)


def overlap(a, b):
    """Shared area / total area of every box of a with every box of b."""
    a, b = np.asarray(a, np.float64).reshape(-1, 4), np.asarray(b, np.float64).reshape(-1, 4)
    w = np.minimum(a[:, None, 2], b[None, :, 2]) - np.maximum(a[:, None, 0], b[None, :, 0])
    h = np.minimum(a[:, None, 3], b[None, :, 3]) - np.maximum(a[:, None, 1], b[None, :, 1])
    both = w.clip(0) * h.clip(0)
    area = lambda x: (x[:, 2] - x[:, 0]) * (x[:, 3] - x[:, 1])
    return both / (area(a)[:, None] + area(b)[None] - both + 1e-7)


class Finder:
    """model: a YOLO pose model exported for OpenVINO, 640 x 640, output 1 x 56 x 8400."""

    def __init__(self, chip, path, min_score=0.25, same=0.7):
        self.model, self.min_score, self.same = chip.load(path, (1, 3, SIZE, SIZE)), min_score, same

    def __call__(self, frame):
        H, W = frame.shape[:2]
        k = min(SIZE / W, SIZE / H)
        w, h = max(1, round(W * k)), max(1, round(H * k))
        x, y = round((SIZE - w) / 2 - 0.1), round((SIZE - h) / 2 - 0.1)
        page = np.full((SIZE, SIZE, 3), 114, np.uint8)
        page[y:y + h, x:x + w] = frame if (w, h) == (W, H) else cv2.resize(frame, (w, h), interpolation=cv2.INTER_LINEAR)
        out = self.model(cv2.dnn.blobFromImage(page, 1 / 255.0, swapRB=True))[0].T
        out = out[out[:, 4] > self.min_score]
        out = out[np.argsort(-out[:, 4], kind="stable")]
        boxes = np.c_[out[:, :2] - out[:, 2:4] / 2, out[:, :2] + out[:, 2:4] / 2]
        keep, over = np.ones(len(out), bool), overlap(boxes, boxes) > self.same
        for i in range(len(out)):                             # of two boxes around one person the surer one stays
            if keep[i]:
                keep[i + 1:] &= ~over[i, i + 1:]
        out, boxes, points = out[keep], boxes[keep], out[keep, 5:].reshape(-1, 17, 3)
        place, room = (np.array([x, y]), np.array([w / W, h / H])), np.array([W, H])
        boxes = ((boxes.reshape(-1, 2, 2) - place[0]) / place[1]).clip(0, room).reshape(-1, 4)
        return Found(boxes.astype(np.float32), out[:, 4], ((points[..., :2] - place[0]) / place[1]).clip(0, room).astype(np.float32),
                     points[..., 2])
