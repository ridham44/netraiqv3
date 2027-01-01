#!/usr/bin/env python3
"""Cabin Monitor: everyone in the cabin, what they are doing, live.

Combines (all pre-trained, all running on the Pi):
  YOLO11-pose + ByteTrack -> how many people, where, ID per person, movement, body posture
  YOLO11 objects           -> phone / laptop / cup / book near a person
  MediaPipe Face           -> looking at screen or away, eyes closed (drowsy), talking (mouth)
  MediaPipe Gesture        -> thumbs up, victory, open palm, pointing up, fist...
  MoViNet-A0 (stream)      -> activity name (typing, drinking, talking on phone...)

Run on the Pi:
    The edge app (edge/) starts one per camera, in data/slots/<camera>/. By hand: cd <slot> && python cabin_monitor.py
Open http://127.0.0.1:<server.port> on that computer. Logs in <slot>/logs/. Ctrl+C to stop.
"""
import csv
import json
import logging
import math
import os
import re
import sys
import threading
import time
import urllib.parse
import socket
import urllib.request
from collections import Counter, deque
from datetime import datetime
from pathlib import Path

# Math-library worker pools default to one thread per core and busy-spin while idle: cap them before numpy/cv2/torch load.
for _k, _v in (("OMP_NUM_THREADS", "2"), ("MKL_NUM_THREADS", "2"), ("OPENBLAS_NUM_THREADS", "1"),
               ("NUMEXPR_NUM_THREADS", "1"), ("OMP_WAIT_POLICY", "PASSIVE"), ("KMP_BLOCKTIME", "0")):
    os.environ.setdefault(_k, _v)

os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")  # camera video over TCP (Wi-Fi loses UDP packets); must be set before OpenCV loads
import cv2
import numpy as np
import psutil
import yaml

import attributes as A
import camera_plan as CP
import fall_rules as FR
import posture_rules as PR
import table_monitor as TM

T0 = time.time()                       # start-up timing (STARTUP lines in the log)

BASE = Path(os.environ.get("CABIN_HOME") or Path(__file__).resolve().parent)   # CABIN_HOME = 2nd camera instance folder
CFG = yaml.safe_load((BASE / "cabin.yaml").read_text())
OVERRIDE = BASE / "settings_override.yaml"          # values changed from the dashboard (cabin.yaml untouched)
if OVERRIDE.exists():
    for sec, vals in (yaml.safe_load(OVERRIDE.read_text()) or {}).items():
        CFG.setdefault(sec, {}).update(vals)
CAM, MOD, FEAT, RULES = CFG["camera"], CFG["models"], CFG["features"], CFG["rules"]
SCH = CFG.setdefault("scheduler", {})
OBJ = CFG.setdefault("objects", {})
PPE = CFG.setdefault("ppe", {})
CLO = CFG.setdefault("clothing", {})
GEN = CFG.setdefault("gender", {})
TBL = CFG.setdefault("table_monitor", {})
LOG_DIR = BASE / CFG.get("log_dir", "logs")
LOG_DIR.mkdir(exist_ok=True)

logging.basicConfig(level=logging.INFO, format="%(asctime)s  %(message)s", datefmt="%H:%M:%S",
                    handlers=[logging.StreamHandler(sys.stdout),
                              logging.FileHandler(LOG_DIR / f"cabin_{datetime.now():%Y%m%d}.log")])
log = logging.getLogger("cabin")
for noisy in ("picamera2", "ultralytics", "werkzeug"):
    logging.getLogger(noisy).setLevel(logging.WARNING)

# COCO keypoints
NOSE, LEYE, REYE, LEAR, REAR, LSHO, RSHO, LELB, RELB, LWRI, RWRI, LHIP, RHIP, LKNE, RKNE, LANK, RANK = range(17)
SKELETON = [(LSHO, RSHO), (LSHO, LELB), (LELB, LWRI), (RSHO, RELB), (RELB, RWRI), (LSHO, LHIP), (RSHO, RHIP),
            (LHIP, RHIP), (LHIP, LKNE), (LKNE, LANK), (RHIP, RKNE), (RKNE, RANK)]
NEAR_OBJECTS = {"cell phone": "on phone", "laptop": "on laptop", "keyboard": "typing", "mouse": "using computer",
                "cup": "drinking", "bottle": "drinking", "wine glass": "drinking", "book": "reading",
                "sandwich": "eating", "pizza": "eating", "donut": "eating", "banana": "eating", "apple": "eating",
                "cake": "eating", "fork": "eating", "spoon": "eating", "remote": "using remote", "scissors": "using scissors",
                # kitchen (lunch time): heating a tiffin, washing a box, getting something from the fridge
                "microwave": "using microwave", "sink": "at sink", "refrigerator": "at fridge"}
# MoViNet labels that make sense in a cabin / office (others are ignored as noise)
CABIN_ACTIONS = {"typing", "using computer", "texting", "talking on cell phone", "writing", "reading book",
                 "reading newspaper", "drinking", "eating burger", "eating chips", "eating doughnuts", "yawning",
                 "stretching arm", "clapping", "laughing", "applauding", "shaking hands", "waving hand", "pointing",
                 "sneezing", "smoking", "massaging neck", "sweeping floor", "mopping floor", "counting money",
                 "dining", "answering questions", "looking at phone"}


# ------------------------------------------------------------------ optional modules
def try_load(name, fn):
    try:
        obj = fn()
        log.info("[ok]  %s loaded", name)
        return obj
    except Exception as e:
        log.warning("[--]  %s NOT available: %s", name, str(e).splitlines()[0][:120])
        return None


# NetraIQ Offline: never go online. Ultralytics would otherwise send usage events, check for updates, and pip-install
# missing packages. The desktop app sets these too; set here as well so a hand-started engine is also offline.
os.environ.setdefault("YOLO_OFFLINE", "true")
os.environ.setdefault("YOLO_AUTOINSTALL", "false")
os.environ.setdefault("YOLO_VERBOSE", "false")
from ultralytics import YOLO  # noqa: E402  (required)
try:
    from ultralytics.utils import SETTINGS as _YS  # noqa: E402
    if _YS.get("sync"):
        _YS.update(sync=False)
except Exception:  # noqa: BLE001  older/newer ultralytics without these settings
    pass
import torch  # noqa: E402

# Several camera slots share the Pi's 4 cores: 4 torch threads each makes them fight (each frame much slower).
TORCH_THREADS = int(SCH.get("torch_threads", 2 if os.environ.get("CABIN_HOME") else 4))
torch.set_num_threads(TORCH_THREADS)
cv2.setNumThreads(1)

# compiled graphics-card programs: later starts take ~1 s instead of ~20 s; one folder (~200 MB) for all cameras
OV_CACHE = (BASE.parent / "_ov_cache") if os.environ.get("CABIN_HOME") else BASE / "ov_cache"
try:
    OV_CACHE.mkdir(exist_ok=True)
except OSError:
    OV_CACHE = None
try:                                     # face / body models on the graphics card (accel.py), when this install has it
    import accel as ACC
    ACC.configure(MOD.get("accel", "auto"), cache_dir=OV_CACHE)
    ACC.quiet_ultralytics()              # do not spin a processor core while the graphics chip works
except Exception as _ex:  # noqa: BLE001
    ACC = None
    if not isinstance(_ex, ModuleNotFoundError):
        log.warning("graphics card for faces / body not set up: %s", str(_ex)[:160])


def _gpu_pose():
    """Graphics card for the person model: OpenVINO runs it on the Intel graphics chip most office PCs have, which takes
    about 9x less processor time (62 vs 584 ms per picture on an i9 + UHD 630, same people found). Needs the exported
    model next to the .pt (models/<name>_openvino_model). models.accel: auto (default) | cpu. Returns (model, device, text)."""
    if str(MOD.get("accel", "auto")).lower() in ("cpu", "off", "false", "0"):
        return None, None, "processor only (models.accel: cpu)"
    pt = BASE / MOD["pose"]
    ovd = pt.with_name(pt.stem + "_openvino_model")
    if not (ovd / (pt.stem + ".xml")).exists():
        return None, None, "processor only (no graphics-card model)"
    try:
        import openvino as ov
        core = ov.Core()
        gpus = [(d, str(core.get_property(d, "FULL_DEVICE_NAME"))) for d in core.available_devices if d.startswith("GPU")]
        intel = [g for g in gpus if "intel" in g[1].lower()]
        if not intel:     # NVIDIA / AMD through OpenVINO was slower than the processor: use OpenVINO on the processor
            return YOLO(str(ovd), task="pose"), "cpu", "processor (OpenVINO, no Intel graphics found)"
        d, name = intel[0]
        return YOLO(str(ovd), task="pose"), "xpu:%s" % d.split(".")[1] if "." in d else "xpu", "graphics card: %s" % name
    except Exception as ex:  # noqa: BLE001
        return None, None, "processor only (graphics card not usable: %s)" % str(ex)[:120]


pose_model, POSE_DEV, POSE_ON = _gpu_pose()
if pose_model is None:
    pose_model = YOLO(str(BASE / MOD["pose"]), task="pose")
log.info("[ok]  person model on the %s", POSE_ON)


def pose_warm():
    """Build the person model before the first camera frame. On the graphics card that takes ~20 s the first time (it
    used to happen on the first frame: no pictures and no counting meanwhile); the result is kept in OV_CACHE."""
    t = time.time()
    real = None
    try:
        if POSE_DEV is not None and OV_CACHE is not None:
            import openvino as ov
            real = ov.Core

            def cached_core(*a, **k):                      # ultralytics makes its own Core: give it the cache folder
                c = real(*a, **k)
                try:
                    c.set_property({"CACHE_DIR": str(OV_CACHE)})
                except Exception:  # noqa: BLE001
                    pass
                return c
            ov.Core = cached_core
        pose_track(np.zeros((int(CAM["height"]), int(CAM["width"]), 3), np.uint8))
    except Exception as ex:  # noqa: BLE001
        log.warning("person model warm-up failed: %s", str(ex)[:160])
    finally:
        if real is not None:
            ov.Core = real
    for trk in getattr(getattr(pose_model, "predictor", None), "trackers", None) or []:
        trk.reset()                                        # the blank picture must not count as the first frame
    timings.clear()
    log.info("STARTUP person model ready (%.1fs)", time.time() - t)


TRACKER = None                         # another tracker file (door cameras, see door_tracker)


def pose_track(frame):
    """Person detection + tracking; falls back to the processor model for good if the graphics card fails."""
    global pose_model, POSE_DEV, POSE_ON
    kw = dict(persist=True, tracker=TRACKER or str(BASE / "tracker.yaml"), imgsz=MOD["imgsz"], conf=MOD["person_conf"], classes=[0],
              verbose=False)
    if POSE_DEV is None:
        return pose_model.track(frame, **kw)[0]
    try:
        return pose_model.track(frame, device=POSE_DEV, **kw)[0]
    except Exception as ex:  # noqa: BLE001
        log.warning("graphics card failed (%s): person model back on the processor", str(ex)[:160])
        pose_model, POSE_DEV, POSE_ON = YOLO(str(BASE / MOD["pose"]), task="pose"), None, "processor only (graphics card failed)"
        return pose_model.track(frame, **kw)[0]
obj_model = (try_load("YOLO objects", lambda: YOLO(str(BASE / MOD["objects"]), task="detect"))
             if OBJ.get("enabled", True) else None)
if obj_model is None and not OBJ.get("enabled", True):
    log.info("[off] object detection disabled (objects.enabled: false)")
posture_cls = None                     # sitting / standing classifier (tools/train_posture.py), optional
if FEAT.get("actions", True) and MOD.get("posture_cls") and (BASE / MOD["posture_cls"]).exists():
    posture_cls = try_load("sitting/standing classifier", lambda: YOLO(str(BASE / MOD["posture_cls"]), task="classify"))
activity_cls = None                    # laptop / phone / other classifier (tools/train_activity.py), optional
if FEAT.get("actions", True) and MOD.get("activity_cls") and (BASE / MOD["activity_cls"]).exists():
    activity_cls = try_load("activity classifier", lambda: YOLO(str(BASE / MOD["activity_cls"]), task="classify"))
log.info("[ok]  YOLO pose + ByteTrack loaded")


def load_mp_face():
    import mediapipe as mp
    from mediapipe.tasks.python import vision, BaseOptions
    return vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=str(BASE / MOD["face"])), num_faces=1,
        output_face_blendshapes=True, output_facial_transformation_matrixes=True)), mp


def load_mp_gesture():
    import mediapipe as mp
    from mediapipe.tasks.python import vision, BaseOptions
    return vision.GestureRecognizer.create_from_options(vision.GestureRecognizerOptions(
        base_options=BaseOptions(model_asset_path=str(BASE / MOD["gesture"])), num_hands=2)), mp


def load_movinet():
    try:
        from ai_edge_litert.interpreter import Interpreter
    except ImportError:
        from tflite_runtime.interpreter import Interpreter
    it = Interpreter(model_path=str(BASE / MOD["movinet"]), num_threads=2)
    runner = it.get_signature_runner()
    labels = [l.strip() for l in (BASE / MOD["movinet_labels"]).read_text().splitlines() if l.strip()]
    inputs = runner.get_input_details()
    init = {k: np.zeros(v["shape"], dtype=v["dtype"]) for k, v in inputs.items() if k != "image"}
    return runner, labels, init, inputs["image"]["shape"]


# Optional models load in the background after the camera and person tracking are running, so people show up
# on the dashboard ~30 s sooner; each feature switches on when its model is ready (all uses check for None).
face_mp = gest_mp = movinet = ppe_model = gender_model = seg_model = None


def load_optional():
    global face_mp, gest_mp, movinet, ppe_model, gender_model, seg_model, HM
    t = time.time()
    load_identity()
    if FACES is not None:                                   # build the face model now, not on the first visitor
        try:
            FACES.embed(np.full((112, 112, 3), 127, np.uint8), None, aligned=np.full((112, 112, 3), 127, np.uint8))
        except Exception as ex:  # noqa: BLE001
            log.warning("face model warm-up failed: %s", str(ex)[:120])
    if FEAT.get("face") and FEAT.get("actions", True):
        face_mp = try_load("MediaPipe Face", load_mp_face)
    if FEAT.get("gesture"):
        gest_mp = try_load("MediaPipe Gesture", load_mp_gesture)
    if FEAT.get("movinet"):
        movinet = try_load("MoViNet activity", load_movinet)
    if FEAT.get("ppe") and MOD.get("ppe"):
        ppe_model = try_load("PPE (SH17 YOLOv8n)", lambda: YOLO(str(BASE / MOD["ppe"]), task="detect"))
    if FEAT.get("gender") and (MOD.get("gender") or MOD.get("gender_insight")):
        gender_model = try_load("Gender estimate (InsightFace genderage + GoogLeNet ensemble)", lambda: A.GenderNet(
            BASE / MOD["gender"] if MOD.get("gender") else None,
            BASE / MOD["gender_insight"] if MOD.get("gender_insight") else None))
    if FEAT.get("clothing") and MOD.get("clothing"):
        seg_model = try_load("Clothing (SegFormer-B0)", lambda: A.Segformer(BASE / MOD["clothing"]))
    if not FEAT.get("actions", True):
        log.info("[off] action detection disabled (features.actions: false)")
    if TBL.get("eating_check", True) and FEAT.get("actions", True):
        try:
            from eating import HandMouth
            if (BASE / "models/face/face_detection_yunet_2023mar.onnx").exists():
                HM = HandMouth(BASE / MOD["gesture"], BASE / "models/face/face_detection_yunet_2023mar.onnx")
                log.info("[ok]  eating check (hands + face) loaded")
        except Exception as e:
            log.warning("[--]  eating check NOT available: %s", e)
    log.info("STARTUP optional models ready (%.0fs in background)", time.time() - t)


# ------------------------------------------------------------------ camera
def _reachable(url, timeout=4.0):
    """Does the camera / recorder answer on its port at all? A plain connection: no login, so it can never lock us out."""
    u = urllib.parse.urlsplit(url)
    port = u.port or {"rtsp": 554, "rtsps": 322, "http": 80, "https": 443}.get(u.scheme)
    if not u.hostname or not port or u.scheme in ("udp", "rtp"):
        return True
    try:
        socket.create_connection((u.hostname, port), timeout=timeout).close()
        return True
    except OSError:
        return False


GUARD_FILE = BASE / "camera.guard.json"        # restarts by camera_guard, kept over the restart
GUARD_STUCK = float(CAM.get("stuck_s", 30))    # a step of the camera connection takes this long: frozen
GUARD_LOST = float(CAM.get("lost_s", 600))     # no picture for this long although the camera answers: try a fresh start
GUARD_AI = 180.0                               # pictures arrive but the analysis stands still
ai_beat = [0.0]                                # last time the analysis finished a picture (monotonic)


def guard_notes():
    """{"stuck": [times], "lost": restarts in a row without a picture, "gpu": decode video on the graphics card?}"""
    try:
        d = json.loads(GUARD_FILE.read_text(encoding="utf-8"))
        stuck = [float(t) for t in d.get("stuck") or [] if 0 <= time.time() - float(t) < 86400]
        return {"stuck": stuck, "lost": int(d.get("lost") or 0), "sub": int(d.get("sub") or 0), "gpu": len(stuck) < 2}
    except (OSError, ValueError, TypeError, AttributeError):
        return {"stuck": [], "lost": 0, "sub": 0, "gpu": True}


def save_notes(d):
    try:
        GUARD_FILE.write_text(json.dumps(d), encoding="utf-8")
    except OSError as e:                                # held by another program for a moment: the next round tries again
        log.warning("GUARD  could not save its notes: %s", e)


def hard_exit(code):
    """End this process at once, also when a thread is frozen inside the graphics driver (a normal exit would wait)."""
    logging.shutdown()
    if os.name == "nt":
        import ctypes
        k = ctypes.windll.kernel32
        k.TerminateProcess.argtypes = [ctypes.c_void_p, ctypes.c_uint]
        k.TerminateProcess(ctypes.c_void_p(-1), code)
    os._exit(code)


def camera_guard(cam):
    """A camera connection can freeze inside the video decoder or the network code, where no time limit reaches it: the
    picture then stood still until the whole app was restarted. A frozen thread cannot be stopped, so this process ends
    and the app starts it again within seconds (only this camera). Crossings still waiting for a name are saved first."""
    def restart(why, note, flush=True):
        log.error("GUARD  %s: restarting the AI of this camera", why)
        try:
            GUARD_FILE.write_text(json.dumps(note), encoding="utf-8")
        except OSError:
            pass
        if flush:                                       # the analysis waits for pictures, so nobody else touches these
            for save in (count_flush, seen_flush):
                try:
                    save(time.time() + 3600)
                except Exception as ex:
                    log.warning("GUARD  could not save waiting entries: %s", ex)
        hard_exit(3)

    last, start, good, on_main = time.monotonic(), time.monotonic(), 0.0, None
    while True:
        time.sleep(2)
        m = time.monotonic()
        if m - last > 15:                               # the PC slept (or stood still): everybody gets a new start
            cam.beat, start, ai_beat[0] = max(cam.beat, m), m, m if ai_beat[0] else 0.0
            log.info("GUARD  the computer was asleep or very busy for %.0f s", m - last)
        last = m
        age = time.time() - cam.snap[2] if cam.snap[2] else None
        fresh = age is not None and age < 5
        if fresh:
            start = m                                   # the last time all was well
            good = good or m
            if good > 0 and m - good > 60:              # a minute of good pictures: forget the earlier tries
                good = -1.0
                if guard_notes()["lost"]:
                    save_notes({**guard_notes(), "lost": 0})
            if VIDEO["sub"]:
                on_main, n = None, guard_notes()["sub"]
                if n < 2 and not cnt_pending and not seen_pending and cam.sub_since and m - cam.sub_since > GUARD_LOST * (1 + 2 * n):
                    restart("only the sub-stream for %.0f min" % ((m - cam.sub_since) / 60), {**guard_notes(), "sub": n + 1}, flush=False)
            else:
                on_main = on_main or m
                if m - on_main > 300 and guard_notes()["sub"]:
                    save_notes({**guard_notes(), "sub": 0})
        else:
            good = 0.0
            if "not reachable" in (cam.error or ""):    # network or recorder is off: a fresh start would not help
                start = m
        if m - cam.beat > GUARD_STUCK:
            n = guard_notes()
            if cam.hw_try:
                n["stuck"].append(time.time())
            restart("camera frozen for %.0f s while %s" % (m - cam.beat, cam.step), n)
        n = guard_notes()["lost"] if m - start > GUARD_LOST else 0
        if m - start > GUARD_LOST * min(6, 2 ** n):
            restart("no picture for %.0f min although the camera answers" % ((m - start) / 60), {**guard_notes(), "lost": n + 1})
        if fresh and ai_beat[0] and m - ai_beat[0] > GUARD_AI:
            restart("the analysis stands still for %.0f s" % (m - ai_beat[0]), guard_notes(), flush=False)


SUB_AFTER = float(CAM.get("sub_after_s", 40))  # the main stream is gone this long: show the sub-stream until it is back
READ_FROZEN = 12.0                             # a picture normally fails after 5 s: longer means frozen in the decoder
VIDEO = {"sub": False, "scale": 1.0}           # what the present pictures are; scale: their real size / the size used


