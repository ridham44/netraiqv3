"""One connection to one camera stream, as a process of its own. Started by process.py, never by hand.

Settings come as one line of JSON on stdin, so a password is never on a command line, in a file or in a log.
Answers are lines of JSON on stdout: {"buffer", "size"} once, {"error"} at the end. When stdin closes, this process ends,
so nothing is left behind if the AI service stops."""
import json
import os
import socket
import sys
import threading
import time
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")
os.environ["OPENBLAS_NUM_THREADS"] = "1"                         # no maths here; its threads reserve 500 MB
os.environ.setdefault("OPENCV_LOG_LEVEL", "OFF")
os.environ.setdefault("OPENCV_FFMPEG_LOGLEVEL", "-8")

import cv2  # noqa: E402

from capture import buffer as B  # noqa: E402

NOT_REACHABLE = "not reachable on the network"
CANNOT_OPEN = "cannot open the stream (password, channel or camera)"


def say(**what):
    print(json.dumps(what), flush=True)


def reachable(url, timeout=4.0):
    """A plain network connection without a login, so trying often can never lock this PC out of a recorder."""
    u = urllib.parse.urlsplit(url)
    port = u.port or {"rtsp": 554, "rtsps": 322, "http": 80, "https": 443}.get(u.scheme)
    if not u.hostname or not port:
        return True
    try:
        socket.create_connection((u.hostname, port), timeout=timeout).close()
        return True
    except OSError:
        return False


def read(cfg, buf):
    head, silent, url = buf.head, float(cfg.get("silent_s", 5)), cfg["url"]
    head[B.BEAT] = time.monotonic() + 12                          # opening may take longer than reading
    if not reachable(url):
        return NOT_REACHABLE
    options = [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 8000, cv2.CAP_PROP_READ_TIMEOUT_MSEC, int(1000 * silent)]
    if cfg.get("gpu"):
        options = [cv2.CAP_PROP_HW_ACCELERATION, cv2.VIDEO_ACCELERATION_ANY] + options
    if url.isdigit():                                             # a webcam
        cap = cv2.VideoCapture(int(url), cv2.CAP_DSHOW if os.name == "nt" else cv2.CAP_ANY,
                               [cv2.CAP_PROP_FRAME_WIDTH, cfg["width"], cv2.CAP_PROP_FRAME_HEIGHT, cfg["height"]])
    else:
        cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG, options)
    if not cap.isOpened():
        return CANNOT_OPEN
    head[B.BEAT] = time.monotonic()
    head[B.GPU] = float(bool(cfg.get("gpu")) and cap.get(cv2.CAP_PROP_HW_ACCELERATION) > 1)
    count, taken, room = 0, 0.0, (cfg["width"], cfg["height"])
    while True:
        t = time.monotonic()
        ok = cap.grab()
        m = time.monotonic()
        # a silent stream: the decoder then hands out old pictures it kept back, one per time limit. They are not news
        if not ok or (count and m - t > 0.9 * silent):
            return "the stream ended" if count else "the stream opened but sent no picture"
        count += 1
        if count == 1 or m - head[B.LAST] > 1.5:                  # a break: "steady" starts again
            head[B.SINCE] = m
        if count == 1:
            head[B.FIRST] = m
        every = head[B.EVERY]
        if every >= 0 and m - taken >= every - 0.005:             # decode to a picture only when somebody wants it
            ok, frame = cap.retrieve()
            if not ok or frame is None:
                return "the stream ended"
            k = min(1.0, room[0] / frame.shape[1], room[1] / frame.shape[0])
            if k < 1:
                frame = cv2.resize(frame, (int(frame.shape[1] * k), int(frame.shape[0] * k)), interpolation=cv2.INTER_AREA)
            buf.write(frame, count)
            taken = m
        head[B.LAST], head[B.BEAT] = m, m
        head[B.COUNT] = count


def main():
    cfg = json.loads(sys.stdin.readline())
    threading.Thread(target=lambda: (sys.stdin.read(), os._exit(0)), daemon=True).start()
    buf = B.Buffer.create(cfg["width"], cfg["height"])
    say(buffer=buf.shm.name, size=buf.size)
    try:
        error = read(cfg, buf)
    except Exception as e:  # noqa: BLE001
        error = type(e).__name__                                  # the text could hold the address with the password
    say(error=error)
    sys.stdout.flush()
    os._exit(0)                                                   # a decoder that hangs while closing cannot hold us


if __name__ == "__main__":
    main()
