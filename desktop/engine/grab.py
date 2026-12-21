#!/usr/bin/env python3
"""One JPEG from a camera stream to stdout (NetraIQ Offline: camera pictures without ffmpeg).

    python grab.py <rtsp/http url | webcam number>            one picture
    python grab.py <url> --stream [fps]                         JPEGs one after another (live view), until stopped
"""
import os
import sys
import time

os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")
import cv2  # noqa: E402


def open_cap(src):
    if src.isdigit():
        return cv2.VideoCapture(int(src), cv2.CAP_DSHOW if os.name == "nt" else cv2.CAP_ANY)
    return cv2.VideoCapture(src, cv2.CAP_FFMPEG)


def main():
    if len(sys.argv) < 2:
        sys.exit("usage: grab.py <url> [--stream fps]")
    src, stream = sys.argv[1], "--stream" in sys.argv
    fps = float(sys.argv[sys.argv.index("--stream") + 1]) if stream and len(sys.argv) > sys.argv.index("--stream") + 1 else 6.0
    cap = open_cap(src)
    if not cap.isOpened():
        sys.exit("cannot open the camera (check address, password, network)")
    out = sys.stdout.buffer
    try:
        while True:
            t0 = time.time()
            ok, f = cap.read()
            if not ok or f is None:
                sys.exit("the camera sent no picture")
            if f.shape[1] > 1280:
                f = cv2.resize(f, (1280, int(f.shape[0] * 1280 / f.shape[1])))
            out.write(cv2.imencode(".jpg", f, [cv2.IMWRITE_JPEG_QUALITY, 80])[1].tobytes())
            out.flush()
            if not stream:
                return
            time.sleep(max(0.0, 1.0 / fps - (time.time() - t0)))
    finally:
        cap.release()


if __name__ == "__main__":
    main()