def sub_stream(url):
    """The address of the small stream of the same camera (Dahua, Hikvision and alike), None when there is none."""
    if CAM.get("sub_url"):
        return str(CAM["sub_url"])
    for find, put in ((r"(?i)([?&]subtype=)0\b", r"\g<1>1"), (r"(?i)(/Streaming/Channels/\d+)01\b", r"\g<1>02")):
        s = re.sub(find, put, url)
        if s != url:
            return s
    return None


class Reader(threading.Thread):
    """One connection to the camera, main or sub-stream, in a thread of its own: a second one can be tried while the first
    still shows pictures, and one that freezes in the decoder is left behind instead of stopping the camera."""

    def __init__(self, cam, url, kind, hw):
        super().__init__(daemon=True, name=f"camera-{kind}")
        self.cam, self.url, self.kind, self.hw = cam, url, kind, hw       # hw: ask for the graphics card
        self.stop, self.done, self.error, self.on_gpu = False, False, None, False
        self.n, self.first, self.last, self.since = 0, 0.0, 0.0, 0.0      # pictures; monotonic: first, last, steady since
        self.step, self.beat = "connecting", time.monotonic() + 12

    def at(self, step, allow=0.0):
        self.step, self.beat = step, time.monotonic() + allow

    def frozen(self, m):
        return not self.done and m - self.beat > READ_FROZEN

    def steady(self, m):
        """Pictures came without a break for 5 s: good enough to change over to this connection."""
        return self.n >= 20 and self.last - self.since >= 5 and m - self.last < 1

    def run(self):
        try:
            self._read()
        except Exception as e:  # noqa: BLE001
            self.error = str(e)
        self.done = True

    def _read(self):
        if not _reachable(self.url):
            raise RuntimeError("camera / recorder not reachable on the network")
        # OpenCV's own limits are 30 s each: a dropped connection stood still for half a minute before we even noticed
        silent = float(CAM.get("read_timeout_s", 5))
        limits = [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, int(1000 * float(CAM.get("open_timeout_s", 8))),
                  cv2.CAP_PROP_READ_TIMEOUT_MSEC, int(1000 * silent)]
        cap = cv2.VideoCapture(self.url, cv2.CAP_FFMPEG,
                               ([cv2.CAP_PROP_HW_ACCELERATION, cv2.VIDEO_ACCELERATION_ANY] if self.hw else []) + limits)
        try:
            if not cap.isOpened():
                raise RuntimeError("cannot open RTSP stream (check IP / password / camera online)")
            self.at("reading the video")
            self.on_gpu = self.hw and int(cap.get(cv2.CAP_PROP_HW_ACCELERATION)) > 1
            while not self.stop:
                shown, f, t = self.cam.reader is self or self.cam.reader is None, None, time.monotonic()
                ok = cap.grab()
                # the video went silent: after the time limit the decoder still hands out the pictures it had kept back, one
                # per 5 s. Those are old; taken as new they hid the fault for 15 s
                if ok and self.n and time.monotonic() - t > 0.9 * silent:
                    ok = False
                if ok and shown:                        # a connection on trial only has to keep coming: no copying
                    ok, f = cap.retrieve()
                if not ok or (shown and f is None):
                    raise RuntimeError("RTSP stream ended" if self.n else "RTSP stream opened but sent no picture")
                m = time.monotonic()
                if not self.n or m - self.last > 1.5:   # a break: the 5 steady seconds start again
                    self.since = m
                self.first, self.last, self.n = self.first or m, m, self.n + 1
                if f is not None:
                    self.cam.push(self, f)
                self.at("reading the video")
        finally:
            self.at("closing the video")
            cap.release()


class Camera(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True)
        self.frame, self.seq, self.error = None, 0, None
        self.snap = (None, 0, 0.0)            # (frame, seq, time it arrived), always changed together
        self.hw = False                       # video decoded on the graphics card
        self.fails, self.good_since = 0, None # failed connections in a row; when the present stream began
        self._hw_worked = False
        self.step, self.beat = "starting", time.monotonic() + 60  # what it is doing, and since when (camera_guard)
        self.hw_try = False                            # this connection asks for the graphics card
        self.hw_ok = guard_notes().get("gpu", True)    # False: the graphics card's video decoder froze twice in a day
        self.reader = None                             # the connection whose pictures are used now
        self.sub_since = None                          # on the sub-stream since (monotonic)
        self.left = []                                 # stopped or frozen connections that have not ended yet
        self.all = []                                  # every connection that may still run
        self.rot = {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180, 270: cv2.ROTATE_90_COUNTERCLOCKWISE}.get(
            int(CAM.get("rotate", 0)))
        self._push = threading.Lock()

    def at(self, step, allow=0.0):
        """Sign of life for camera_guard: this step may take `allow` seconds longer than usual."""
        self.step, self.beat = step, time.monotonic() + allow

    def _pause(self):
        """Wait before the next connection: 3, 6, 12, 24, then 30 s, so an unreachable recorder (or one that refuses the
        login) is not hammered. A stream that ran for 10 s starts again at 3."""
        if self.good_since is not None and self.snap[2] - self.good_since >= 10:
            self.fails = 0
        self.good_since = None
        self.fails += 1
        return min(30.0, 3.0 * 2 ** min(self.fails - 1, 4))

    def _new(self, frame):
        self.frame, self.seq, self.error = frame, self.seq + 1, None
        self.snap = (frame, self.seq, time.time())

    def push(self, reader, f):
        """A picture from a connection: used when it is the one in use, or the first to bring any."""
        size = f.shape[0]
        if f.shape[1] != CAM["width"] or f.shape[0] != CAM["height"]:
            f = cv2.resize(f, (CAM["width"], CAM["height"]))
        if self.rot is not None:
            f = cv2.rotate(f, self.rot)
        with self._push:
            if reader.stop or (self.reader is not None and self.reader is not reader):
                return
            if self.reader is None:
                self._use(reader)
            VIDEO["scale"] = min(1.0, size / CAM["height"])
            self._new(f)

    def _use(self, reader):
        """From now on the pictures of this connection count (called with _push held)."""
        self.reader, self.hw = reader, reader.on_gpu
        VIDEO["sub"] = reader.kind == "sub"
        if VIDEO["sub"]:
            # an outage or a sleep in between does not count as time on the sub-stream
            if self.sub_since is None or time.time() - self.snap[2] > 60:
                self.sub_since = time.monotonic()
        else:
            self.sub_since = None

    def run(self):
        if CAM["source"] == "rtsp" and not Path(str(CAM.get("rtsp_url") or "")).is_file():      # a file = a recording
            while True:
                try:
                    self._rtsp()
                except Exception as e:  # noqa: BLE001
                    for r in self.all:
                        r.stop = True
                    self.reader, self.error = None, f"camera: {e}"
                    log.error("%s (next try in 30 s)", self.error)
                    self.at("waiting for the next try", 30)
                    time.sleep(30)
        while True:
            try:
                src = CAM["source"]
                gen = (self._picam() if src == "picamera2" else self._replay(CAM["rtsp_url"]) if src == "rtsp"
                       else self._webcam() if src == "webcam" else self._stream())
                for frame in gen:
                    if self.rot is not None:
                        frame = cv2.rotate(frame, self.rot)
                    self._new(frame)
                    self.at("reading the video")
                    if self.good_since is None:
                        self.good_since = time.time()
            except Exception as e:
                self.error = f"camera: {e}"
                wait = self._pause()
                log.error("%s (next try in %.0f s)", self.error, wait)
                self.at("waiting for the next try", wait)
                time.sleep(wait)
                self.at("connecting", 45)

    def _picam(self):
        from picamera2 import Picamera2
        cam = Picamera2()
        cam.configure(cam.create_video_configuration(
            main={"size": (CAM["width"], CAM["height"]), "format": "RGB888"}, raw={"size": (1296, 972)}))
        cam.start()
        try:
            while True:
                yield cam.capture_array()
        finally:
            cam.stop(); cam.close()

    def _open(self, url, kind, hw):
        r = Reader(self, url, kind, hw)
        self.all = [a for a in self.all if not a.done] + [r]
        r.start()
        return r

    def _retry(self, error, fails, proven):
        """Seconds until the next try of the main stream. Unknown password: slowly, so the recorder does not lock us out.
        A stream that worked before: quickly at first, unless it cannot be opened: that may be a refused login. Nobody answers on the network: that check is no login, so often."""
        if "not reachable" in error:
            return 3.0
        steps = (1, 2, 3, 5, 8, 10, 10, 15, 15, 20, 30) if proven and "cannot open" not in error else (3, 6, 12, 24, 30)
        return float(steps[min(fails, len(steps)) - 1])

    def _rtsp(self):
        """IP camera / recorder over RTSP. This thread only looks after the connections (Reader): it starts a new one when
        the video stops, goes to the sub-stream when the main stream stays away for SUB_AFTER seconds, and keeps trying the
        main stream meanwhile. Back on it only after 5 s of steady video, without a gap in the picture.
        The password is kept in camera.secret (chmod 600), never in cabin.yaml: rtsp_url contains {password}."""
        url = CAM["rtsp_url"]
        if "{password}" in url:
            sec = BASE / "camera.secret"
            if not sec.exists():
                raise RuntimeError("camera.secret missing (put the camera password in it)")
            fill = lambda u: u.replace("{password}", urllib.parse.quote(sec.read_text().strip(), safe=""))  # noqa: E731
        else:
            fill = str
        os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")
        small = sub_stream(url)
        gpu = os.name == "nt" and str(MOD.get("accel", "auto")).lower() not in ("cpu", "off", "false", "0")
        main = sub = None                               # connections being tried; the one in use is self.reader
        m = time.monotonic()
        seen, next_main, next_sub, tick = m, m, 0.0, m  # seen: when the last picture came
        main_seen, broke = m, guard_notes()["sub"] > 0  # broke: the main stream broke off again soon after its return
        proven, back, returned = False, 10.0, 0.0       # back: wait between main tries on the sub-stream
        card, said, said_at, sub_fails = 0.0, "", 0.0, 0
        from_sub, hw_said = False, None                 # the sub-stream was the last one shown; decoder in the log
        while True:
            time.sleep(0.1)
            m = time.monotonic()
            if m - tick > 10:                           # the PC slept: nobody is late
                seen, main_seen, next_main = m, m, min(next_main, m + 1)
                for r in [main, sub, self.reader] + self.left:
                    if r is not None:
                        r.beat = max(r.beat, m)
            tick = m
            use = self.reader
            if use is not None and use.n:
                if m - seen > 5 and use.last > seen:
                    log.info("CAMERA back after %.0f s without a picture (%s stream)", use.last - seen, use.kind)
                seen, proven = max(seen, use.last), True
                if use.kind == "main" and use.last - use.first >= 5:      # a main stream that breaks every few seconds is "gone"
                    main_seen = max(main_seen, use.last)
                    broke = broke and m - use.first < 300
            for r in [r for r in self.left if r.done]:
                self.left.remove(r)
            # ---- connections that ended or froze
            for r in {id(r): r for r in (use, main, sub) if r is not None}.values():
                if not (r.done or r.frozen(m)):
                    continue
                if r.done:
                    error = r.error or "RTSP stream ended"
                else:
                    error = "frozen for %.0f s while %s" % (m - r.beat, r.step)
                    self.left.append(r)
                    if r.hw:
                        n = guard_notes()
                        n["stuck"].append(time.time())
                        self.hw_ok = len(n["stuck"]) < 2
                        try:
                            GUARD_FILE.write_text(json.dumps(n), encoding="utf-8")
                        except OSError:
                            pass
                r.stop = True
                with self._push:
                    lost = self.reader is r
                    if lost:
                        self.reader = None
                if r is main:
                    main = None
                if r is sub:
                    sub = None
                if r.kind == "main":
                    if lost:                            # broke off again soon after its return: wait longer next time
                        broke = bool(returned) and m - returned < 300
                        back = min(120.0, back * 2) if broke else 10.0
                        card = 0.0                      # a card trial running now is simply the next main stream
                    if card and not lost:               # the planned return to the graphics card did not work: stop trying
                        self._hw_worked, card = False, 0.0
                    self.fails = 1 if lost and r.last - r.first >= 10 else self.fails + 1
                    wait = self._retry(error, self.fails, proven)
                    if self.reader is not None:         # there is a picture (sub-stream): no hurry
                        wait, back = back, min(120.0, back * 2)
                    next_main = m + wait
                else:
                    sub_fails += 1
                    next_sub = m + (1.0 if lost else min(30.0, 5.0 * sub_fails) if proven and "cannot open" not in error else 60.0)
                    if lost:                            # no picture at all now: the main stream at once
                        next_main = min(next_main, m + 1)
                if self.reader is None:
                    self.error = f"camera: {error}" if r.kind == "main" or not self.error else self.error
                key = f"{r.kind}: {error.split(' for ')[0]}"
                if key != said or m - said_at > 300:    # the same again and again: one line in 5 minutes
                    said, said_at = key, m
                    log.error("camera: %s stream: %s (next try in %.0f s)", r.kind, error,
                              max(0.0, (next_main if r.kind == "main" else next_sub) - m))
            use = self.reader
            # ---- the main stream is good again: change over, the old connection ends after that
            if main is not None and use is not None and main is not use and main.steady(m):
                with self._push:
                    was, self.reader = self.reader, None
                    if was is not None:
                        was.stop = True
                        self.left.append(was)
                    self._use(main)
                if card:
                    card = 0.0
                    log.info("[ok]  camera video decoded on the graphics card again")
                elif was is not None and was.kind == "sub":
                    returned, sub, from_sub = m, None, False
                    log.info("CAMERA main stream is back, sub-stream closed")
                self.fails, main, use = 0, None, main
            elif main is not None and main is use:      # it brought the first picture
                main, card = None, 0.0
                if from_sub:                            # the sub-stream had broken off too
                    returned, from_sub = m, False
                    log.info("CAMERA main stream is back")
            if use is not None and use.kind == "main":
                if sub is not None:                     # the main stream was faster after all
                    sub.stop = True
                    self.left.append(sub)
                    sub = None
                if use.on_gpu:
                    self._hw_worked = True
                if hw_said != use.on_gpu:
                    hw_said = use.on_gpu
                    log.info("[ok]  camera video decoded on the %s", "graphics card" if use.on_gpu else "processor")
            if use is not None and use.kind == "sub" and sub is use:
                sub, sub_fails, from_sub = None, 0, True
                next_main = max(next_main, m + 5)
                log.warning("CAMERA main stream gone for %.0f s: sub-stream until it is back", m - main_seen)
            # ---- new connections
            gone = m - main_seen
            soon = min(SUB_AFTER, 10.0) if broke else SUB_AFTER
            want_sub = use is None and small is not None and gone >= soon - 8 and "not reachable" not in (self.error or "")
            if want_sub and gone >= soon and sub is None and m >= next_sub:
                sub = self._open(fill(small), "sub", False)
                if not proven or "cannot open" in (self.error or ""):                          # the password may be wrong: this login instead of one for main
                    next_main = max(next_main, m + 30)
            # OpenCV opens one connection at a time: no main try in the seconds before the sub-stream's turn
            busy = sub is not None and not sub.n
            if main is None and m >= next_main and not busy and not (want_sub and next_sub <= m + 8 and gone < soon + 2):
                if use is None or use.kind == "sub":
                    # On the graphics card (D3D11): less processor time. After a failure the next try may use the processor
                    # instead: every second try when the card never worked here, every third when it did.
                    k = 3 if self._hw_worked else 2
                    self.hw_try = hw = gpu and self.hw_ok and self.fails % k != k - 1
                    main = self._open(fill(url), "main", hw)
                elif gpu and self.hw_ok and self._hw_worked and not use.on_gpu and use.last - use.first > 300 and not use.hw:
                    card = m                            # on the processor after a fault: try the card again beside it
                    main = self._open(fill(url), "main", True)
            # ---- for camera_guard: all is well, unless connections freeze one after the other. One frozen while connecting is
            # enough: OpenCV lets no other connection open until that one is through
            frozen = [r for r in self.left if r.frozen(m)]
            if sum(2 if r.step == "connecting" else 1 for r in frozen) < (2 if use is None else 6):
                self.at("connecting" if use is None else "reading the video")
            else:
                self.step, self.hw_try, self.beat = frozen[0].step, False, min(self.beat, m - GUARD_STUCK - 1)

    def _replay(self, path):
        cap = cv2.VideoCapture(path)
        fps = cap.get(cv2.CAP_PROP_FPS) or 25
        t0, n = time.time(), 0
        log.info("REPLAY start %s (%.0f fps) at %s", Path(path).name, fps, datetime.now().strftime("%H:%M:%S.%f")[:-3])
        while True:
            ok, f = cap.read()
            if not ok:
                break
            n += 1
            wait = t0 + n / fps - time.time()
            if wait > 0:
                time.sleep(wait)
            yield cv2.resize(f, (CAM["width"], CAM["height"]))
        log.info("REPLAY end after %.0fs", time.time() - t0)
        time.sleep(float(os.environ.get("REPLAY_LINGER", "20")))     # let held crossings / sightings be written
        os._exit(0)

    def _webcam(self):
        """USB / built-in camera of this computer. camera.device: 0, 1, ... or a device name / path (/dev/video0)."""
        dev = CAM.get("device", 0)
        dev = int(dev) if str(dev).isdigit() else str(dev)
        if os.name == "nt" and isinstance(dev, int):
            cap = cv2.VideoCapture(dev, cv2.CAP_DSHOW)       # DirectShow: opens fast and honours the size on Windows
        elif os.name == "nt":
            cap = cv2.VideoCapture(f"video={dev}", cv2.CAP_DSHOW)
        else:
            cap = cv2.VideoCapture(dev, cv2.CAP_V4L2) if isinstance(dev, int) or dev.startswith("/dev/") else cv2.VideoCapture(dev)
        if not cap.isOpened():
            raise RuntimeError(f"cannot open webcam {dev} (in use by another program, or not connected)")
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, CAM["width"])
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, CAM["height"])
        try:
            while True:
                ok, f = cap.read()
                if not ok or f is None:
                    raise RuntimeError("webcam stopped sending pictures")
                if f.shape[1] != CAM["width"] or f.shape[0] != CAM["height"]:
                    f = cv2.resize(f, (CAM["width"], CAM["height"]))
                yield f
        finally:
            cap.release()

    def _stream(self):
        resp, buf = urllib.request.urlopen(CAM["stream_url"], timeout=10), b""
        while True:
            chunk = resp.read(32768)
            if not chunk:
                raise RuntimeError("stream ended")
            buf += chunk
            b = buf.rfind(b"\xff\xd9")                  # newest complete JPEG only: its end, then its start
            a = buf.rfind(b"\xff\xd8", 0, b) if b != -1 else -1
            if a != -1 and b != -1:                      # (the newest start is often a picture still arriving)
                jpg, buf = buf[a:b + 2], buf[b + 2:]
                f = cv2.imdecode(np.frombuffer(jpg, np.uint8), cv2.IMREAD_COLOR)
                if f is not None:
                    yield cv2.resize(f, (CAM["width"], CAM["height"]))
            elif len(buf) > 3_000_000:
                buf = buf[-500_000:]


