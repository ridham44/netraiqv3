"""Which pictures of a person are kept. Turned into JPEGs only when they are really saved."""
import cv2

from .person import Photo

AFTER = 15.0                                     # seconds after the line in which pictures still count


def _jpg(im, quality, width=None):
    if width and im.shape[1] > width:
        im = cv2.resize(im, (width, int(im.shape[0] * width / im.shape[1])), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", im, [cv2.IMWRITE_JPEG_QUALITY, quality])
    return buf.tobytes() if ok else None


def scene_jpg(frame, width=1280, quality=82):
    return _jpg(frame, quality, width)


def face_jpg(im):
    return _jpg(im, 90)


def jpgs(photo):
    """(the person, the whole camera view) of that same moment."""
    x1, y1, x2, y2 = photo.cut
    return _jpg(photo.frame[y1:y2, x1:x2], 92), scene_jpg(photo.frame)


def _cut(frame, x1, y1, x2, y2):
    H, W = frame.shape[:2]
    c = int(max(0, x1)), int(max(0, y1)), int(min(W, x2)), int(min(H, y2))
    return c if c[2] - c[0] >= 8 and c[3] - c[1] >= 8 else None


def body(frame, box, score, now):
    x1, y1, x2, y2 = [float(v) for v in box]
    w, h = x2 - x1, y2 - y1
    c = _cut(frame, x1 - 0.2 * w, y1 - 0.15 * h, x2 + 0.2 * w, y2 + 0.05 * h)
    return Photo(frame, c, score, now) if c else None


def portrait(frame, face, score, now):
    """Head and shoulders around a face, so the people next to them are not in the small picture."""
    x, y, w, h = [float(v) for v in face.box]
    c = _cut(frame, x - 1.2 * w, y - 0.8 * h, x + 2.2 * w, y + 3.6 * h)
    return Photo(frame, c, score, now) if c else None


def better(p, score, now):
    """Is a new picture with this score worth taking instead of the one kept?"""
    if p.photo is None:
        return True
    old = p.photo.score
    if old < 1000 or score // 1000 != old // 1000:
        return score > old * 1.05 if old > 0 else True
    return score % 1000 > (old % 1000) * 1.1 and now - p.photo.at >= 0.3


def usable(p, t, door):
    """Pictures from before the line are of somebody who had not come in yet and maybe never would."""
    a = p.pictures_from
    return not door or (a is not None and a - 0.05 <= t <= max(a, p.counted_at) + AFTER)