# ------------------------------------------------------------------ per-person state
class Person:
    def __init__(self, pid, now):
        self.id, self.first, self.last = pid, now, now
        self.box, self.kps, self.kconf = None, None, None
        self.trail = deque(maxlen=40)
        self.posture, self.moving, self.hand_raised = "?", False, False
        self.posture_hist = deque(maxlen=5)
        self.still_since = now                # when the person last stopped moving
        self.near = []                    # activities from nearby objects
        self.attention, self.drowsy, self.talking, self.eyes_closed_since = "?", False, False, None
        self.gesture = ""
        self.action, self.action_conf = "", 0.0
        self.mov_states = dict(movinet[2]) if movinet else None
        self.state_key = ""
        self.mouth_until, self.mouth_what = 0.0, ""   # hand-at-mouth activity, held a few seconds
        self.mouth_near, self.mouth_away_since = False, now
        self.mouth_hits = deque(maxlen=10)            # times the hand came UP to the mouth (bites / sips)
        self.phone_pose_since = None                  # head down + hands together in front (phone in hand)
        self.group_n, self.group_since = 0, None      # standing / talking together with others
        self.ppe = A.PPEState(PPE.get("vote_n", 5))
        self.clothing, self.clothing_at = {}, 0.0
        self.gender_votes, self.gender_at = deque(maxlen=GEN.get("votes", 9)), 0.0
        self.age_est = None
        self.face_box, self.face_at = None, 0.0        # precise face box from MediaPipe (frame coords)

    def ppe_list(self):
        return A.ppe_summary(self.ppe, PPE)

    def clothing_text(self):
        parts = []
        for k in ("upper", "lower"):
            c = self.clothing.get(k)
            if c:
                t = c["type"] + (f" ({c['sleeves']})" if c.get("sleeves") else "")
                parts.append(f"{A.describe_colours(c['colours'])} {t}")
        return ", ".join(parts)

    MAIN = [  # (keyword in near/action, friendly text) - first match wins
        ("talking on phone", "On a phone call"), ("talking on cell phone", "On a phone call"),
        ("on phone", "Looking at phone"), ("texting", "Looking at phone"), ("looking at phone", "Looking at phone"),
        ("typing", "Typing"), ("on laptop", "Working on laptop"), ("using computer", "Working on computer"),
        ("eating", "Eating"), ("dining", "Eating"), ("drinking", "Drinking"),
        ("using microwave", "Using microwave"), ("at sink", "At the sink"), ("at fridge", "At the fridge"),
        ("reading", "Reading"), ("writing", "Writing"), ("yawning", "Yawning"), ("stretching", "Stretching"),
        ("laughing", "Laughing"), ("clapping", "Clapping"), ("applauding", "Clapping"),
        ("waving", "Waving"), ("pointing", "Pointing"), ("shaking hands", "Shaking hands"),
        ("sweeping", "Cleaning"), ("mopping", "Cleaning"), ("smoking", "Smoking"),
    ]

    def doing(self):
        """One friendly line: '<Posture> · <main activity>'."""
        pose = {"sitting": "Sitting", "standing": "Standing", "bending": "Bending", "lying": "Lying down"}.get(
            self.posture, "Present")
        if self.moving and self.posture == "standing":
            pose = "Walking"
        if time.time() < self.mouth_until:              # hand at mouth beats everything else
            return f"{pose} · {self.mouth_what}"
        desk_only = ("on laptop", "typing", "using computer", "reading", "writing")
        near = [n for n in self.near if not (pose in ("Walking", "Standing") and n in desk_only)]
        clues = " | ".join(near + [self.action])
        act = next((txt for key, txt in self.MAIN if key in clues), "")
        now = time.time()
        if not act and self.phone_pose_since and now - self.phone_pose_since >= 3:
            act = "Looking at phone (likely)"
        if not act and self.group_since and now - self.group_since >= 6 and self.group_n >= 2:
            act = f"In a group conversation ({self.group_n} people)"
        if not act:
            if self.drowsy:
                act = "Eyes closed (drowsy)"
            elif self.hand_raised:
                act = "Hand raised"
            elif self.talking:
                act = "Talking"
            elif self.attention == "looking ahead" and self.posture == "sitting":
                act = "At desk"
        return f"{pose} · {act}" if act else pose

    def summary(self):
        parts = [self.posture]
        if self.moving:
            parts.append("walking" if self.posture == "standing" else "moving")
        if self.hand_raised:
            parts.append("hand raised")
        parts += self.near
        if self.action:
            parts.append(f"{self.action} ({int(self.action_conf * 100)}%)")
        if self.attention not in ("?", ""):
            parts.append(self.attention)
        if self.drowsy:
            parts.append("DROWSY")
        if self.talking:
            parts.append("talking")
        if self.gesture:
            parts.append(f"gesture: {self.gesture}")
        return ", ".join(dict.fromkeys(p for p in parts if p))


people: dict[int, Person] = {}
latest_raw = None          # newest camera frame (no drawings) for per-person photos
latest_raw_jpeg = None     # same frame as JPEG (zone editor on the dashboard)


def table_event(ev):
    """Table state change -> log + CSV (one row per change, not per frame)."""
    log.info("TABLE %s: %s -> %s %s", ev["table_id"], ev["from"], ev["to"], ", ".join(ev["notes"]))
    f = LOG_DIR / f"table_events_{datetime.now():%Y%m%d}.csv"
    new = not f.exists()
    with f.open("a", newline="") as fh:
        w = csv.writer(fh)
        if new:
            w.writerow(["time", "table_id", "from", "to", "prev_duration_s", "food_items", "objects",
                        "person_count", "visibility", "notes"])
        w.writerow([ev["time"], ev["table_id"], ev["from"], ev["to"], ev["prev_duration_s"],
                    "|".join(ev["food_items"]), "|".join(ev["objects"]), ev["person_count"], ev["visibility"],
                    "|".join(ev["notes"])])
    table_events.appendleft(ev)


table_events = deque(maxlen=100)
TBL.setdefault("rules", {})["store_dir"] = str(BASE / "table_refs")
TMON = TM.TableMonitor(TBL, table_event) if TBL.get("enabled") else None

# faces (faces.py): one face model for the staff check and the identity list, and the camera's full-resolution
# snapshot as the source of sharp faces (cabin.yaml camera.snapshot_url, written by the edge app; password in camera.secret)
FACES, SNAP, SNAP_T = None, None, 0.0
FACECFG = CFG.get("faces") or {}
AREA = str(CFG.get("area") or "work")         # the camera's area type (website): work | meeting | lunch | general
PLAN = CP.Plan(CFG.get("plan"))                # the camera plan from its description (website): meal times etc.
try:
    import faces as FC  # noqa: E402
    FACES = FC.FaceModel(BASE, prefer=str(FACECFG.get("recogniser", "auraface")),
                         good_yaw=float(FACECFG.get("good_yaw", 0.35)))
    if CAM.get("snapshot_url") and FACECFG.get("snapshots", True):
        SNAP = FC.Snapshots(CAM["snapshot_url"], CAM.get("snapshot_user", ""), BASE / "camera.secret",
                            every_s=float(FACECFG.get("snapshot_every_s", 2.0)),
                            timeout_s=float(FACECFG.get("snapshot_timeout_s", 10.0)))   # the NVR takes ~2 s per picture
    log.info("[ok]  faces: %s recogniser%s", FACES.kind, ", sharp faces from the full-resolution snapshot" if SNAP else "")
except Exception as e:
    log.warning("[--]  face model not loaded: %s", e)

# safety notifications (fall, unknown person, smoking, fire): alerts.py, settings in cabin.yaml "alerts:"
import alerts as AL  # noqa: E402
try:
    ALERTS = AL.Alerts(CFG.get("alerts"), BASE, str(CFG.get("camera_name") or "camera"), BASE, log, faces=FACES)
    if FACES is not None:
        ALERTS._staff_refresh()                        # staff faces load in the background before the first person
except Exception as e:                                 # never let notifications stop the camera AI
    log.warning("[--]  notifications NOT available: %s", e)
    ALERTS = None
table_cache = {"t": 0.0, "dets": []}   # last table-crop detections (reused between scans)

def extra_objects(frame, det):
    """Fixed appliances drawn in the config (objects.landmarks: [{label, box: [x1, y1, x2, y2] 0-1}]): a fridge /
    microwave stays known while someone stands in front of it, which is exactly when it is used.
    Returned in the objects_detail format, marked with 'src'."""
    h, w = frame.shape[:2]
    out = []
    for lm in OBJ.get("landmarks") or []:
        x1, y1, x2, y2 = lm["box"]
        b = np.array([x1 * w, y1 * h, x2 * w, y2 * h], np.float32)
        out = [e for e in out if not (e["label"] == lm["label"] and iou(e["box"], b) > 0.3)]   # the fixed box wins
        if not any(e["label"] == lm["label"] and iou(e["box"], b) > 0.3 for e in det):
            out.append({"label": lm["label"], "conf": 1.0, "box": b, "id": None, "zone": zone_of(b), "src": "fixed"})
    return out


HM = None                              # hand-at-mouth check (MediaPipe hands + YuNet face) for eating
hm_last = {}                           # person id -> (last check time, hand at mouth until); HM loads in load_optional()
IDM = None                             # identity manager (same person returning = same Person number)
IDM_TRIED = False


def load_identity():
    """Started on first use, so a table zone drawn later on the dashboard also gets identities."""
    global IDM, IDM_TRIED
    if IDM_TRIED:                                 # also while the start-up thread is still loading it: IDM is None then
        return IDM
    IDM_TRIED = True
    if not CFG.get("identity", {}).get("enabled", TBL.get("identify", True)) or \
            not (BASE / "models/reid/person_reid_youtu_2021nov.onnx").exists():
        log.info("[--]  identity off (disabled or re-ID model missing)")
        return None
    try:
        from identity import IdentityManager
        # cameras on one room ("Development", "Development (view 2)") share one list of people, so each
        # person has one number in the room; on the PC the slots sit side by side, so the list lives next to them
        room = re.sub(r"\s*\(view \d+\)\s*$", "", str(CFG.get("camera_name") or "room")).strip() or "room"
        shared = Path(os.environ.get("ID_SHARED_DIR") or (BASE.parent / "_identity" if os.environ.get("CABIN_HOME")
                                                         else BASE / "identity_data")) / re.sub(r"[^\w-]+", "_", room)
        # desks seen by several cameras of the room (edge/config/view_pairs.yaml, copied into the slot): links one person across views
        seats = None
        for f in (BASE / "view_pairs.yaml", BASE.parent.parent / "view_pairs.yaml"):
            if f.exists():
                try:
                    y = yaml.safe_load(f.read_text(encoding="utf-8")) or {}
                    if str(y.get("room", room)) == room and any(BASE.name in d for d in y.get("seats", [])):
                        seats = y
                        break
                except Exception as e:
                    log.warning("view_pairs.yaml not read: %s", e)
        m = IdentityManager(BASE, BASE / "identity_data", match=float(TBL.get("id_match", 0.70)), log=log,
                              shared_dir=shared, cam=BASE.name, roster_max=int(TBL.get("id_roster_max", 15)), seats=seats,
                              spot_match=float(TBL["id_spot_match"]) if TBL.get("id_spot_match") is not None else None,
                              faces=FACES)
        log.info("[ok]  identity list shared by room '%s' (%s)%s", room, shared,
                 f", {len(seats['seats'])} desks linked across cameras" if seats else "")
        m.body.features(np.full((256, 128, 3), 127, np.uint8))     # first run is slow (the model is built): do it here
        IDM = m
        log.info("[ok]  identity (re-ID body+clothes%s, gender check) loaded", ", face" if m.face else "")
    except Exception as e:
        log.warning("[--]  identity NOT available: %s", e)
    return IDM
stats = {"peak": 0, "unique": set(), "date": datetime.now().strftime("%Y-%m-%d")}
lock = threading.Lock()
fps_now, objects_now = 0.0, []
objects_detail = []        # [{label, conf, box, id, zone}] from the last object pass
obj_stats = {"seen": {}, "unique": {}, "date": stats["date"]}   # (label,id) -> hits ; label -> set(ids)
timings = {}               # model -> smoothed inference ms

# ------------------------------------------------------------------ occupancy heatmap
# Accumulates where people stand/sit over the day (foot point of each confirmed person),
# in normalised grid cells, so it is independent of the camera resolution. Rendered on demand.
HEAT_W, HEAT_H = 160, 128
HEAT = {"grid": np.zeros((HEAT_H, HEAT_W), np.float32), "date": stats["date"], "ref": None, "saved": 0.0}
HEAT_DIR = BASE / "heatmap_data"


def heat_add(cx, cy, fw, fh):
    """Add one person foot point (pixel cx,cy in a frame fw x fh) with a small 3x3 splat."""
    if fw <= 0 or fh <= 0:
        return
    gx = int(cx / fw * HEAT_W); gy = int(cy / fh * HEAT_H)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            x, y = gx + dx, gy + dy
            if 0 <= x < HEAT_W and 0 <= y < HEAT_H:
                HEAT["grid"][y, x] += 1.0 if (dx == 0 and dy == 0) else 0.4


def heat_roll():
    today = datetime.now().strftime("%Y-%m-%d")
    if today != HEAT["date"]:
        HEAT["grid"][:] = 0; HEAT["date"] = today


def heat_save():
    try:
        HEAT_DIR.mkdir(parents=True, exist_ok=True)
        np.save(HEAT_DIR / f"heat_{HEAT['date']}.npy", HEAT["grid"])
        for old in sorted(HEAT_DIR.glob("heat_*.npy"))[:-7]:
            old.unlink()
    except Exception as e:
        log.warning("heatmap save failed: %s", e)


def heat_load():
    f = HEAT_DIR / f"heat_{HEAT['date']}.npy"
    if f.exists():
        try:
            g = np.load(f)
            if g.shape == (HEAT_H, HEAT_W):
                HEAT["grid"] = g.astype(np.float32)
        except Exception:
            pass


def heat_render(base_frame):
    """Colour heatmap overlaid on a dimmed copy of base_frame. Returns a BGR image."""
    if base_frame is None:
        return None
    h, w = base_frame.shape[:2]
    g = HEAT["grid"]
    if g.max() <= 0:
        canvas = (base_frame * 0.55).astype(np.uint8)
        cv2.putText(canvas, "No occupancy data yet", (20, 40), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (240, 240, 240), 2)
        return canvas
    norm = np.power(g / g.max(), 0.6)                         # gamma so busy spots do not wash out the rest
    big = cv2.resize(norm, (w, h), interpolation=cv2.INTER_CUBIC)
    big = cv2.GaussianBlur(big, (0, 0), sigmaX=w / 90)
    cmap = cv2.applyColorMap((np.clip(big, 0, 1) * 255).astype(np.uint8), cv2.COLORMAP_TURBO)
    alpha = np.clip(big * 1.3, 0, 0.85)[:, :, None]
    base = (base_frame.astype(np.float32) * 0.5)             # dim the scene so colours read
    out = base * (1 - alpha) + cmap.astype(np.float32) * alpha
    return out.astype(np.uint8)



def timing(name, ms):
    if ms:
        timings[name] = round(ms if name not in timings else timings[name] * 0.7 + ms * 0.3, 1)


def zone_of(box):
    """Name of the configured zone containing the object's bottom-centre point ('' if none)."""
    zs = OBJ.get("zones") or {}
    if not zs or latest_raw is None:
        return ""
    h, w = latest_raw.shape[:2]
    pt = (float((box[0] + box[2]) / 2), float(box[3] - (box[3] - box[1]) * 0.1))
    for name, poly in zs.items():
        if cv2.pointPolygonTest(np.array([[x * w, y * h] for x, y in poly], np.float32), pt, False) >= 0:
            return name
    return ""


def event_log(kind, p, detail=""):
    f = LOG_DIR / f"events_{datetime.now():%Y%m%d}.csv"
    new = not f.exists()
    with f.open("a", newline="") as fh:
        w = csv.writer(fh)
        if new:
            w.writerow(["time", "event", "person_id", "detail"])
        w.writerow([datetime.now().strftime("%H:%M:%S"), kind, p.id, detail])


# ------------------------------------------------------------------ people counter (NetraIQ Offline)
# Lines drawn in the app (frame coordinates 0..1). A person whose feet move from one side of a line to the other is
# counted as coming IN or going OUT; "in" says which side is inside (+1 / -1, the sign of the side test below).
# Each crossing waits a few seconds for the face name (staff) and is then written to counts/YYYYMMDD.jsonl.
CNT = CFG.get("counter") or {}
CNT_LINES = [l for l in (CNT.get("lines") or []) if len(l.get("a") or []) == 2 and len(l.get("b") or []) == 2]
CNT_DIR = BASE / "counts"
CNT_MARGIN = float(CNT.get("margin", 0.02))       # dead band around the line (fraction of the frame), against jitter
CNT_WAIT = float(CNT.get("name_wait_s", 8))
CNT_ENDS = float(CNT.get("ends", 0.2))           # also count a little beside the line's ends (part of its length)
CNT_CONFIRM = int(CNT.get("confirm_frames", 2))  # sightings before a crossing counts (people pass a door quickly)


def door_tracker():
    """At a door the tracker may remember a lost person only for a moment (it knows places, not people, and gave their
    number to the next one in the doorway). Later returns are for reidentify(), which looks at the clothes."""
    try:
        t = (BASE / "tracker.yaml").read_text(encoding="utf-8")
        f = BASE / "tracker_door.yaml"
        f.write_text(re.sub(r"(?m)^track_buffer:\s*\d+", "track_buffer: 12", t), encoding="utf-8")
        return str(f)
    except OSError:
        return None


if CNT_LINES:
    TRACKER = door_tracker()
cnt_pending = []
cnt_today = {"date": "", "in": 0, "out": 0}
recent_in = deque(maxlen=20)       # people who just came in: shown live before their record is saved and imported


def line_side(l, x, y):
    """Signed distance of (x, y) from the line (+ / - side) and the position along it (0 at a, 1 at b)."""
    (ax, ay), (bx, by) = l["a"], l["b"]
    dx, dy = bx - ax, by - ay
    n = math.hypot(dx, dy) or 1e-9
    return (dx * (y - ay) - dy * (x - ax)) / n, ((x - ax) * dx + (y - ay) * dy) / (n * n)


BODY_KP = int(MOD.get("min_body_points", 4))       # a new person needs this many body points the model is sure of
BODY_H = float(MOD.get("min_person_h", 0.06))      # and a box at least this tall (fraction of the frame height)


def real_body(box, kconf, shape):
    """Is a new detection a real person? Things the detector mistakes for people (chairs, bags, coats on a hook,
    reflections in the glass door) score low and have few confident body points (head, shoulders, hips, knees)."""
    if float(box[3] - box[1]) < BODY_H * shape[0]:
        return False
    return int((np.asarray(kconf) >= 0.5).sum()) >= BODY_KP


CNT_DEPTH = float(CNT.get("min_depth", 0.03))     # how far on the old side the person must have been (frame fraction)
CNT_NEAR = float(CNT.get("door_near", 0.15))      # "seen" only for people first seen this close to a line (came from the door)


GATE_MARGIN = float(CNT.get("gate_margin", 0.012))  # dead band around each line of a gate (all lines must be passed anyway)
GATE_ENDS = float(CNT.get("gate_ends", 0.3))        # drawn by hand, so a little beside the lines' ends still counts
GATE_JUMP = float(CNT.get("gate_jump", 0.2))        # feet further away than this within half a second: not a walk


def gate_lines(l):
    """A counting line with its check lines, each as (line, sign): sign x side = +1 on the inside, however the check
    line was drawn. Only the line itself when it has no check lines."""
    (ax, ay), (bx, by) = l["a"], l["b"]
    s0 = int(l.get("in", 1))
    out = [(l, s0)]
    for c in l.get("checks") or []:
        if len(c.get("a") or []) == 2 and len(c.get("b") or []) == 2:
            (cx, cy), (dx, dy) = c["a"], c["b"]
            if math.hypot(dx - cx, dy - cy) < 0.02:       # both ends dragged together: not a line
                continue
            same = (bx - ax) * (dx - cx) + (by - ay) * (dy - cy) >= 0      # drawn the same way round as the line
            out.append((c, s0 if same else -s0))
    return out


def gate_cross(p, i, l, x, y, now):
    """Counting line with check lines: "in" / "out" once the person went from beyond ALL lines on one side to beyond
    ALL lines on the other side, passing between the lines' ends. Turning back half way, swaying on a line, or feet
    that jump (partly hidden body, two people swapping numbers) count nothing."""
    g = p.__dict__.setdefault("cnt_gate", {}).setdefault(i, {"side": {}, "zone": None, "beside": False, "at": None,
                                                             "pts": deque(maxlen=3), "passed": set(), "from": None,
                                                             "start": (x, y) + head_xy(p) + (now,)})
    g["pts"].append((x, y))
    if len(g["pts"]) < 3:
        return None
    x, y = sorted(q[0] for q in g["pts"])[1], sorted(q[1] for q in g["pts"])[1]    # middle of the last 3: one odd sighting is ignored
    last, g["at"] = g["at"], (x, y, now)
    if last and now - last[2] < 0.5 and math.hypot(x - last[0], y - last[1]) > GATE_JUMP:
        g["side"], g["zone"], g["beside"] = {}, None, False               # start again from where the feet are now
        g["passed"], g["from"], g["start"] = set(), None, None
    lines = gate_lines(l)
    for k, (c, sign) in enumerate(lines):
        d, t = line_side(c, x, y)
        side, old = (1 if d * sign > 0 else -1), g["side"].get(k)
        if side == old or abs(d) < GATE_MARGIN:
            continue
        g["side"][k] = side
        if old is not None:
            g["passed"].add((k, side))
            if g["from"] is None:                                           # over the first line: from now on pictures count
                g["from"] = now
                pics_from(p, now)
            if not -GATE_ENDS <= t <= 1 + GATE_ENDS:                        # walked around the end of the line
                g["beside"] = True
    sides = set(g["side"].values())
    if len(g["side"]) < len(lines) or len(sides) != 1:
        return None                                                         # between the lines
    zone, before, beside, passed, start = sides.pop(), g["zone"], g["beside"], g["passed"], g["start"]
    stepped = p.gate_from = g["from"]                                       # None: just standing on one side
    if zone != before:
        g["was"], g["turned"] = before, now
    g["zone"], g["beside"], g["passed"], g["from"] = zone, False, set(), None
    if before is None and start and now - start[4] >= 0.6 and not beside and len(lines) > 1 and len({k for k, sd in passed if sd == zone}) >= max(1, len(lines) - 1):
        # first seen between the lines (behind somebody in a group) and then walked over all the others: a crossing too,
        # when the head went along with the feet (feet alone move when a hidden body comes into view) and not at a glimpse
        hx, hy = head_xy(p)
        feet, head = math.hypot(x - start[0], y - start[1]), math.hypot(hx - start[2], hy - start[3])
        if feet >= 0.08 and head >= 0.45 * feet:
            return "in" if zone == 1 else "out"
    if before is None or zone == before or beside:
        if zone == before and stepped is not None and now - getattr(p, "counted_at", 0.0) > PICS_FOR:
            p.pic_from = None                                               # turned back: nobody crossed
        return None
    return "in" if zone == 1 else "out"


def head_xy(p):
    """The person's head in the picture, 0..1 (top middle of the body when no head point is sure)."""
    if p.box is None or not FRAME_WH[0]:
        return 0.0, 0.0
    x, y, _ = head_of(p)
    return x / FRAME_WH[0], y / FRAME_WH[1]


FRAME_WH = [0, 0]                  # size of the analysed picture


def head_of(p):
    """(x, y, size) of the person's head in the picture: from nose, eyes and ears, else from the shoulders / the body."""
    x1, y1, x2, y2 = [float(v) for v in p.box]
    h = y2 - y1
    sh = [p.kps[i] for i in (LSHO, RSHO) if p.kconf[i] >= 0.4]
    size = 0.13 * h
    if len(sh) == 2:
        size = max(size, 0.5 * math.hypot(float(sh[0][0] - sh[1][0]), float(sh[0][1] - sh[1][1])))
    size = min(size, 0.3 * h)
    pts = [p.kps[i] for i in range(5) if p.kconf[i] >= 0.35]
    if pts:
        return float(np.mean([q[0] for q in pts])), float(np.mean([q[1] for q in pts])), size
    return (float(np.mean([q[0] for q in sh])) if sh else (x1 + x2) / 2), y1 + 0.55 * size, size


HEADS = deque(maxlen=60)           # (time, {person: head}) of the last seconds: whose face is it on a later snapshot


def pics_from(p, now):
    """The person steps over the (first) line now. Pictures from before it are of somebody who had not come in yet, maybe
    never would: they are not used for this crossing, and not as face photos (the name may still come from them)."""
    for e in cnt_pending:                                    # a crossing just before keeps the picture it has
        if e["p"] is p:
            cross_photo(e, now)
    p.pic_from = now
    p.photo_jpg, p.photo_score, p.photo_at, p.photo_hires, p.photo_want = None, -1.0, 0.0, False, None
    if ALERTS is not None:
        ALERTS.drop_photos(p)
        ALERTS._st(p)["tries"] = 0


def pics_ok(p, t):
    """May a picture taken at time t be used for this person?"""
    if not CNT_LINES:
        return True
    a = getattr(p, "pic_from", None)
    return a is not None and a - 0.05 <= t <= max(a, getattr(p, "counted_at", 0.0)) + PICS_FOR


PICS_FOR = 15.0                    # face photos are taken this long after the line


def count_cross(p, x, y, now, frame=None):
    sides = p.__dict__.setdefault("cnt_side", {})
    far = p.__dict__.setdefault("cnt_far", {})        # deepest point reached on the current side, per line
    done = p.__dict__.setdefault("cnt_done", set())   # directions already counted for this person
    if getattr(p, "first_xy", None) is None:
        p.first_xy = (x, y)
    for i, l in enumerate(CNT_LINES):
        if l.get("checks"):
            way = gate_cross(p, i, l, x, y, now)
            if way:                               # all lines crossed: a real walk, so the same person may count again
                count_way(p, i, l, way, now, frame)
            continue
        d, t = line_side(l, x, y)
        if t < -CNT_ENDS or t > 1 + CNT_ENDS:                  # far beside the line: not crossing it
            continue
        side, old = (1 if d > 0 else -1), sides.get(i)
        over = p.__dict__.setdefault("cnt_over", {})
        if old is not None and abs(d) >= 0.003:                # stepping over the line: pictures count from here on
            if side == old:
                over.pop(i, None)
            elif i not in over:
                over[i] = now
                pics_from(p, now)
        if old is None:
            # first sighting: take the side even close to the line (at a door people appear right at it)
            if abs(d) >= 0.003:
                sides[i], far[i] = side, abs(d)
            continue
        if old == side:
            far[i] = max(far.get(i, 0.0), abs(d))
            continue
        if abs(d) < CNT_MARGIN:                                # on the line (jitter): no change
            continue
        deep = far.get(i, 0.0) >= CNT_DEPTH
        was_deep, came_far = deep or not p.trail or len(p.trail) <= 2, far.get(i, 0.0)
        sides[i], far[i] = side, abs(d)
        way = "in" if side == int(l.get("in", 1)) else "out"
        p.gate_from = over.pop(i, None)
        # counted on the very first glimpse at the line, and now walking the other way: that glimpse was wrong (body
        # partly hidden, feet in the wrong place). Take the wrong one back.
        wrong = [e for e in cnt_pending if e["p"] is p and e.get("weak") and now - e["t"] < 3 and e["dir"] != way
                 and e["line"] == str(l.get("id") or i)]
        for e in wrong:
            cnt_pending.remove(e)
            far[i] = max(far[i], CNT_DEPTH)       # if they do cross after all, that counts
            done.discard(e["dir"])
            if e["dir"] == "in":
                p.came_in = False
                for ev in [ev for ev in recent_in if ev["id"] == e["rid"]]:
                    recent_in.remove(ev)
            log.info("COUNT  person #%d: %s taken back, walked the other way", p.id, e["dir"].upper())
        if wrong and came_far < 2 * CNT_DEPTH:                 # only swaying at the line: nothing happened yet
            continue
        # standing on the line and swaying, or walking back and forth near it, is not a crossing:
        # the person must have been clearly on the other side, and each direction counts once per person
        if not was_deep or way in done:
            continue
        count_way(p, i, l, way, now, frame, weak=not deep)


def count_way(p, i, l, way, now, frame, weak=False):
    """Person p crossed line i: way = "in" / "out". weak: judged from the first two sightings only."""
    p.cnt_done.add(way)
    if way == "out" and not CFG.get("count_out", True):  # only people coming in are recorded
        return
    if way == "in" and not CFG.get("count_in", True):    # an OUT camera records only people going out
        return
    p.counted_at = now
    if getattr(p, "pic_from", None) is None:
        pics_from(p, now)
    line_id, jpg = str(l.get("id") or i), count_photos(p, frame)
    rid = "%d-%d-%s-%s" % (int(now * 1000), p.id, line_id, way)
    cnt_pending.append({"t": now, "line": line_id, "line_name": str(l.get("name") or ""), "dir": way, "p": p,
                        "jpg": jpg, "rid": rid, "weak": weak, "from": getattr(p, "gate_from", None) or now})
    if ALERTS is not None:
        ALERTS.save_faces(p, now)             # counted: now their face photos may be kept
    if way == "in":
        p.came_in = True                      # one entry per person: the "came in" replaces their "seen"
        seen_pending.pop(p.id, None)
        recent_in.append({"id": rid, "t": now, "pid": p.id, "line_name": str(l.get("name") or ""),
                          "jpg": jpg[0] if jpg else None})
    log.info("COUNT  person #%d went %s (%s)", p.id, way.upper(), l.get("name") or "line %d" % (i + 1))


def count_photos(p, frame):
    """Pictures of a crossing: the person (with some room around, for the face) and the whole camera view, as JPEG."""
    if frame is None or p.box is None:
        return None
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = [float(v) for v in p.box]
    bw, bh = x2 - x1, y2 - y1
    cx1, cy1 = int(max(0, x1 - 0.2 * bw)), int(max(0, y1 - 0.15 * bh))
    cx2, cy2 = int(min(w, x2 + 0.2 * bw)), int(min(h, y2 + 0.05 * bh))
    if cx2 - cx1 < 8 or cy2 - cy1 < 8:
        return None
    crop = frame[cy1:cy2, cx1:cx2]
    k = 960.0 / w if w > 960 else 1.0
    full = cv2.resize(frame, (int(w * k), int(h * k))) if k < 1 else frame
    return (cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tobytes(),
            cv2.imencode(".jpg", full, [cv2.IMWRITE_JPEG_QUALITY, 80])[1].tobytes())


# Each person's best photo for the People list: taken when the face shows (nose + both eyes seen by the pose model),
# the closer the better, cut from the camera's full-resolution snapshot (NVR: 1920x1080) instead of the small video.
def face_score(p):
    if p.kps is None or p.kconf is None:
        return 0.0
    pts = [kp(p, i, .5) for i in (NOSE, LEYE, REYE)]
    if pts[0] is not None and sum(q is None for q in pts) == 1:     # head bent down or turned: one eye is enough
        return 1000.0 + 0.2 * head_of(p)[2]
    if any(q is None for q in pts):
        return 0.0
    return 1000.0 + math.hypot(float(pts[1][0] - pts[2][0]), float(pts[1][1] - pts[2][1]))   # any face beats no face


def hires_photos(img, box, fw, fh):
    """The person cut from the full-resolution picture (box in video coordinates), and that picture at 1280 wide."""
    H, W = img.shape[:2]
    sx, sy = W / float(fw), H / float(fh)
    x1, y1, x2, y2 = box[0] * sx, box[1] * sy, box[2] * sx, box[3] * sy
    bw, bh = x2 - x1, y2 - y1           # more room than for a video frame: the snapshot comes a moment later
    cx1, cy1 = int(max(0, x1 - 0.3 * bw)), int(max(0, y1 - 0.2 * bh))
    cx2, cy2 = int(min(W, x2 + 0.3 * bw)), int(min(H, y2 + 0.1 * bh))
    if cx2 - cx1 < 16 or cy2 - cy1 < 16:
        return None
    k = 1280.0 / W if W > 1280 else 1.0
    full = cv2.resize(img, (int(W * k), int(H * k))) if k < 1 else img
    return (cv2.imencode(".jpg", img[cy1:cy2, cx1:cx2], [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tobytes(),
            cv2.imencode(".jpg", full, [cv2.IMWRITE_JPEG_QUALITY, 82])[1].tobytes())


_YUNET = None


def face_portrait(img, pid, fw, fh, asked):
    """This person's face in the full-resolution picture (they and the people around them may have moved on since), cut as
    a head-and-shoulders portrait; None when their face is not there. Never the face of somebody next to them."""
    global _YUNET
    H, W = img.shape[:2]
    sx, sy = W / float(fw), H / float(fh)
    hist = [(t, hs) for t, hs in HEADS if t >= asked - 1.5]
    own = [hs[pid] for _, hs in hist if pid in hs]
    if not own:
        return None
    r = 3.0 * max(q[2] for q in own)
    rx1, ry1 = int(max(0, (min(q[0] for q in own) - r) * sx)), int(max(0, (min(q[1] for q in own) - r) * sy))
    rx2, ry2 = int(min(W, (max(q[0] for q in own) + r) * sx)), int(min(H, (max(q[1] for q in own) + r) * sy))
    sub = img[ry1:ry2, rx1:rx2]
    if sub.shape[0] < 40 or sub.shape[1] < 40:
        return None
    if _YUNET is None:
        _YUNET = cv2.FaceDetectorYN.create(str(BASE / "models/face/face_detection_yunet_2023mar.onnx"), "", (320, 320), 0.6, 0.3, 20)
    k = min(2.0, 960.0 / max(sub.shape[:2]))
    small = cv2.resize(sub, (int(sub.shape[1] * k), int(sub.shape[0] * k)))
    _YUNET.setInputSize((small.shape[1], small.shape[0]))
    _, faces = _YUNET.detect(small)
    if faces is None or not len(faces):
        return None
    got, _ = FC.match_heads([(rx1 + (f[0] + f[2] / 2) / k, ry1 + (f[1] + f[3] / 2) / k) for f in faces], hist, sx, sy)
    if pid not in got:
        return None
    f = faces[got[pid]]
    return portrait(img, (rx1 + f[0] / k, ry1 + f[1] / k, f[2] / k, f[3] / k))


def portrait(img, face):
    """Head and shoulders around a face (x, y, w, h), so the people next to them are not in the small picture, and the
    whole camera view of that same moment, as JPEG."""
    H, W = img.shape[:2]
    fx, fy, fw_, fh_ = [float(v) for v in face]
    cx1, cy1 = int(max(0, fx - 1.2 * fw_)), int(max(0, fy - 0.8 * fh_))
    cx2, cy2 = int(min(W, fx + 2.2 * fw_)), int(min(H, fy + 3.6 * fh_))
    kf = 1280.0 / W if W > 1280 else 1.0
    full = cv2.resize(img, (int(W * kf), int(H * kf))) if kf < 1 else img
    return (cv2.imencode(".jpg", img[cy1:cy2, cx1:cx2], [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tobytes(),
            cv2.imencode(".jpg", full, [cv2.IMWRITE_JPEG_QUALITY, 82])[1].tobytes())


def _iou(a, b):
    ix, iy = max(0.0, min(a[2], b[2]) - max(a[0], b[0])), max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - ix * iy
    return ix * iy / u if u > 0 else 0.0


PHOTO_AFTER = 3.0                  # a crossing's photo: from the first line on, at most this long after the crossing


def cross_photo(e, now):
    """The picture of a crossing: the person's best face photo between the moment they stepped over the (first) line and a
    few seconds after the crossing, else the crossing itself. Never one from before the line."""
    p = e["p"]
    at, score, jpg = getattr(p, "photo_at", 0.0), getattr(p, "photo_score", -1.0), getattr(p, "photo_jpg", None)
    late = PHOTO_AFTER if score >= 2000 or ALERTS is None or ALERTS.faces is None else 0.3
    if jpg and score >= 1000 and score > e.get("face_score", 0) and e.get("from", e["t"]) - 0.05 <= at <= e["t"] + late:
        e["face"], e["face_score"], e["face_at"] = jpg, score, at
    return e.get("face") or e.get("jpg")


def better_photo(p, score, now):
    """Scores: below 1000 no face (size of the body); 1000 + distance of the eyes: body points of a face; 2000 + size: the
    face check found this very person's face there."""
    old = getattr(p, "photo_score", -1.0)
    if old < 1000 or score // 1000 != old // 1000:
        return score > old * 1.05 if old > 0 else True
    return score % 1000 > (old % 1000) * 1.1 and now - getattr(p, "photo_at", 0.0) >= 0.3


def photo_step(p, frame, now):
    if p.box is None or not pics_ok(p, now):
        return                                               # not over the line (yet): no picture
    fs = face_score(p)
    score = fs if fs else float((p.box[2] - p.box[0]) * (p.box[3] - p.box[1])) / 1e6
    better = better_photo(p, score, now)
    if better:
        p.photo_jpg, p.photo_score, p.photo_at = count_photos(p, frame), score, now
    want = getattr(p, "photo_want", None)
    # a full-resolution picture: at a better face moment, and once for anyone confirmed without one (a sharp body
    # photo beats the small video even when the face never shows)
    if SNAP is not None and not SNAP.disabled and ((better and fs) or (want is None and p.hits >= 2 and not getattr(p, "photo_hires", False))):
        SNAP.request()
        want = p.photo_want = (now, [float(v) for v in p.box], frame.shape[1], frame.shape[0], bool(better and fs))
    if want and SNAP is not None:
        img, t = SNAP.latest(since=want[0] - 0.05)
        if img is not None:
            p.photo_want = None
            # the full-resolution picture comes a moment later and the person may have moved: check what is in it
            jpg, what = None, ""
            if t - want[0] < 15:
                if want[4] or getattr(p, "photo_score", 0) >= 1000:              # wanted a face: find it there
                    jpg, what = face_portrait(img, p.id, want[2], want[3], want[0]), "face"
                elif _iou(want[1], [float(v) for v in p.box]) > 0.5:             # body photo: only if they stood still
                    jpg, what = hires_photos(img, want[1], want[2], want[3]), "body"
            if jpg:
                p.photo_jpg, p.photo_hires, p.photo_at = jpg, True, max(want[0], p.pic_from or 0.0) if CNT_LINES else want[0]
                p.photo_score += 0.5                                             # the same face, sharper: take it
                log.info("PHOTO  person #%d: sharp %s photo from the full-resolution picture", p.id, what)
            else:
                log.info("PHOTO  person #%d: not in the full-resolution picture any more (%.1fs later); kept the video photo", p.id, t - want[0] if t else -1)
        elif now - want[0] > 6:
            p.photo_want = None


# "Seen": everyone the counting camera sees for a moment (also without crossing a line), with their best picture.
SEEN_HITS = int(CNT.get("seen_hits", 5))        # sightings before a person is listed (5: no flickers)
SEEN_WAIT = float(CNT.get("seen_wait_s", 12))    # wait this long for the face name before writing the record
seen_pending = {}                                # person id -> {"t", "p", "jpg", "area", "shot"}


def inside_area(x, y):
    """Is the point (0..1 of the frame) on the INSIDE side of every counting line (the arrow side, as drawn)?"""
    for l in CNT_LINES:
        d, _ = line_side(l, x, y)
        if abs(d) < CNT_MARGIN or (1 if d > 0 else -1) != int(l.get("in", 1)):
            return False
    return True


def seen_step(p, frame, now):
    """List the person once they are confirmed AND inside the counted area (people passing outside the line are not
    listed); the record is written later, with their best photo (photo_step)."""
    if not CFG.get("seen", True):                      # OUT camera: no "seen" entries
        return
    if p.hits < SEEN_HITS or getattr(p, "seen_done", False) or getattr(p, "came_in", False) or p.box is None \
            or p.id in seen_pending:
        return
    fx, fy = float(p.box[0] + p.box[2]) / 2 / frame.shape[1], float(p.box[3]) / frame.shape[0]   # feet
    if not inside_area(fx, fy) or any(g["zone"] != 1 for g in getattr(p, "cnt_gate", {}).values()):   # or still between check lines
        return
    # only someone who came in through the door (first seen near a counting line) and walked in: people already inside,
    # walking around the room, are not listed again and again
    x0, y0 = getattr(p, "first_xy", None) or (fx, fy)
    near = any(abs(d) <= CNT_NEAR and -CNT_ENDS <= t <= 1 + CNT_ENDS for d, t in (line_side(l, x0, y0) for l in CNT_LINES))
    if near and math.hypot(fx - x0, fy - y0) >= 0.04:
        seen_pending[p.id] = {"t": now, "p": p}
        if getattr(p, "pic_from", None) is None:           # listed: from now on their pictures count
            pics_from(p, now)
            p.photo_jpg, p.photo_at = count_photos(p, frame), now
        if ALERTS is not None:
            ALERTS.save_faces(p, now)


def seen_flush(now):
    for pid, s in list(seen_pending.items()):
        p = s["p"]
        name = getattr(p, "staff_name", None)
        gone = now - p.last > 3
        if not (name or gone or now - s["t"] >= SEEN_WAIT):
            continue
        if getattr(p, "photo_want", None) is not None and not getattr(p, "photo_hires", False) and not gone \
                and now - s["t"] < SEEN_WAIT + 8:              # its sharp photo is on its way: wait for it
            continue
        del seen_pending[pid]
        p.seen_done = True
        at = datetime.fromtimestamp(s["t"])
        rec = {"id": "%d-%d-seen" % (int(s["t"] * 1000), pid), "at": at.strftime("%Y-%m-%d %H:%M:%S"), "line": "", "line_name": "",
               "dir": "seen", "pid": pid, "name": name}
        jpg = getattr(p, "photo_jpg", None)
        try:
            CNT_DIR.mkdir(exist_ok=True)
            if jpg:
                (CNT_DIR / (rec["id"] + ".jpg")).write_bytes(jpg[0])
                (CNT_DIR / (rec["id"] + "_f.jpg")).write_bytes(jpg[1])
                rec["photo"] = rec["same"] = True      # same: both pictures are of one moment
            with (CNT_DIR / ("%s.jsonl" % at.strftime("%Y%m%d"))).open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(rec) + "\n")
            log.info("SEEN   person #%d%s", pid, " (%s)" % name if name else "")
        except OSError as ex:
            log.warning("counter: could not save a sighting: %s", ex)


def count_flush(now):
    if not cnt_pending:
        return
    keep, confirm = [], CNT_CONFIRM
    for e in cnt_pending:
        photo = cross_photo(e, now)
        if e["p"].hits < confirm:                 # not yet a confirmed person: wait, drop it if it never becomes one
            if now - e["t"] < 2 * CNT_WAIT:
                keep.append(e)
            else:
                for ev in [ev for ev in recent_in if ev["id"] == e.get("rid")]:
                    recent_in.remove(ev)          # not a real person: take it off the live "came in" too
            continue
        name = getattr(e["p"], "staff_name", None)
        if e.get("weak") and now - e["t"] < 3:    # may still turn out to be a wrong first glimpse (count_cross)
            keep.append(e)
            continue
        if not name and now - e["t"] < CNT_WAIT:
            keep.append(e)
            continue
        if name and now - e["t"] < 1.5 and now - e["p"].last < 1:      # still in view: the name may be put right
            keep.append(e)
            continue
        if not name and ALERTS is not None:
            ALERTS.last_chance(e["p"], now)
            name = getattr(e["p"], "staff_name", None)
        at = datetime.fromtimestamp(e["t"])
        rec = {"id": e.get("rid") or "%d-%d-%s-%s" % (int(e["t"] * 1000), e["p"].id, e["line"], e["dir"]), "at": at.strftime("%Y-%m-%d %H:%M:%S"),
               "line": e["line"], "line_name": e["line_name"], "dir": e["dir"], "pid": e["p"].id, "name": name}
        try:
            CNT_DIR.mkdir(exist_ok=True)
            e["jpg"] = photo              # both pictures of that same moment: the person, and the whole camera view
            if e.get("jpg"):          # pictures first: the app imports the record once its line is there
                (CNT_DIR / (rec["id"] + ".jpg")).write_bytes(e["jpg"][0])
                (CNT_DIR / (rec["id"] + "_f.jpg")).write_bytes(e["jpg"][1])
                rec["photo"] = rec["same"] = True      # same: both pictures are of one moment
            with (CNT_DIR / ("%s.jsonl" % at.strftime("%Y%m%d"))).open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(rec) + "\n")
        except OSError as ex:
            log.warning("counter: could not save a crossing: %s", ex)
        day = at.strftime("%Y-%m-%d")
        if cnt_today["date"] != day:
            cnt_today.update(date=day, **{"in": 0, "out": 0})
        cnt_today[e["dir"]] += 1
    cnt_pending[:] = keep


# ------------------------------------------------------------------ analysis helpers
def kp(p, i, min_conf=0.4):
    return p.kps[i] if p.kconf[i] >= min_conf else None


def angle(a, b, c):
    ba, bc = a - b, c - b
    cosv = np.dot(ba, bc) / (np.linalg.norm(ba) * np.linalg.norm(bc) + 1e-6)
    return math.degrees(math.acos(np.clip(cosv, -1, 1)))


# posture rules (sitting / standing / ...) live in posture_rules.py, tested in tests/test_posture.py
CHAIRS = PR.ChairMemory(keep_s=float(RULES.get("chair_memory_s", 3600)))   # chairs stay known while someone sits on them


def posture(p, objs=(), frame_wh=None, hint=None):
    return PR.posture(p, list(objs) + CHAIRS.objs(), frame_wh, RULES, hint)


def classify_person(model, what, p, frame, now, every, imgsz=224):
    """A trained classifier on the person's picture (box + 10%), at most every `every` seconds per person; the last
    answer (label, confidence) is kept on the person and used while it is fresh."""
    if model is None:
        return None
    if now - p.__dict__.get(f"_{what}_t", 0.0) >= every:
        setattr(p, f"_{what}_t", now)
        x1, y1, x2, y2 = [float(v) for v in p.box]
        mx, my = (x2 - x1) * 0.1, (y2 - y1) * 0.1
        h, w = frame.shape[:2]
        crop = frame[max(0, int(y1 - my)):min(h, int(y2 + my)), max(0, int(x1 - mx)):min(w, int(x2 + mx))]
        if crop.size and min(crop.shape[:2]) >= 24:
            try:
                r = model.predict(crop, imgsz=imgsz, verbose=False)[0]
                setattr(p, f"_{what}", (r.names[int(r.probs.top1)], float(r.probs.top1conf)))
            except Exception as e:                     # never let it stop the camera AI
                log.debug("%s classifier: %s", what, e)
    return p.__dict__.get(f"_{what}") if now - p.__dict__.get(f"_{what}_t", 0.0) <= every * 3 else None


def posture_hint(p, frame, now):
    """The trained sitting / standing classifier (models/posture_cls.pt, tools/train_posture.py), if installed."""
    return classify_person(posture_cls, "cls", p, frame, now, float(RULES.get("posture_cls_every_s", 2.0)))


def activity_hint(p, frame, now):
    """The trained laptop / phone / other classifier (models/activity_cls.pt, tools/train_activity.py), if installed."""
    return classify_person(activity_cls, "act", p, frame, now, float(RULES.get("activity_cls_every_s", 2.0)),
                           int(RULES.get("activity_cls_imgsz", 224)))


def near_objects(p, objs):
    x1, y1, x2, y2 = p.box
    pw, ph = x2 - x1, y2 - y1
    hands = [k for k in (kp(p, LWRI, .3), kp(p, RWRI, .3)) if k is not None]
    head = kp(p, NOSE, .3)
    found = []
    for label, (ox1, oy1, ox2, oy2) in objs:
        if label not in NEAR_OBJECTS:
            continue
        oc = np.array([(ox1 + ox2) / 2, (oy1 + oy2) / 2])
        touch = any(np.linalg.norm(oc - hnd) < max(ox2 - ox1, oy2 - oy1) * 0.9 + pw * 0.15 for hnd in hands)
        at_head = head is not None and np.linalg.norm(oc - head) < ph * 0.3
        in_front = ox1 < x2 + pw * 0.3 and ox2 > x1 - pw * 0.3 and oy1 < y2 and oy2 > y1 + ph * 0.25
        act = NEAR_OBJECTS[label]
        if label == "cell phone" and at_head:
            found.append("talking on phone")
        elif label in ("cup", "bottle", "wine glass"):
            # held at the head (a mug on the desk can look close from above), and drinking counts now (camera plan)
            if at_head and touch and PLAN.drinking_ok() is not False:
                found.append("drinking")
        elif touch or (in_front and label in ("laptop", "keyboard", "book")):
            found.append(act)
    return list(dict.fromkeys(found))


FOOD = {"sandwich", "pizza", "donut", "banana", "apple", "cake", "fork", "spoon", "bowl", "hot dog", "orange", "carrot"}


def hand_at_mouth(p, objs, now):
    """Hand at the mouth -> eating / drinking / phone call, but ONLY with evidence:
    food, a cup or a phone at the mouth or in that hand. Repeated hand-to-mouth movements without visible food
    ("Eating (likely)") count only in a lunch area (rules.eat_likely_areas): at a desk they were mostly typing seen
    from above. A hand simply resting on the chin or face (thinking, leaning on the desk) is NOT eating."""
    near_mouth, mouth, scale = PR.hands_at_mouth(p, RULES.get("mouth_wrist_conf", 0.5))
    if mouth is None:
        return
    if not near_mouth:
        if p.mouth_near:
            p.mouth_away_since = now
        p.mouth_near = False
        return
    if not p.mouth_near and now - p.mouth_away_since >= 1.0:     # the hand came up again after >= 1 s away
        p.mouth_hits.append(now)
    p.mouth_near = True
    while p.mouth_hits and now - p.mouth_hits[0] > 60:
        p.mouth_hits.popleft()
    what = None
    for label, (ox1, oy1, ox2, oy2) in objs:
        oc = np.array([(ox1 + ox2) / 2, (oy1 + oy2) / 2])
        if not (np.linalg.norm(oc - mouth) < scale * 0.9 or any(np.linalg.norm(oc - w) < scale * 0.6 for w in near_mouth)):
            continue
        if label in ("cup", "bottle", "wine glass"):
            what = "Drinking"
            break
        if label == "cell phone":
            what = "On a phone call"
            break
        if label in FOOD:
            what = "Eating"
    eat_ok, drink_ok = PLAN.eating_ok(now), PLAN.drinking_ok(now)   # None = no plan: the area type decides
    if what == "Eating" and eat_ok is False or what == "Drinking" and drink_ok is False:
        what = None                                               # not a meal / tea time here (camera plan)
    likely = AREA in RULES.get("eat_likely_areas", ["lunch"]) if eat_ok is None else eat_ok
    if what is None and len(p.mouth_hits) >= 3 and likely:
        what = "Eating (likely)"                                  # repeated bites, food not visible (lunch area / meal time)
    if what:
        p.mouth_what, p.mouth_until = what, now + RULES.get("hold_seconds", 5)


def phone_pose(p, now):
    """Head down, both hands together in front of the chest, no laptop/keyboard: most likely looking at a phone.
    (Phones are small and often hidden in the hands, so the object model misses many of them.)"""
    ls, rs, nose = kp(p, LSHO, .4), kp(p, RSHO, .4), kp(p, NOSE, .4)
    lw, rw = kp(p, LWRI, .35), kp(p, RWRI, .35)
    ok = False
    if ls is not None and rs is not None and nose is not None and lw is not None and rw is not None:
        sw = max(np.linalg.norm(ls - rs), 1.0)
        sh_y = (ls[1] + rs[1]) / 2
        hips = [h for h in (kp(p, LHIP, .3), kp(p, RHIP, .3)) if h is not None]
        hip_y = float(np.mean([h[1] for h in hips])) if hips else sh_y + 2.2 * sw
        hy, hx = (lw[1] + rw[1]) / 2, (lw[0] + rw[0]) / 2
        desk = any(n in p.near for n in ("on laptop", "typing", "using computer"))
        ok = (np.linalg.norm(lw - rw) < 0.7 * sw                       # hands together
              and sh_y + 0.2 * sw < hy < hip_y + 0.3 * sw                # between chest and lap
              and abs(hx - (ls[0] + rs[0]) / 2) < 0.8 * sw               # in front of the body
              and nose[1] > sh_y - 0.45 * sw                             # head bent down
              and not desk)
    p.phone_pose_since = (p.phone_pose_since or now) if ok else None


def update_groups(pids, now):
    """People standing (or sitting away from a laptop) close together -> in a group conversation.
    Desk workers sitting side by side at their laptops are not a group."""
    ps = [people[i] for i in pids if i in people and people[i].box is not None]
    free = [p for p in ps if p.posture == "standing" or not any(n in p.near for n in ("on laptop", "typing", "using computer"))]
    for a in free:
        n = 1
        ax, aw, ah, ab = (a.box[0] + a.box[2]) / 2, a.box[2] - a.box[0], a.box[3] - a.box[1], a.box[3]
        for b in free:
            if b is a:
                continue
            bx, bw, bh, bb = (b.box[0] + b.box[2]) / 2, b.box[2] - b.box[0], b.box[3] - b.box[1], b.box[3]
            if min(ah, bh) < 0.6 * max(ah, bh):                       # very different size = different depth
                continue
            if abs(ax - bx) < 1.6 * (aw + bw) / 2 and abs(ab - bb) < 0.35 * max(ah, bh):
                n += 1
        a.group_n = n
        a.group_since = (a.group_since or now) if n >= 2 else None
    for p in ps:
        if p not in free:
            p.group_n, p.group_since = 0, None


def crop(frame, box, pad=0.15):
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = box
    px, py = (x2 - x1) * pad, (y2 - y1) * pad
    x1, y1 = int(max(0, x1 - px)), int(max(0, y1 - py))
    x2, y2 = int(min(w, x2 + px)), int(min(h, y2 + py))
    return frame[y1:y2, x1:x2] if x2 - x1 > 20 and y2 - y1 > 20 else None


def run_face(p, frame, now):
    face_lm, mp = face_mp
    c = crop(frame, (p.box[0], p.box[1], p.box[2], p.box[1] + (p.box[3] - p.box[1]) * 0.45), 0.1)
    if c is None:
        return
    res = face_lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(c, cv2.COLOR_BGR2RGB)))
    if not res.face_landmarks:
        p.attention = "face not visible"
        return
    H, W = frame.shape[:2]
    bx1, by1, bx2, by2 = p.box[0], p.box[1], p.box[2], p.box[1] + (p.box[3] - p.box[1]) * 0.45
    ox, oy = max(0, bx1 - (bx2 - bx1) * 0.1), max(0, by1 - (by2 - by1) * 0.1)        # same as crop()
    pts = np.array([(l.x * c.shape[1] + ox, l.y * c.shape[0] + oy) for l in res.face_landmarks[0]])
    p.face_box, p.face_at = (*pts.min(0), *pts.max(0)), now
    bs = {b.category_name: b.score for b in res.face_blendshapes[0]}
    closed = (bs.get("eyeBlinkLeft", 0) + bs.get("eyeBlinkRight", 0)) / 2 > 0.55
    if closed:
        p.eyes_closed_since = p.eyes_closed_since or now
        p.drowsy = now - p.eyes_closed_since >= RULES["drowsy_seconds"]
    else:
        p.eyes_closed_since, p.drowsy = None, False
    p.talking = bs.get("jawOpen", 0) > 0.25
    m = np.array(res.facial_transformation_matrixes[0])
    yaw = math.degrees(math.atan2(m[0, 2], m[2, 2]))
    pitch = math.degrees(math.asin(-np.clip(m[1, 2], -1, 1)))
    p.attention = "looking down" if pitch < -20 else "looking away" if abs(yaw) > 30 else "looking ahead"


def run_gesture(p, frame):
    rec, mp = gest_mp
    c = crop(frame, p.box, 0.1)
    if c is None:
        return
    res = rec.recognize(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(c, cv2.COLOR_BGR2RGB)))
    names = [g[0].category_name for g in res.gestures if g and g[0].score > 0.6 and g[0].category_name != "None"]
    p.gesture = ", ".join(n.replace("_", " ").lower() for n in names)


def run_movinet(p, frame):
    runner, labels, init, shape = movinet
    if p.mov_states is None:                        # person seen before MoViNet finished loading
        p.mov_states = dict(init)
    c = crop(frame, p.box, 0.1)
    if c is None:
        return
    size = int(shape[-2])
    img = cv2.resize(cv2.cvtColor(c, cv2.COLOR_BGR2RGB), (size, size)).astype(np.float32) / 255.0
    out = runner(**p.mov_states, image=img[None, None])
    logits = out.pop("logits")[0]
    p.mov_states = out
    prob = np.exp(logits - logits.max()); prob /= prob.sum()
    for i in np.argsort(prob)[::-1][:5]:            # best label that makes sense in a cabin
        if labels[i].startswith(("eating", "dining", "drinking")):     # meals: the camera plan, else the area type
            ok = PLAN.drinking_ok() if labels[i].startswith("drinking") else PLAN.eating_ok()
            if not (AREA in RULES.get("eat_likely_areas", ["lunch"]) if ok is None else ok):
                continue                            # food not seen: at a desk this is typing / leaning on a hand
        if labels[i] in CABIN_ACTIONS and prob[i] > 0.40:
            p.action, p.action_conf = labels[i], float(prob[i])
            return
    p.action, p.action_conf = "", 0.0


alias = {}                 # tracker id -> person id after re-identification


def iou(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter + 1e-6)


def look_of(frame, box, kps, kconf):
    """Colours of the upper and lower clothes, as one list of shares: to tell people apart who stand close together."""
    x1, y1, x2, y2 = [float(v) for v in box]
    w, h = x2 - x1, y2 - y1
    ok = lambda *ix: all(kconf[i] >= 0.4 for i in ix)
    if ok(LSHO, RSHO, LHIP, RHIP):
        px, py = [float(kps[i][0]) for i in (LSHO, RSHO, LHIP, RHIP)], [float(kps[i][1]) for i in (LSHO, RSHO, LHIP, RHIP)]
        cx, half = sum(px) / 4, max(0.12 * w, 0.3 * (max(px) - min(px)))
        parts = [(cx - half, min(py) + 0.1 * (max(py) - min(py)), cx + half, max(py))]
        hx, hy = (px[2] + px[3]) / 2, (py[2] + py[3]) / 2
    else:
        parts = [(x1 + 0.3 * w, y1 + 0.2 * h, x2 - 0.3 * w, y1 + 0.48 * h)]
        hx, hy = (x1 + x2) / 2, y1 + 0.55 * h
    parts.append((hx - 0.15 * w, hy, hx + 0.15 * w, min(y2, hy + 0.25 * h)))
    out = []
    H, W = frame.shape[:2]
    for a, b, c, d in parts:
        patch = frame[int(max(0, b)):int(min(H, d)), int(max(0, a)):int(min(W, c))]
        if patch.shape[0] < 6 or patch.shape[1] < 4:
            return None
        hsv = cv2.cvtColor(cv2.resize(patch, (24, 32), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2HSV)
        grey = hsv[..., 1] < 45                                  # white / grey / black: the hue says nothing
        col = cv2.calcHist([hsv], [0, 2], (~grey).astype(np.uint8), [12, 3], [0, 180, 0, 256])
        col = 0.5 * col + 0.25 * np.roll(col, 1, 0) + 0.25 * np.roll(col, -1, 0)         # a little softer: light changes
        g = cv2.calcHist([hsv], [2], grey.astype(np.uint8), [6], [0, 256])
        g = 0.6 * g + 0.2 * np.r_[g[:1], g[:-1]] + 0.2 * np.r_[g[1:], g[-1:]]
        v = np.r_[col.ravel(), g.ravel()]
        out.append(v / (v.sum() + 1e-6))
    return np.sqrt(np.concatenate(out) / 2)


def same_look(a, b):
    """0 = different clothes .. 1 = the same; None when one of them was never seen well."""
    return None if a is None or b is None else float(a @ b)


def reidentify(box, now, look=None):
    """A new track ID close to where a confirmed person was recently lost, with the same clothes, is that same person.
    ByteTrack often loses people behind chairs / monitors / other people and gives a new ID. Without looking at the clothes
    the next person through a door became the one before (30 Dec: two people's faces and names in one entry)."""
    best, best_score = None, 0.0
    longest = min(RULES.get("reid_seconds", 20), 2.0 if CNT_LINES else 1e9)    # at a door it is the next person after that
    for q in people.values():
        gap = now - q.last
        if q.box is None or gap <= 0 or gap > longest or q.hits < SCH.get("confirm_frames", 3):
            continue
        w = max(1.0, q.box[2] - q.box[0])
        dist = math.hypot((box[0] + box[2] - q.box[0] - q.box[2]) / 2, (box[1] + box[3] - q.box[1] - q.box[3]) / 2) / w
        near = iou(box, q.box)
        like = same_look(look, getattr(q, "look", None))
        if like is None and CNT_LINES and (gap > 1.0 or near < 0.5):
            continue
        if like is not None and like < (LOOK_SAME - 0.25 if not CNT_LINES else LOOK_SAME - 0.1 if gap < 0.6 and near >= 0.6 else LOOK_SAME):
            continue
        score = near + max(0.0, 1 - dist) * 0.5
        # covered by somebody for a moment while walking on: a little further away, when the clothes are clearly the same
        walked = like is not None and like >= LOOK_SAME + 0.05 and gap < 2.5 and dist < 0.5 + 0.8 * gap
        if (near >= 0.3 or dist < 0.5 or walked) and score + (0.1 if walked else 0.0) > best_score:
            best, best_score = q, score + (0.1 if walked else 0.0)
    return best


def still_same(p, frame, box, kps, kconf, now):
    """The tracker found a lost person again under the same number: is it them? It only compares places, so the next person
    in the doorway got the number, the name and the faces of the one before."""
    if not CNT_LINES or now - p.last < max(0.35, 2.5 / max(fps_now, 0.5)) or getattr(p, "look", None) is None:
        return True
    like = same_look(look_of(frame, box, kps, kconf), p.look)
    return like is None or like >= LOOK_SAME - 0.1


LOOK_SAME = 0.80                   # same_look() from here on: the same clothes
NEW_ID = [1000000]                 # numbers of people split off from a track (the tracker's own numbers stay far below)


def look_step(seen, frame, now):
    """Remember what everybody wears (not while someone covers them), and undo a swap: when two people pass close to each
    other the tracker sometimes hands each one's number to the other. Afterwards both wear the other's clothes."""
    ps = [people[i] for i in seen if i in people]
    for i, p in enumerate(ps):
        for q in ps[i + 1:]:
            if iou(p.box, q.box) > 0.12:
                for a, b in ((p, q), (q, p)):
                    a.__dict__.setdefault("met", {}).setdefault(b.id, {"from": now, "votes": 0, "n": 0})["at"] = now
    for p in ps:
        met = p.__dict__.setdefault("met", {})
        for k in [k for k, m in met.items() if now - m["at"] > 3]:
            del met[k]
        p.look_now = None if any(now - m["at"] < 0.15 for m in met.values()) else look_of(frame, p.box, p.kps, p.kconf)
        if p.look_now is not None and not met and not CNT_LINES:      # a room: light and falls change the colours too
            old = getattr(p, "look", None)
            p.look = p.look_now if old is None else (lambda v: v / (np.linalg.norm(v) + 1e-9))(0.85 * old + 0.15 * p.look_now)
        elif p.look_now is not None and not met:
            old = getattr(p, "look", None)
            # suddenly other clothes for a few pictures in a row: the track jumped to somebody else
            p.changed = getattr(p, "changed", 0) + 1 if old is not None and same_look(old, p.look_now) < 0.5 else 0
            if p.changed:
                if p.changed >= 4:
                    p.changed = 0
                    n = split_person(p, now, now - 4 / max(fps_now, 2.0))
                    n.look = p.look_now
                    seen[seen.index(p.id)] = n.id
                continue
            p.look = p.look_now if old is None else (lambda v: v / (np.linalg.norm(v) + 1e-9))(0.85 * old + 0.15 * p.look_now)
    for i, p in enumerate(ps):
        for q in ps[i + 1:]:
            m = p.met.get(q.id)
            if m is None or m["n"] >= 8 or any(x is None for x in (p.look_now, q.look_now, getattr(p, "look", None), getattr(q, "look", None))):
                continue
            straight = same_look(p.look_now, p.look) + same_look(q.look_now, q.look)
            crossed = same_look(p.look_now, q.look) + same_look(q.look_now, p.look)
            m["n"] += 1
            m["votes"] += 1 if crossed > straight + 0.15 else -1 if straight > crossed else 0
            if m["votes"] >= 3:
                swap_people(p, q, m["from"], now)
                p.met.clear(), q.met.clear()
            elif m["votes"] <= -3:                          # clearly nobody changed places
                p.met.pop(q.id, None), q.met.pop(p.id, None)


def swap_people(p, q, since, now):
    """p and q changed numbers when they met: give each their own track (place, body points, path, line state) back.
    What happened before they met (counted, photographed) was right and stays."""
    had = {o.id: set(getattr(o, "cnt_done", ())) if getattr(o, "counted_at", 0.0) < since else set() for o in (p, q)}
    for k in ("box", "kps", "kconf", "trail", "cnt_gate", "cnt_side", "cnt_far", "cnt_over"):
        a, b = p.__dict__.pop(k, None), q.__dict__.pop(k, None)
        if b is not None:
            p.__dict__[k] = b
        if a is not None:
            q.__dict__[k] = a
    for keys in (("photo_at", "photo_jpg", "photo_score", "photo_hires", "photo_want"), ("pic_from", "gate_from"),
                 ("counted_at", "came_in", "cnt_done")):
        a, b = ({k: o.__dict__.pop(k) for k in keys if k in o.__dict__} for o in (p, q))
        new_a, new_b = (a.get(keys[0]) or 0.0) >= since, (b.get(keys[0]) or 0.0) >= since
        done = [set((a if not new_a else {}).get("cnt_done", ())) | set((b if new_b else {}).get("cnt_done", ())),
                set((b if not new_b else {}).get("cnt_done", ())) | set((a if new_a else {}).get("cnt_done", ()))]
        p.__dict__.update({**({} if new_a else a), **(b if new_b else {})})
        q.__dict__.update({**({} if new_b else b), **(a if new_a else {})})
        if "cnt_done" in keys:
            p.cnt_done, q.cnt_done = done
    for tid, pid in list(alias.items()) + [(i, i) for i in (p.id, q.id) if i not in alias]:
        if pid in (p.id, q.id):
            alias[tid] = q.id if pid == p.id else p.id
    for e in list(cnt_pending):
        if e["p"] in (p, q):
            if e["t"] >= since:                              # counted under the wrong number meanwhile
                e["p"] = q if e["p"] is p else p
                if e["dir"] in had[e["p"].id] and not any(l.get("checks") for l in CNT_LINES):
                    take_back(e)                             # that one had crossed already: only the numbers moved
            elif e.get("face_at", 0.0) >= since:             # their own crossing, with a picture of the other one
                e["face"], e["face_score"], e["face_at"] = None, 0, 0.0
    swap_gates(p, q, since)
    log.info("SWAP  person #%d and #%d changed numbers when they met: put right", p.id, q.id)


def swap_gates(p, q, since):
    """After a swap: on which side of the check lines each of them was before they met is their own again."""
    for i in set(getattr(p, "cnt_gate", {})) & set(getattr(q, "cnt_gate", {})):
        g, h = p.cnt_gate[i], q.cnt_gate[i]
        own_h, own_g = [x.get("was") if x.get("turned", 0.0) >= since else x["zone"] for x in (g, h)]      # q's, p's
        if (g["from"] or 0.0) < since and (h["from"] or 0.0) < since:
            g["from"], h["from"] = h["from"], g["from"]
        for who, x, own in ((p, g, own_g), (q, h, own_h)):
            if x.get("turned", 0.0) < since:
                x["zone"] = own
            elif own is not None and x["zone"] == own:       # they were on that side all along: nobody crossed there
                line = str(CNT_LINES[i].get("id") or i)
                for e in [e for e in cnt_pending if e["p"] is who and e["t"] >= since and e["line"] == line]:
                    take_back(e)
                    who.cnt_done.discard(e["dir"])
                    if e["dir"] == "in":
                        who.came_in = False


def take_back(e):
    """A crossing that was only two people changing numbers: nobody walked over the line there."""
    cnt_pending.remove(e)
    for ev in [ev for ev in recent_in if ev["id"] == e.get("rid")]:
        recent_in.remove(ev)
    log.info("COUNT  person #%d: %s taken back, it was a change of numbers", e["p"].id, e["dir"].upper())


def split_person(p, now, since=None):
    """The faces (or, with since, the clothes) of this track now belong to somebody else: from here on it is a new person."""
    st = ALERTS._st(p) if ALERTS is not None else {"odd": []}
    odd, st["odd"] = st["odd"][-2:] if since is None else [], []
    since = odd[0][0] if since is None else since
    NEW_ID[0] += 1
    n = people[NEW_ID[0]] = Person(NEW_ID[0], now)
    for k in ("box", "kps", "kconf", "hits", "first_xy", "cnt_gate", "cnt_side", "cnt_far", "cnt_over", "gate_from", "posture"):
        if k in p.__dict__:
            n.__dict__[k] = p.__dict__[k]
    if "_fall" in p.__dict__:                                # somebody falling must not start again as "never seen upright"
        n._fall = dict(p._fall)
    n.posture_hist.extend(p.posture_hist)
    n.trail.extend(p.trail)
    if any(g["from"] is not None for g in getattr(n, "cnt_gate", {}).values()):
        n.pic_from = since                                   # on their way over the lines now
    if n.hits >= SCH.get("confirm_frames", 3):
        stats["unique"].add(n.id)
        event_log("enter", n)
    p.cnt_gate, p.cnt_side, p.cnt_far, p.cnt_over = {}, {}, {}, {}
    if odd:
        ALERTS._st(n).update(vecs=[o[1] for o in odd], ws=[o[2] for o in odd], good=sum(o[2] >= 1 for o in odd))
    for tid, pid in list(alias.items()) + ([(p.id, p.id)] if p.id not in alias else []):
        if pid == p.id:
            alias[tid] = n.id
    for e in cnt_pending:
        if e["p"] is not p:
            continue
        if e["t"] >= since:                                  # it was the new person who crossed
            e["p"] = n
            n.__dict__.setdefault("cnt_done", set()).add(e["dir"])
            getattr(p, "cnt_done", set()).discard(e["dir"])
            n.counted_at, n.pic_from, p.counted_at, p.pic_from = e["t"], max(since, e.get("from", since)), 0.0, None
            if e["dir"] == "in":
                n.came_in, p.came_in = True, False
        elif e.get("face_at", 0.0) >= since - 0.3:
            e["face"], e["face_score"], e["face_at"] = None, 0, 0.0
    if getattr(p, "photo_at", 0.0) >= since - 0.3:           # that picture shows the new person
        p.photo_jpg, p.photo_score = None, -1.0
    p.last = min(p.last, since)
    log.info("SPLIT  track of person #%d is somebody else now: person #%d", p.id, n.id)
    return n


def run_ppe(p, frame):
    return A.run_ppe(ppe_model, frame, p.box, p.ppe, PPE)


def run_gender(p, frame):
    p.gender_at = time.time()
    fb = p.face_box if time.time() - p.face_at < 3 else p.ppe.face
    r = gender_model(frame, fb)
    if r:
        p.gender_votes.append(r[:2])
        p.age_est = r[3]
        return r[2]
    return 0.0


def run_cloth(p, frame):
    res, ms = A.run_clothing(seg_model, frame, p.box, CLO)
    p.clothing_at = time.time()
    legs = any(kp(p, h, .5) is not None and kp(p, k, .5) is not None for h, k in ((LHIP, LKNE), (RHIP, RKNE)))
    if res and not legs:                            # legs hidden (desk / chair): a "lower garment" would be a guess
        res.pop("lower", None)
    if res:                                         # keep the last good result if this view was poor
        p.clothing = res
    return ms


# ------------------------------------------------------------------ drawing
COLORS = [(255, 128, 0), (0, 200, 255), (200, 0, 255), (0, 220, 120), (255, 60, 60), (60, 60, 255), (220, 220, 0)]


OBJ_COLORS = {}


def obj_color(label):
    if label not in OBJ_COLORS:
        h = (sum(map(ord, label)) * 37) % 180
        OBJ_COLORS[label] = tuple(int(v) for v in cv2.cvtColor(np.uint8([[[h, 160, 230]]]), cv2.COLOR_HSV2BGR)[0, 0])
    return OBJ_COLORS[label]


def put_label(frame, text, x, y, bg, fg=(0, 0, 0), scale=0.45):
    (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, scale, 1)
    x, y = max(0, int(x)), max(th + 4, int(y))
    cv2.rectangle(frame, (x, y - th - 4), (x + tw + 6, y + 3), bg, -1)
    cv2.putText(frame, text, (x + 3, y), cv2.FONT_HERSHEY_SIMPLEX, scale, fg, 1, cv2.LINE_AA)


def seen_window(base):
    """How long ago a person may have been seen and still count as in view. At least `base` seconds, but
    ~2.5 frames at the current frame rate: with several AI cameras a slot can drop to 0.2 fps (a frame every
    5 s), and a fixed 1 s window then showed IN CABIN 0 and no person boxes at all."""
    return max(base, min(30.0, 2.5 / max(fps_now, 0.05)))


def draw(frame, objs):
    h, w = frame.shape[:2]
    if VIDEO["sub"]:
        put_label(frame, "Sub-stream: main stream is coming back", 8, h - 10, (0, 190, 255), scale=0.45 * max(1.0, w / 1280))
    for name, poly in (OBJ.get("zones") or {}).items():               # zones
        pts = np.array([[x * w, y * h] for x, y in poly], np.int32)
        cv2.polylines(frame, [pts], True, (0, 255, 255), 1)
        put_label(frame, f"zone: {name}", pts[:, 0].min(), pts[:, 1].min() + 14, (0, 200, 200))
    for d in objects_detail:                                           # objects: box + label + conf + track id
        x1, y1, x2, y2 = map(int, d["box"])
        col = obj_color(d["label"])
        cv2.rectangle(frame, (x1, y1), (x2, y2), col, 1)
        put_label(frame, f"{d['label']} {d['conf']:.2f}" + (f" #{d['id']}" if d["id"] is not None else ""),
                  x1, y1 - 2, col, scale=0.4)
    for p in people.values():
        if p.box is None or time.time() - p.last > seen_window(1.0):
            continue
        col = COLORS[p.id % len(COLORS)]
        x1, y1, x2, y2 = map(int, p.box)
        cv2.rectangle(frame, (x1, y1), (x2, y2), col, 2)
        actions = FEAT.get("actions", True)
        if actions:
            for a, b in SKELETON:
                if p.kconf[a] > .4 and p.kconf[b] > .4:
                    cv2.line(frame, tuple(map(int, p.kps[a])), tuple(map(int, p.kps[b])), col, 2)
        pts = [tuple(map(int, t)) for t in p.trail]
        for i in range(1, len(pts)):
            cv2.line(frame, pts[i - 1], pts[i], col, 1)
        if not actions:
            put_label(frame, getattr(p, "staff_name", None) or f"#{p.id}", x1, max(y1, 34) + 18, col, scale=0.5)
            continue
        for lab, conf, (bx1, by1, bx2, by2) in p.ppe.boxes if time.time() - p.ppe.at < 6 else []:
            cv2.rectangle(frame, (int(bx1), int(by1)), (int(bx2), int(by2)), (0, 255, 0), 2)
            put_label(frame, f"{lab} {conf:.2f}", bx1, by1 - 2, (0, 255, 0), scale=0.4)
        mins = int((time.time() - p.first) // 60)
        ppe = [f"{x['item']} {x['conf']:.2f}" if x["state"] == "seen" else f"{x['item']}: {x['state']}"
               for x in p.ppe_list()]
        who = getattr(p, "staff_name", None)
        lines = [f"{who} | {p.doing()}" if who else f"#{p.id} {p.doing()}", f"{mins} min" + (f" | {p.gesture}" if p.gesture else "")
                 + ("  DROWSY" if p.drowsy else "")]
        if ppe:
            lines.append("PPE: " + ", ".join(ppe))
        if p.clothing:
            lines.append(p.clothing_text())
        ly = max(y1, 34)                                   # below the header bar: a name at the top edge stays readable
        for i, t in enumerate(lines[:5]):
            put_label(frame, t, x1, ly + 18 + i * 18, col, scale=0.5)
    if TMON is not None:
        TM.draw_tables(frame, TMON)
    n = sum(1 for p in people.values() if time.time() - p.last < seen_window(1.0) and p.hits >= SCH.get("confirm_frames", 3))
    cv2.rectangle(frame, (0, 0), (w, 30), (0, 0, 0), -1)
    cv2.putText(frame, f"{datetime.now():%H:%M:%S}   IN CABIN: {n}   peak {stats['peak']}   "
                f"visitors today {len(stats['unique'])}   {fps_now:.1f} fps", (8, 21),
                cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 1, cv2.LINE_AA)
    cnt = object_counts(objects_detail)                                # object counts bar (bottom)
    if cnt:
        txt = "OBJECTS: " + "  ".join(f"{k} {v}" for k, v in cnt.most_common())
        cv2.rectangle(frame, (0, h - 28), (w, h), (0, 0, 0), -1)
        cv2.putText(frame, txt[:110], (8, h - 9), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (120, 255, 255), 1, cv2.LINE_AA)
    return frame


# ------------------------------------------------------------------ model manager
def cpu_temp():
    try:
        return int(Path("/sys/class/thermal/thermal_zone0/temp").read_text()) / 1000
    except Exception:
        return 0.0


class ModelManager:
    """Decides which model runs when, based on people present, what they are doing and Pi temperature."""

    def __init__(self):
        self.mode, self.temp, self.heat = "IDLE", 0.0, "ok"
        self.last_seen_person = 0.0
        self.last_temp_read = 0.0
        self.turn = 0
        self.plan = {}

    def update(self, n_people, now):
        if now - self.last_temp_read > 5:
            self.temp, self.last_temp_read = cpu_temp(), now
            heat = "hot" if self.temp >= SCH.get("temp_hot", 83) else \
                   "warm" if self.temp >= SCH.get("temp_warm", 78) else "ok"
            if heat != self.heat:
                log.info("TEMP %.1f C -> %s (%s)", self.temp, heat.upper(),
                         {"ok": "all models normal", "warm": "heavy models every 2nd turn",
                          "hot": "heavy models paused"}[heat])
                self.heat = heat
        if n_people:
            self.last_seen_person = now
        mode = "ACTIVE" if now - self.last_seen_person < SCH.get("idle_after", 10) else "IDLE"
        if mode != self.mode:
            log.info("MODE  %s -> %s", self.mode, mode)
            self.mode = mode

    def sleep_time(self, loop_started):
        """IDLE: look for people once per interval. ACTIVE: cap the frame rate (cooler Pi);
        when hot, cap it lower still."""
        if self.mode == "IDLE":
            target = SCH.get("idle_interval", 1.0)
        else:
            target = 1.0 / SCH.get("max_fps", 3)
            if self.heat == "hot":
                target *= 2
        return max(0.0, target - (time.time() - loop_started))

    def objects_due(self, frame_no):
        # Objects keep running when hot (less often): the firmware already caps the Pi at ~85 C, and pausing
        # them left the dashboard with no objects at all on a warm day.
        every = OBJ.get("every", MOD["objects_every"]) * {"ok": 1, "warm": 2, "hot": 3}[self.heat]
        return self.mode == "ACTIVE" and obj_model is not None and frame_no % every == 0

    def heavy_tasks(self, p):
        """Which heavy per-person models to run for this person now, and why others are skipped."""
        self.turn += 1
        run, skip = [], {}
        if self.heat == "hot":
            skip["all heavy"] = f"Pi hot {self.temp:.0f}C"
        elif self.heat == "warm" and self.turn % 2:
            skip["all heavy"] = f"Pi warm {self.temp:.0f}C (every 2nd turn)"
        else:
            facing = all(kp(p, i, .5) is not None for i in (NOSE, LEYE, REYE))
            big = (p.box[2] - p.box[0]) > 60
            if face_mp is None:
                skip["face"] = "not installed"
            elif not facing:
                skip["face"] = "not facing camera"
            elif not big:
                skip["face"] = "too far"
            else:
                run.append("face")
            hands_up = any(kp(p, w_, .4) is not None and kp(p, e, .4) is not None and kp(p, w_, .4)[1] < kp(p, e, .4)[1]
                           for w_, e in ((LWRI, LELB), (RWRI, RELB)))
            if gest_mp is None:
                skip["gesture"] = "not installed"
            elif not (hands_up or p.hand_raised):
                skip["gesture"] = "hands down"
            else:
                run.append("gesture")
            due_ppe = time.time() - p.ppe.at >= PPE.get("every_s", 4)
            due_clo = time.time() - p.clothing_at >= CLO.get("every_s", 20)
            tall = (p.box[3] - p.box[1]) >= PPE.get("min_person_px", 120)
            if ppe_model is None:
                skip["ppe"] = "not installed"
            elif not due_ppe:
                skip["ppe"] = "recent result reused"
            else:
                run.append("ppe")
            if seg_model is None:
                skip["clothing"] = "not installed"
            elif not tall:
                skip["clothing"] = "person too small / hidden"
            elif not due_clo:
                skip["clothing"] = "recent result reused"
            elif "ppe" in run:
                skip["clothing"] = "next turn (one new model per frame)"
            else:
                run.append("clothing")
            fb = p.face_box if time.time() - p.face_at < 3 else p.ppe.face if time.time() - p.ppe.at < 6 else None
            if gender_model is None:
                skip["gender"] = "off"
            elif fb is None or (fb[3] - fb[1]) < GEN.get("min_face_px", 45):
                skip["gender"] = "face not clearly visible"
            elif time.time() - p.gender_at < GEN.get("every_s", 6):
                skip["gender"] = "recent result reused"
            else:
                run.append("gender")
            if movinet is None:
                skip["activity"] = "not installed"
            elif p.moving and p.posture == "standing":
                skip["activity"] = "walking (already known)"
            else:
                run.append("activity")
        self.plan = {"mode": self.mode, "temp": round(self.temp, 1), "heat": self.heat, "person": p.id,
                     "ran": run, "skipped": skip}
        return run


MM = None


# ------------------------------------------------------------------ smart table
def table_step(frame, now, seen):
    """Runs the already-loaded YOLO11n on the enlarged table crop every scan_every_s seconds - also in
    IDLE mode, so food left on an empty table is noticed - and feeds table_monitor every loop."""
    h, w = frame.shape[:2]
    scan_s = float(TBL.get("scan_every_s", 2.0)) * (2 if MM.heat == "warm" else 1)
    if obj_model is not None and MM.heat != "hot" and now - table_cache["t"] >= scan_s:
        t0, dets = time.perf_counter(), []
        for _, x1, y1, x2, y2 in TMON.crop_regions(w, h):
            r = obj_model.predict(frame[y1:y2, x1:x2], imgsz=int(TBL.get("crop_imgsz", 640)),
                                  conf=float(TBL.get("detect_conf", 0.25)), verbose=False)[0]
            for c, cf, b in zip(r.boxes.cls.tolist(), r.boxes.conf.tolist(), r.boxes.xyxy.cpu().numpy()):
                dets.append({"label": r.names[int(c)], "conf": float(cf),
                             "box": [b[0] + x1, b[1] + y1, b[2] + x1, b[3] + y1]})
        table_cache.update(t=now, dets=dets)
        timing("table_crop", (time.perf_counter() - t0) * 1000)
    if now - table_cache["t"] > scan_s * 3:            # scans paused (hot) and cache too old: no object evidence
        objs = []
    else:
        objs = table_cache["dets"] + [{"label": d["label"], "conf": d["conf"], "box": list(d["box"])}
                                      for d in objects_detail if not d.get("src")]
    with lock:
        ppl = [{"id": pid, "box": list(people[pid].box), "kps": people[pid].kps, "kconf": people[pid].kconf,
                "posture": people[pid].posture, "conf": 1.0,
                "gender": A.gender_summary(people[pid].gender_votes, GEN) if gender_model else None,
                # strong: food in hand (near_objects) or activity model says eating/dining
                "eating": "eating" in people[pid].near or any(w in (people[pid].action or "") for w in ("eating", "dining")),
                # weak: hand at mouth (only counts while food is on the table)
                "eating_hint": time.time() < people[pid].mouth_until and people[pid].mouth_what == "Eating"}
               for pid in seen if pid in people]
    if IDM is not None:                       # numbers come from identity_step (runs for everyone)
        for q in ppl:
            q["person_no"] = IDM.person_no(q["id"])
    if HM is not None and MM.heat != "hot":
        t0 = time.perf_counter()
        for q in ppl:                       # check each person about once per second, hold a hit for 5 s
            last, until = hm_last.get(q["id"], (0.0, 0.0))
            if now - last >= float(TBL.get("eating_check_every_s", 1.0)):
                res = HM.check(crop(frame, q["box"], 0.05))
                until = now + RULES.get("hold_seconds", 5) if res["hand_at_mouth"] else until
                hm_last[q["id"]] = (now, until)
            q["eating_hint"] = q["eating_hint"] or now < until
        timing("eating_check", (time.perf_counter() - t0) * 1000)
    TMON.update(frame, objs, ppl, now)


HIRES = {"busy": False, "done": []}                # snapshot face work: in a background thread, results applied here


def _others(heads, pid):
    return [h for k, h in heads.items() if k != pid]


def _hires_work(img, frame, live, hist, t):
    """Background: faces in the full-resolution snapshot -> the tracked people they belong to (embeddings computed
    here, so a slow device's camera loop never waits for the face model)."""
    try:
        t0 = time.perf_counter()
        sx, sy = img.shape[1] / frame.shape[1], img.shape[0] / frame.shape[0]
        out, faces = [], FACES.detect(img, min_px=20)
        got, heads = FC.match_heads([(f.box[0] + f.box[2] / 2, f.box[1] + f.box[3] / 2) for f in faces], hist, sx, sy)
        found = {pid: faces[i] for pid, i in got.items() if pid in live}
        big = {pid: (x * sx, y * sy, s * sy) for pid, (x, y, s) in (heads or (hist[-1][1] if hist else {})).items()}
        for pid in live:                                     # no face yet: look closer at their head (bent down, turned)
            if pid not in found and pid in big:
                f = FACES.head_face(img, big[pid], _others(big, pid))
                if f is not None:
                    found[pid] = f
        for pid, f in found.items():
            good, info = FACES.quality(img, f)
            out.append((pid, f, good, info, FACES.embed(img, f) if FACES.weight(good, info) > 0 else None))
        HIRES["done"].append((img, frame, out, t))
        timing("faces", (time.perf_counter() - t0) * 1000)
    except Exception as e:
        log.warning("snapshot faces failed: %s", e)
    finally:
        HIRES["busy"] = False


def face_found(pid, img, f, frame, t, good, info, vec, box=None):
    """A face of person pid, seen at time t: for their name, their face photos and the picture of the crossing."""
    q = people.get(pid)
    if q is None or vec is None:
        return
    keep = pics_ok(q, t) and not (box is not None and info.get("sub"))      # the sub-stream is too coarse for training photos
    r = ALERTS.face_sample(q, img, f, frame, t, vec=vec, good=good, info=info, scene=img, keep=keep,
                           save=not CNT_LINES or getattr(q, "counted_at", 0.0) >= max(1.0, getattr(q, "pic_from", None) or 0.0) or getattr(q, "seen_done", False) or q.id in seen_pending)
    if r == "other":
        with lock:
            split_person(q, t)
        return
    if good and IDM is not None:
        IDM.add_face(pid, vec, t)
    if keep and box is not None and CNT_LINES and not ALERTS._st(q)["odd"] and ALERTS.fits(ALERTS._st(q), vec):       # surely their own face: the picture to show
        score = 2000 + f.size * FACES.weight(good, info)
        if better_photo(q, score, t):
            q.photo_jpg, q.photo_score, q.photo_at = portrait(img, f.box), score, t


if ALERTS is not None:
    ALERTS.in_view = lambda p: [q for q in list(people.values()) if q is not p and time.time() - q.last < 2.0]
    ALERTS.in_sight = lambda q: time.time() - q.last < max(0.5, 2.5 / max(fps_now, 0.5))
VFACE = {"busy": False, "done": [], "rest": 0.0}   # the same for faces from the video itself
FACE_EVERY = float(FACECFG.get("every_s", 0.25))   # a face check per person this often while they walk past


def _video_face_work(jobs, frame, now, scale=1.0, sub=False):
    t0 = time.perf_counter()
    try:
        for pid, box, head, others in jobs:
            f = FACES.head_face(frame, head, others)
            if f is not None:
                good, info = FACES.quality(frame, f, scale)
                info["sub"] = sub                       # when the picture was taken, not when the answer comes
                if FACES.weight(good, info) > 0:
                    VFACE["done"].append((pid, frame, f, frame, now, good, info, FACES.embed(frame, f), box))
    except Exception as e:  # noqa: BLE001
        log.warning("face check failed: %s", e)
    finally:
        ms = (time.perf_counter() - t0) * 1000
        timing("video_faces", ms)
        VFACE["rest"] = time.time() + min(1.0, ms / 1000 / 2)      # leave a slow PC time for the counting
        VFACE["busy"] = False


def video_face(frame, seen, now):
    """Faces from the video, up to 3 people at a time and several times a second: people pass a door in a few seconds, and
    one face every 2 s left most of them with one or two faces, too few for a name. The face models run in a background
    thread, so the loop, and the counting, never wait for them. frame: a picture nobody draws on."""
    while VFACE["done"]:
        face_found(*VFACE["done"].pop(0))
    if not seen or VFACE["busy"] or now < VFACE["rest"] or ALERTS.faces is None or not ALERTS.on["unknown_person"]:
        return
    todo = []
    for pid in seen:
        q = people.get(pid)
        if q is None or q.hits < 2 or q.box is None:
            continue
        st = ALERTS._st(q)
        n = st.get("tries", 0)
        # named: now and then, to notice a track that jumps to somebody else; nothing after many tries: less often
        # (often again around the line: n starts at 0 there)
        wait = 1.0 if n >= 16 or (st["name"] and n >= 8) else FACE_EVERY
        if n >= 60 or not (st["name"] or ALERTS.wants_face(q)):
            wait = max(2.0, ALERTS.face_every)
        if not CNT_LINES and (st["name"] or not ALERTS.wants_face(q)):     # sits there all day: now and then is enough
            wait = 20.0
        if now - st["t"] >= wait - 0.02:
            todo.append((st["t"], pid, q))
    if not todo:
        return
    heads = {pid: head_of(people[pid]) for pid in seen if pid in people}
    jobs = []
    for _, pid, q in sorted(todo, key=lambda a: a[0])[:3]:
        st = ALERTS._st(q)
        st["t"], st["tries"] = now, st.get("tries", 0) + 1
        jobs.append((pid, [float(v) for v in q.box], heads[pid], _others(heads, pid)))
    VFACE["busy"] = True
    threading.Thread(target=_video_face_work, args=(jobs, frame, now, VIDEO["scale"], VIDEO["sub"]), daemon=True, name="video-face").start()


def hires_faces(frame, seen, now):
    """Ask for a full-resolution snapshot while someone in view still needs a face check (no name yet, or the identity
    list has few faces of them); a new snapshot goes to the background worker; its results are applied here."""
    global SNAP_T
    while HIRES["done"]:                              # results of the worker: apply them in the camera loop
        img, at_frame, out, t = HIRES["done"].pop(0)
        for pid, f, good, info, vec in out:
            face_found(pid, img, f, at_frame, t, good, info, vec)
    confirm = 2 if CNT_LINES else SCH.get("confirm_frames", 3)
    with lock:
        live = {pid: list(people[pid].box) for pid in seen if pid in people and people[pid].hits >= confirm}
    if not live:
        return
    need = any(ALERTS.wants_face(people[pid]) for pid in live if pid in people) or \
        (IDM is not None and any(len(IDM.tracks.get(pid, {}).get("face", [])) < 3 for pid in live))
    if need or now - SNAP_T > 30:
        SNAP.request()
    if HIRES["busy"]:
        return
    img, t = SNAP.latest(since=SNAP_T)
    if img is None:
        return
    SNAP_T = t
    HIRES["busy"] = True
    hist = [(at, hs) for at, hs in HEADS if at >= t - 1.5]
    threading.Thread(target=_hires_work, args=(img, frame.copy(), live, hist, t), daemon=True, name="snapshot-faces").start()


def identity_step(frame, now, seen):
    """Same person leaving and coming back = same Person number (body + clothes, face, gender check).
    Runs for everyone, with or without a table zone."""
    load_identity()
    if IDM is None or MM.heat == "hot":
        return
    t0 = time.perf_counter()
    with lock:
        todo = [(pid, list(people[pid].box), A.gender_summary(people[pid].gender_votes, GEN) if gender_model else None)
                for pid in seen if pid in people]
    for pid, box, g in todo:
        IDM.observe(pid, crop(frame, box, 0.08), now, gender=g, box=box, frame_wh=(frame.shape[1], frame.shape[0]))
    for tid in [tid for tid, st in IDM.tracks.items() if now - st["last"] > RULES["forget_after"]]:
        IDM.track_lost(tid, now)
    timing("identity", (time.perf_counter() - t0) * 1000)


def object_counts(det):
    """Objects in view: live counts."""
    return Counter(d["label"] for d in det)


# ------------------------------------------------------------------ live picture
VIEW_LATE_S = 0.4          # the analysis is this far behind: show the newest camera picture instead
VIEW_LOST_S = 3.0          # nothing from the camera for this long: say so on the picture
VIEW_LIVE_EVERY = 0.09     # such in-between pictures at most ~11 a second


class LiveView:
    """The picture people watch (/view.jpg, /video). Normally the last analysed frame. When the analysis falls behind it is
    the newest camera frame with the present boxes, so the video never stands still while pictures arrive; when the camera
    itself stops, the last picture is dimmed and says so. Encoded only when somebody looks, once per picture."""

    def __init__(self):
        self.lock = threading.Lock()
        self.done = None               # (picture with boxes, camera seq, time finished) from the analysis
        self.jpg, self.key, self.seq, self.made = None, None, -1, 0.0

    def analysed(self, img, seq):
        self.done = (img, seq, time.time())

    def _encode(self, img, key, seq):
        self.jpg = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 75])[1].tobytes()
        self.key, self.seq, self.made = key, seq, time.time()
        return self.jpg

    @staticmethod
    def _lost(frame, age):
        img = cv2.convertScaleAbs(frame, alpha=0.45)
        h, w = img.shape[:2]
        k = w / 1280
        n = int(age)
        ago = f"{n} s" if n < 120 else f"{n // 60} min" if n < 7200 else f"{n // 3600} h"
        cv2.rectangle(img, (0, h // 2 - int(60 * k)), (w, h // 2 + int(60 * k)), (0, 0, 170), -1)
        for text, size, y in (("Camera reconnecting...", 1.3, -10), (f"last picture {ago} ago", 0.9, 35)):
            tw = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, size * k, max(1, round(2 * k)))[0][0]
            cv2.putText(img, text, ((w - tw) // 2, h // 2 + int(y * k)), cv2.FONT_HERSHEY_SIMPLEX, size * k,
                        (255, 255, 255), max(1, round(2 * k)), cv2.LINE_AA)
        return img

    def jpeg(self, cam):
        frame, seq, t = cam.snap
        if frame is None:
            return None
        with self.lock:                                    # one viewer makes the picture, the others get the same one
            now = time.time()
            if now - t > VIEW_LOST_S:
                key = ("lost", seq, int(now - t))
                return self.jpg if key == self.key else self._encode(self._lost(frame, now - t), key, seq)
            done = self.done
            # never back in time: once a newer camera picture was shown, an analysed older one is skipped
            if done is not None and done[1] >= self.seq and (now - done[2] <= VIEW_LATE_S or seq <= done[1]):
                key = ("ai", done[1])
                return self.jpg if key == self.key else self._encode(done[0], key, done[1])
            if self.jpg is not None and self.key[0] != "lost" and (seq <= self.seq or now - self.made < VIEW_LIVE_EVERY):
                return self.jpg
            if not lock.acquire(timeout=0.05):             # the analysis is writing the people list just now
                if self.jpg is not None and self.key[0] != "lost":
                    return self.jpg                        # a picture without boxes would flicker
                return self._encode(frame, ("raw", seq), seq)
            try:
                img = draw(frame.copy(), objects_now)
            finally:
                lock.release()
            return self._encode(img, ("live", seq), seq)


VIEW = LiveView()


# ------------------------------------------------------------------ main loop
def analysis_loop(cam):
    global fps_now, objects_now, latest_raw, objects_detail, latest_raw_jpeg
    frame_no, rr, last_seq, t_fps, n_fps = 0, 0, -1, time.time(), 0
    motion_prev, last_pose_t, last_view_t = None, 0.0, 0.0
    perf = {"t": time.time(), "n": 0, "gap": 0.0, "last": None, "busy": 0.0, "skip": 0}
    pose_warm()
    while True:
        newest, seq, _ = cam.snap
        if newest is None or seq == last_seq:
            time.sleep(0.01)
            continue
        last_seq, frame = seq, newest.copy()
        latest_raw = frame.copy()
        now = loop_start = time.time()
        if TMON is not None and frame_no % 5 == 0:
            latest_raw_jpeg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 80])[1].tobytes()
        today = datetime.now().strftime("%Y-%m-%d")
        if today != stats["date"]:
            stats.update(peak=0, unique=set(), date=today)
            obj_stats.update(seen={}, unique={}, date=today)

        if MM.mode == "IDLE" and SCH.get("idle_motion", True):
            small = cv2.GaussianBlur(cv2.cvtColor(cv2.resize(frame, (160, 128), interpolation=cv2.INTER_AREA),
                                                  cv2.COLOR_BGR2GRAY), (5, 5), 0)
            moved = motion_prev is None or float((cv2.absdiff(small, motion_prev) > SCH.get("motion_pixel", 25)).mean()) \
                >= SCH.get("motion_frac", 0.003)
            motion_prev = small
            if not moved and now - last_pose_t < SCH.get("idle_check_s", 1.0):
                # nobody around and the picture is still: skip the person model, keep the live view fresh
                if now - last_view_t >= 0.2:
                    with lock:
                        view = draw(frame, objects_now)
                    VIEW.analysed(view, seq)
                    last_view_t = now
                ai_beat[0] = time.monotonic()
                perf["skip"] += 1
                perf["last"] = loop_start
                n_fps += 1                             # the motion check looked at this frame: it counts as watched
                if now - t_fps >= 2:
                    fps_now, n_fps, t_fps = n_fps / (now - t_fps), 0, now
                time.sleep(MM.sleep_time(loop_start))
                continue
        else:
            motion_prev = None
        last_pose_t = now

        t = time.perf_counter()
        r = pose_track(frame)
        timing("pose+track", (time.perf_counter() - t) * 1000)
        if frame_no == 0:
            log.info("STARTUP first frame analysed %.0fs after launch (%d people)", time.time() - T0,
                     0 if r.boxes is None else len(r.boxes))
        seen = []
        FRAME_WH[:] = [frame.shape[1], frame.shape[0]]
        if r.boxes is not None and r.boxes.id is not None:
            ids = r.boxes.id.int().tolist()
            boxes = r.boxes.xyxy.cpu().numpy()
            kxy = r.keypoints.xy.cpu().numpy()
            kcf = r.keypoints.conf.cpu().numpy() if r.keypoints.conf is not None else np.ones(kxy.shape[:2])
            with lock:
                for tid, box, k, kc in zip(ids, boxes, kxy, kcf):
                    pid = tid
                    pid = alias.get(pid, pid)
                    if pid in seen:                          # two tracks of one person at the same moment: two people
                        NEW_ID[0] += 1
                        pid = alias[tid] = NEW_ID[0]
                    p = people.get(pid)
                    if p is not None and not still_same(p, frame, box, k, kc, now):
                        log.info("NEW    track %d is not person #%d any more (other clothes after %.1f s)", tid, pid, now - p.last)
                        NEW_ID[0] += 1
                        pid, p = NEW_ID[0], None
                        alias[tid] = pid
                    if p is None and not real_body(box, kc, frame.shape):
                        if alias.get(tid, 0) not in people:
                            alias.pop(tid, None)
                        continue                         # chair, bag, coat, reflection: not a new person
                    if p is None:
                        old = reidentify(box, now, look_of(frame, box, k, kc))
                        if old is not None and old.id not in seen:     # same place and clothes as someone just lost -> same person
                            alias[tid] = old.id
                            log.info("RE-ID  track %d -> person #%d (%.0fs gap)", pid, old.id, now - old.last)
                            p, pid = old, old.id
                        else:
                            p = people[pid] = Person(pid, now)
                            p.hits = 0
                    p.hits += 1
                    if p.hits == SCH.get("confirm_frames", 3):   # confirmed person, not a flicker
                        stats["unique"].add(pid)
                        log.info("ENTER  person #%d", pid)
                        event_log("enter", p)
                    p.box, p.kps, p.kconf, p.last = box, k, kc, now
                    cx, cy = (box[0] + box[2]) / 2, box[3]
                    p.trail.append((cx, cy))
                    if CNT_LINES:      # from the first frame: people coming in are often first seen right at the door
                        count_cross(p, cx / frame.shape[1], cy / frame.shape[0], now, frame)
                        photo_step(p, frame, now)
                        seen_step(p, frame, now)
                    if p.hits >= SCH.get("confirm_frames", 3):
                        heat_add(cx, cy, frame.shape[1], frame.shape[0])
                    if len(p.trail) >= 5:
                        (ax, ay), (bx, by) = p.trail[-5], p.trail[-1]
                        speed = math.hypot(bx - ax, by - ay) / frame.shape[1] / max(0.2, 4 / max(fps_now, 0.5))
                        p.moving = speed > RULES["still_speed"]
                    if p.moving:
                        p.still_since = now
                    post = posture(p, objects_now, (frame.shape[1], frame.shape[0]), posture_hint(p, frame, now))
                    if post == "upper":
                        # only head/shoulders visible: someone who stays in one place for a while at a desk is
                        # seated (standing people move); until then keep what we had, or judge by the box shape
                        bw, bh = box[2] - box[0], box[3] - box[1]
                        if now - p.still_since >= RULES.get("seated_after_still_s", 5):
                            post = "sitting"
                        elif p.moving:
                            post = "standing"
                        elif p.posture in ("sitting", "standing"):
                            post = p.posture
                        else:
                            post = "sitting"                      # not moving, behind a desk: seated
                    p.posture_hist.append(post)   # majority of the last 5 checks
                    p.posture = Counter(p.posture_hist).most_common(1)[0][0]
                    nose, lw, rw = kp(p, NOSE, .3), kp(p, LWRI, .3), kp(p, RWRI, .3)
                    p.hand_raised = nose is not None and any(w_ is not None and w_[1] < nose[1] for w_ in (lw, rw))
                    seen.append(pid)
                look_step(seen, frame, now)
            HEADS.append((now, {pid: head_of(people[pid]) for pid in seen if pid in people}))

        MM.update(len(seen), now)
        count_flush(now)
        if CNT_LINES:
            seen_flush(now)
        heat_roll()
        if now - HEAT["saved"] > 120:
            HEAT["saved"] = now; heat_save()
        if MM.mode == "IDLE" and OBJ.get("clear_when_idle", False):
            objects_now, objects_detail = [], []
        if MM.objects_due(frame_no):
            t = time.perf_counter()
            kw = dict(imgsz=MOD["imgsz"], conf=OBJ.get("conf", 0.3), iou=OBJ.get("iou", 0.6), verbose=False)
            o = (obj_model.track(frame, persist=True, tracker=str(BASE / "tracker_objects.yaml"), **kw)
                 if OBJ.get("track", True) else obj_model(frame, **kw))[0]
            timing("objects", (time.perf_counter() - t) * 1000)
            names = o.names
            ids = o.boxes.id.int().tolist() if o.boxes.id is not None else [None] * len(o.boxes)
            det = []
            for c, cf, b, tid in zip(o.boxes.cls.tolist(), o.boxes.conf.tolist(), o.boxes.xyxy.cpu().numpy(), ids):
                lab = names[int(c)]
                if lab == "person" or cf < (OBJ.get("class_conf") or {}).get(lab, 0):
                    continue
                det.append({"label": lab, "conf": round(float(cf), 2), "box": b, "id": tid, "zone": zone_of(b)})
                if tid is not None:      # unique count: one object track counts once, after N sightings
                    key = (lab, tid)
                    n = obj_stats["seen"][key] = obj_stats["seen"].get(key, 0) + 1
                    if n == OBJ.get("confirm", 3):
                        obj_stats["unique"].setdefault(lab, set()).add(tid)
            det += extra_objects(frame, det)
            objects_detail = det
            objects_now = [(d["label"], d["box"]) for d in det]
            CHAIRS.update(objects_now, now)
        with lock:
            for pid in seen:
                people[pid].near = near_objects(people[pid], objects_now)
                clue = PR.activity_clue(people[pid].posture, people[pid].box, people[pid].near, objects_now,
                                        activity_hint(people[pid], frame, now), RULES)
                if clue:
                    people[pid].near = people[pid].near + [clue]
                hand_at_mouth(people[pid], objects_now, now)
                phone_pose(people[pid], now)
            update_groups(seen, now)
        if ALERTS is not None:
            try:
                for pid in seen:
                    if people[pid].hits >= SCH.get("confirm_frames", 3):
                        ALERTS.fall_step(people[pid], frame, now)
                if SNAP is not None and not SNAP.disabled:  # sharp faces from the full-resolution snapshot
                    hires_faces(frame, seen, now)
                if SNAP is None or SNAP.disabled or CNT_LINES:      # and at a door from every few pictures of the video
                    video_face(latest_raw, seen, now)
                ALERTS.safety_step(frame, seen, now)
            except Exception as e:
                log.warning("notifications failed: %s", e)

        # heavy per-person models: one person per frame, round robin
        if seen:
            p = people[seen[rr % len(seen)]]
            rr += 1
            tasks = MM.heavy_tasks(p)
            if "gesture" not in tasks:
                p.gesture = ""
            for name, fn, args in (("face", run_face, (p, frame, now)), ("gesture", run_gesture, (p, frame)),
                                   ("activity", run_movinet, (p, frame)), ("ppe", run_ppe, (p, frame)),
                                   ("clothing", run_cloth, (p, frame)), ("gender", run_gender, (p, frame))):
                if name in tasks:
                    try:
                        t = time.perf_counter()
                        ms = fn(*args)
                        timing(name, ms if isinstance(ms, float) and ms else (time.perf_counter() - t) * 1000)
                    except Exception as e:
                        log.warning("%s failed for #%d: %s", name, p.id, e)

        if seen:
            try:
                identity_step(frame, now, seen)
            except Exception as e:
                log.warning("identity failed: %s", e)
        if TMON is not None and TMON.tables:
            try:
                table_step(frame, now, seen)
            except Exception as e:
                log.warning("table analysis failed: %s", e)

        with lock:
            active = [p for p in people.values() if now - p.last < seen_window(RULES.get("show_seconds", 5)) and p.hits >= SCH.get("confirm_frames", 3)]
            stats["peak"] = max(stats["peak"], len(active))
            for p in active:                         # log state changes
                key = p.summary()
                if key != p.state_key:
                    p.state_key = key
                    log.info("#%-3d %s", p.id, key)
                    event_log("state", p, key)
            for pid in [pid for pid, p in people.items() if now - p.last > RULES["forget_after"]]:
                p = people.pop(pid)
                for k in [k for k, v in alias.items() if v == pid]:
                    alias.pop(k)
                if p.hits >= SCH.get("confirm_frames", 3):
                    log.info("LEAVE  person #%d (was here %ds)", pid, now - p.first)
                    event_log("leave", p, f"{int(now - p.first)}s")
            view = draw(frame, objects_now)
        VIEW.analysed(view, seq)
        ai_beat[0] = time.monotonic()
        frame_no += 1
        perf["n"] += 1
        perf["busy"] += time.time() - loop_start
        if perf["last"] is not None:
            perf["gap"] = max(perf["gap"], loop_start - perf["last"])
        perf["last"] = loop_start
        if now - perf["t"] >= 60:
            el = time.time() - perf["t"]
            log.info("PERF  %.1f frames/s  longest gap %.2fs  work %.0fms/frame  idle-skipped %d  %s", perf["n"] / el,
                     perf["gap"], 1000 * perf["busy"] / max(1, perf["n"]), perf["skip"],
                     " ".join("%s %.0f" % kv for kv in sorted(timings.items())))
            perf.update(t=time.time(), n=0, gap=0.0, busy=0.0, skip=0)
        n_fps += 1
        if now - t_fps >= 2:
            fps_now, n_fps, t_fps = n_fps / (now - t_fps), 0, now
        time.sleep(MM.sleep_time(loop_start))


# ------------------------------------------------------------------ system stats
def sys_loop():
    proc = psutil.Process()
    psutil.cpu_percent(None)
    while True:
        time.sleep(2)
        vm = psutil.virtual_memory()
        thr = ""
        try:
            import subprocess
            thr = subprocess.run(["vcgencmd", "get_throttled"], capture_output=True, text=True, timeout=2).stdout.strip()
        except Exception:
            pass
        if TMON is not None:
            TMON.stale()             # camera stopped -> tables uncertain, never empty
        sysinfo.update(cpu=psutil.cpu_percent(None), cpu_cores=psutil.cpu_percent(None, percpu=True),
                       ram_used_mb=round((vm.total - vm.available) / 2**20), ram_total_mb=round(vm.total / 2**20),
                       app_rss_mb=round(proc.memory_info().rss / 2**20), temp=round(cpu_temp(), 1),
                       throttled=thr.split("=")[-1] if thr else "?")


sysinfo = {}

# settings that may be changed from the dashboard: section -> key -> (type, min, max)
EDITABLE = {
    "scheduler": {"max_fps": (float, 0.5, 10), "confirm_frames": (int, 1, 30), "temp_warm": (float, 60, 90),
                  "temp_hot": (float, 65, 95)},
    "models": {"person_conf": (float, 0.1, 0.9)},
    "objects": {"every": (int, 1, 30), "conf": (float, 0.1, 0.9), "iou": (float, 0.3, 0.9), "confirm": (int, 1, 20)},
    "ppe": {"every_s": (float, 1, 120), "default_conf": (float, 0.2, 0.95), "vote_k": (int, 1, 10),
            "min_head_px": (int, 10, 300), "min_person_px": (int, 40, 600)},
    "clothing": {"every_s": (float, 5, 600), "size": (int, 128, 512)},
    "gender": {"every_s": (float, 2, 120), "min_face_px": (int, 20, 300), "min_votes": (int, 1, 10),
               "min_agree": (float, 0.5, 1.0), "min_prob": (float, 0.5, 0.95)},
}


def settings_view():
    return {sec: {k: CFG.get(sec, {}).get(k) for k in keys} for sec, keys in EDITABLE.items()}


# ------------------------------------------------------------------ web
from flask import Flask, Response, abort, jsonify, request, send_from_directory  # noqa: E402

app = Flask(__name__)
# NetraIQ Offline: only the desktop app may talk to this engine. It listens on 127.0.0.1 (ENGINE_HOST) and every
# request must carry the per-launch token (ENGINE_TOKEN) as the X-Engine-Token header or ?k=.
ENGINE_TOKEN = os.environ.get("ENGINE_TOKEN", "")


@app.before_request
def _check_token():
    if ENGINE_TOKEN and request.headers.get("X-Engine-Token") != ENGINE_TOKEN and request.args.get("k") != ENGINE_TOKEN:
        abort(403)


@app.route("/")
def index():
    return Response((BASE / "dashboard.html").read_text(encoding="utf-8"), mimetype="text/html")


@app.route("/api/tables", methods=["GET"])
def api_tables():
    if TMON is None:
        return jsonify(enabled=False, tables=[], history=[])
    return jsonify(enabled=True,
                   tables=[dict(t.last, zone=t.zone, interaction_zone=t.inter, has_reference=t.ref is not None)
                           for t in TMON.tables],
                   history=list(table_events)[:50], table_crop_ms=timings.get("table_crop"),
                   rules={k: TMON.rules[k] for k in ("food_conf", "object_conf", "confirm_s", "clear_s",
                                                     "transition_s", "min_visibility")})


@app.route("/api/tables/zone", methods=["POST"])
def api_table_zone():
    """{"id": "table_1", "name": "Table 1", "zone": [[x,y],...] (0-1), "interaction_zone": optional, "delete": bool}"""
    global TMON
    b = request.get_json(force=True, silent=True) or {}
    tid = str(b.get("id") or "table_1")[:40]
    zone = b.get("zone") or []
    if not b.get("delete") and (len(zone) < 3 or not all(len(q) == 2 and 0 <= q[0] <= 1 and 0 <= q[1] <= 1 for q in zone)):
        return jsonify(error="zone needs 3+ points with x,y between 0 and 1"), 400
    tables = [t for t in (TBL.get("tables") or []) if t.get("id") != tid]
    if not b.get("delete"):
        entry = {"id": tid, "name": str(b.get("name") or tid)[:60],
                 "zone": [[round(float(x), 4), round(float(y), 4)] for x, y in zone]}
        if b.get("interaction_zone"):
            entry["interaction_zone"] = b["interaction_zone"]
        tables.append(entry)
    TBL["tables"], TBL["enabled"] = tables, True
    old = (yaml.safe_load(OVERRIDE.read_text()) or {}) if OVERRIDE.exists() else {}
    old.setdefault("table_monitor", {}).update(tables=tables, enabled=True)
    OVERRIDE.write_text(yaml.safe_dump(old, sort_keys=True))
    for f in (BASE / "table_refs").glob(f"{tid}_*.jpg"):           # zone redrawn: old reference view no longer valid
        f.unlink()
    TMON = TM.TableMonitor(TBL, table_event)          # rebuilt with the new zones (state restarts as uncertain)
    log.info("TABLE zones saved: %s", [t["id"] for t in tables])
    return api_tables()


@app.route("/api/tables/reference", methods=["POST"])
def api_table_reference():
    """Use the current camera picture as the 'empty table' reference (helps notice unknown objects)."""
    if TMON is None or latest_raw is None:
        return jsonify(error="no table zone or no camera picture"), 400
    tid = (request.get_json(force=True, silent=True) or {}).get("id")
    for t in TMON.tables:
        if tid in (None, t.id):
            t.set_reference(latest_raw)
    return api_tables()


# ---------------------------------------------------------------- test recordings (plain camera picture)
REC = {"active": False, "file": None, "analysed": None, "frames": 0, "seconds": 0, "started": None, "error": None,
       "size_mb": 0.0, "analysed_mb": 0.0}


def record_loop(seconds, fps):
    """Writes the raw camera picture (no drawings) straight from the camera thread, so it is not limited
    by the analysis speed. Used to test identity / eating offline with replay_table.py."""
    rec_dir = BASE / "recordings"
    rec_dir.mkdir(exist_ok=True)
    stamp = f"{datetime.now():%Y%m%d_%H%M%S}"
    path, apath = rec_dir / f"rec_{stamp}.mp4", rec_dir / f"rec_{stamp}_analysed.mp4"
    writer, awriter, t_end, last_seq = None, None, time.time() + seconds, -1
    REC.update(active=True, file=path.name, analysed=apath.name, frames=0, seconds=seconds,
               started=datetime.now().isoformat(timespec="seconds"), error=None, size_mb=0.0, analysed_mb=0.0)
    log.info("REC   start %s (%ds @ %d fps)", path.name, seconds, fps)
    try:
        while time.time() < t_end:
            t0 = time.time()
            f = cam.frame
            if f is not None and cam.seq != last_seq:
                last_seq = cam.seq
                if writer is None:
                    h, w = f.shape[:2]
                    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))
                writer.write(f)
                REC["frames"] += 1
                jpg = VIEW.jpeg(cam)                    # what the Pi draws: zones, table state, boxes, people
                if jpg is not None:
                    a = cv2.imdecode(np.frombuffer(jpg, np.uint8), cv2.IMREAD_COLOR)
                    if a is not None:
                        if awriter is None:
                            ah, aw = a.shape[:2]
                            awriter = cv2.VideoWriter(str(apath), cv2.VideoWriter_fourcc(*"mp4v"), fps, (aw, ah))
                        awriter.write(a)
            time.sleep(max(0.0, 1.0 / fps - (time.time() - t0)))
    except Exception as e:
        REC["error"] = str(e)
        log.warning("REC   failed: %s", e)
    finally:
        if writer is not None:
            writer.release()
        if awriter is not None:
            awriter.release()
        REC.update(active=False, size_mb=round(path.stat().st_size / 2**20, 1) if path.exists() else 0.0,
                   analysed_mb=round(apath.stat().st_size / 2**20, 1) if apath.exists() else 0.0)
        log.info("REC   done %s: %d frames, %.1f MB", path.name, REC["frames"], REC["size_mb"])
        for old in sorted(rec_dir.glob("rec_*.mp4"))[:-20]:          # keep the last 10 recordings (2 files each)
            old.unlink()


@app.route("/api/record", methods=["GET", "POST"])
def api_record():
    if request.method == "POST":
        if REC["active"]:
            return jsonify(error="already recording", **REC), 409
        b = request.get_json(force=True, silent=True) or {}
        seconds = int(min(600, max(5, float(b.get("seconds", 120)))))
        fps = int(min(15, max(2, float(b.get("fps", 8)))))
        threading.Thread(target=record_loop, args=(seconds, fps), daemon=True).start()
        time.sleep(0.2)
    return jsonify(**REC, left_s=max(0, int(REC["seconds"] - (time.time() - datetime.fromisoformat(REC["started"]).timestamp())))
                   if REC["active"] and REC["started"] else 0)


@app.route("/recordings/<name>")
def recording_file(name):
    """Download a test recording (plain or analysed)."""
    import re as _re
    if not _re.fullmatch(r"rec_\d{8}_\d{6}(_analysed)?\.mp4", name):
        abort(404)
    return send_from_directory(BASE / "recordings", name, as_attachment=True, mimetype="video/mp4")


@app.route("/frame.jpg")
def frame_jpg():
    """Plain camera picture without drawings (for drawing the table zone)."""
    jpg = latest_raw_jpeg
    if jpg is None and latest_raw is not None:
        jpg = cv2.imencode(".jpg", latest_raw)[1].tobytes()
    if jpg is None:
        return Response(status=503)
    return Response(jpg, mimetype="image/jpeg", headers={"Cache-Control": "no-store"})


@app.route("/view.jpg")
def view_jpg():
    """Latest AI view (with boxes and labels) as one picture: the edge app relays these to the website."""
    jpg = VIEW.jpeg(cam)
    if jpg is None:
        return Response(status=503)
    return Response(jpg, mimetype="image/jpeg", headers={"Cache-Control": "no-store"})


@app.route("/heatmap.jpg")
def heatmap_jpg():
    """Occupancy heatmap for the day, overlaid on the current camera view."""
    with lock:
        base = None if latest_raw is None else latest_raw.copy()
    img = heat_render(base)
    if img is None:
        return Response(status=503)
    return Response(cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes(),
                    mimetype="image/jpeg", headers={"Cache-Control": "no-store"})


@app.route("/raw")
def raw_video():
    """Plain camera picture straight from the camera thread - no analysis, no boxes (for the Camera page)."""
    fps = float(CAM.get("raw_fps", 8))

    def gen():
        last = -1
        while True:
            t0 = time.time()
            f, seq = cam.frame, cam.seq
            if f is not None and seq != last:
                last = seq
                jpg = cv2.imencode(".jpg", f, [cv2.IMWRITE_JPEG_QUALITY, int(CAM.get("raw_jpeg_quality", 85))])[1].tobytes()
                yield (b"--f\r\nContent-Type: image/jpeg\r\nContent-Length: " + str(len(jpg)).encode()
                       + b"\r\n\r\n" + jpg + b"\r\n")
            time.sleep(max(0.01, 1.0 / fps - (time.time() - t0)))
    return Response(gen(), mimetype="multipart/x-mixed-replace; boundary=f")


@app.route("/video")
def video():
    def gen():
        last = None
        while True:
            jpg = VIEW.jpeg(cam)
            if jpg is not None and jpg is not last:          # only send new frames
                last = jpg
                yield (b"--f\r\nContent-Type: image/jpeg\r\nContent-Length: " + str(len(jpg)).encode()
                       + b"\r\n\r\n" + jpg + b"\r\n")
            time.sleep(0.05)
    return Response(gen(), mimetype="multipart/x-mixed-replace; boundary=f")


@app.route("/api/alerts")
def api_alerts():
    """Notifications (fall, unknown person, smoking, fire) newer than ?since=<unix time>; the edge app polls this."""
    if ALERTS is None:
        return jsonify({"alerts": [], "enabled": []})
    try:
        since = float(request.args.get("since", 0))
    except ValueError:
        since = 0.0
    return jsonify({"alerts": ALERTS.since(since), "enabled": [k for k, v in ALERTS.on.items() if v]})


@app.route("/alerts/<name>")
def alert_image(name):
    if ALERTS is None or not re.fullmatch(r"[0-9]{8}-[0-9]{6}-[a-z_]+-[0-9a-f]{4}\.jpg", name):
        abort(404)
    return send_from_directory(ALERTS.dir, name, mimetype="image/jpeg")


@app.route("/api/faces")
def api_faces():
    """Best face photo of each person seen (newest first), for the website's "who is this?"."""
    if ALERTS is None:
        return jsonify({"faces": []})
    try:
        since = float(request.args.get("since", 0))
    except ValueError:
        since = 0.0
    return jsonify({"faces": ALERTS.faces_since(since)})


@app.route("/faces/<name>")
def face_image(name):
    if ALERTS is None or not re.fullmatch(r"[0-9]{8}-[\w.-]{1,60}-[0-9]{1,9}(-[0-9]{1,2})?\.jpg", name):
        abort(404)
    return send_from_directory(ALERTS.face_dir, name, mimetype="image/jpeg")


def accel_status():
    """Where each model runs, for the sidebar: "GPU" | "CPU", None when it is not loaded."""
    dev = lambda o, a: None if o is None else str(getattr(o, a, None) or "CPU").upper().split(".")[0]  # noqa: E731
    return {"person": "GPU" if str(POSE_DEV or "").startswith("xpu") else "CPU", "face": dev(FACES, "device"),
            "face_find": dev(FACES, "det_device"), "body": dev(IDM.body if IDM is not None else None, "device"),
            "video": None if cam.snap[0] is None else "GPU" if cam.hw else "CPU"}


@app.route("/api/cabin")
def api():
    now = time.time()
    with lock:
        act = [p for p in people.values() if now - p.last < seen_window(RULES.get("show_seconds", 5)) and p.hits >= SCH.get("confirm_frames", 3)]
        det = list(objects_detail)
        cur = object_counts(det)
        zones = {}
        for d in det:
            if d["zone"]:
                zones.setdefault(d["zone"], Counter())[d["label"]] += 1
        return jsonify(
            time=datetime.now().strftime("%Y-%m-%d %H:%M:%S"), in_cabin=len(act), peak_today=stats["peak"],
            visitors_today=len(stats["unique"]), fps=round(fps_now, 1) if cam.snap[2] and now - cam.snap[2] < 10 else 0.0, camera_error=cam.error,
            stream="sub" if VIDEO["sub"] else "main",
            frame_age_s=round(now - cam.snap[2], 1) if cam.snap[2] else None, accel=accel_status(),
            recent_in=[{"id": ev["id"], "t": ev["t"], "at": datetime.fromtimestamp(ev["t"]).strftime("%H:%M:%S"), "pid": ev["pid"],
                        "line_name": ev["line_name"], "photo": ev["jpg"] is not None,
                        "name": getattr(people.get(ev["pid"]), "staff_name", None)}
                       for ev in list(recent_in) if now - ev["t"] < 120],
            counter={"lines": len(CNT_LINES), "in": cnt_today["in"] if cnt_today["date"] == datetime.now().strftime("%Y-%m-%d") else 0,
                     "out": cnt_today["out"] if cnt_today["date"] == datetime.now().strftime("%Y-%m-%d") else 0},
            manager=MM.plan or {"mode": MM.mode, "temp": round(MM.temp, 1), "heat": MM.heat},
            modules={"pose+tracking": True, "objects": obj_model is not None, "face": face_mp is not None,
                     "gesture": gest_mp is not None, "activity(MoViNet)": movinet is not None,
                     "ppe(SH17)": ppe_model is not None, "gender(estimate)": gender_model is not None, "clothing(SegFormer)": seg_model is not None},
            objects={"current": dict(cur.most_common()),
                     "unique_today": {k: len(v) for k, v in sorted(obj_stats["unique"].items())},
                     "zones": {z: dict(c) for z, c in zones.items()},
                     "list": [{"label": d["label"], "conf": d["conf"], "id": d["id"], "zone": d["zone"],
                               "box": [int(v) for v in d["box"]]} for d in det]},
            system={**sysinfo, "fps": round(fps_now, 1), "timings_ms": dict(timings)},
            tables=[dict(t.last) for t in TMON.tables] if TMON is not None else [],
            people=[{"person_no": IDM.person_no(p.id) if IDM is not None else None, "id": p.id,
                     "name": getattr(p, "staff_name", None),             # enrolled staff recognised by face
                     "minutes": int((now - p.first) // 60), "seen_ago": round(now - p.last, 1), "posture": p.posture, "moving": p.moving,
                     "still_s": int(now - p.still_since) if not p.moving else 0,
                     "idle": (not p.moving) and p.posture == "sitting" and (now - p.still_since) >= RULES.get("idle_minutes", 3) * 60,
                     "hand_raised": p.hand_raised, "near": p.near, "action": p.action,
                     "action_conf": int(p.action_conf * 100), "attention": p.attention, "drowsy": p.drowsy,
                     "talking": p.talking, "gesture": p.gesture, "doing": p.doing(),
                     "ppe": p.ppe_list(), "ppe_checked_s": int(now - p.ppe.at) if p.ppe.at else None,
                     "clothing": p.clothing, "clothing_text": p.clothing_text(),
                     "gender_estimate": A.gender_summary(p.gender_votes, GEN) if gender_model else None,
                     "summary": p.summary()} for p in act])


@app.route("/api/settings", methods=["GET", "POST"])
def settings():
    if request.method == "POST":
        body, saved, errors = request.get_json(force=True, silent=True) or {}, {}, []
        for sec, vals in body.items():
            for k, v in (vals or {}).items():
                spec = EDITABLE.get(sec, {}).get(k)
                if not spec:
                    errors.append(f"{sec}.{k} not editable"); continue
                typ, lo, hi = spec
                try:
                    v = typ(v)
                except (TypeError, ValueError):
                    errors.append(f"{sec}.{k}: bad value"); continue
                v = min(hi, max(lo, v))
                CFG.setdefault(sec, {})[k] = v
                saved.setdefault(sec, {})[k] = v
        if saved:
            old = (yaml.safe_load(OVERRIDE.read_text()) or {}) if OVERRIDE.exists() else {}
            for sec, vals in saved.items():
                old.setdefault(sec, {}).update(vals)
            OVERRIDE.write_text(yaml.safe_dump(old, sort_keys=True))
            log.info("SETTINGS changed: %s", json.dumps(saved))
        return jsonify(saved=saved, errors=errors, settings=settings_view())
    return jsonify(settings_view())


@app.route("/incoming/<rid>.jpg")
def incoming_photo(rid):
    """Photo taken the moment someone crossed the line inward (shown before the record is saved)."""
    for ev in list(recent_in):
        if ev["id"] == rid and ev["jpg"]:
            return Response(ev["jpg"], mimetype="image/jpeg", headers={"Cache-Control": "no-store"})
    return Response(status=404)


@app.route("/person/<int:pid>.jpg")
def person_photo(pid):
    """Live cropped photo of one person."""
    with lock:
        p = people.get(pid)
        frame = latest_raw
        box = None if p is None else p.box
    if frame is None or box is None:
        return Response(status=404)
    c = crop(frame, box, 0.08)
    if c is None:
        return Response(status=404)
    h, w = c.shape[:2]
    c = cv2.resize(c, (int(w * 220 / h), 220)) if h else c
    return Response(cv2.imencode(".jpg", c, [cv2.IMWRITE_JPEG_QUALITY, 80])[1].tobytes(), mimetype="image/jpeg",
                    headers={"Cache-Control": "no-store"})


if __name__ == "__main__":
    MM = ModelManager()
    heat_load()
    threading.Thread(target=sys_loop, daemon=True).start()
    cam = Camera()
    cam.start()
    threading.Thread(target=camera_guard, args=(cam,), daemon=True, name="camera-guard").start()
    threading.Thread(target=analysis_loop, args=(cam,), daemon=True).start()
    threading.Thread(target=load_optional, daemon=True, name="load-optional").start()
    log.info("STARTUP tracking started %.0fs after launch (torch threads: %d)", time.time() - T0, TORCH_THREADS)
    log.info("Cabin Monitor running: http://<pi-ip>:%d  (Ctrl+C to stop)", CFG["server"]["port"])
    app.run(host=os.environ.get("ENGINE_HOST", "127.0.0.1"), port=int(os.environ.get("ENGINE_PORT") or CFG["server"]["port"]),
            threaded=True)
