"""Safety notifications from the camera AI (11 Dec 2026, product feature):

  fall            a person goes from upright (standing / bending / sitting) to lying within a few seconds and stays
                  down: possible fall / health problem. Uses the pose model's keypoints, no extra model.
  unknown_person  a face that matches none of the staff the customer's admin enrolled on the website
                  (YuNet face detector + SFace face recogniser, the same models identity.py uses).
  smoking, fire   need a detector trained for cigarettes / fire / smoke (alerts.safety_model in cabin.yaml);
                  switched off while no such model is configured.

Each notification is written to CABIN_HOME/alerts/<id>.json + <id>.jpg (a small picture with the person or the fire
marked) and served at /api/alerts; the site's edge app uploads them to the cloud for the website.
Cooldowns stop the same thing being reported again and again.
"""
import fall_rules as FR
import json
import os
import secrets
import threading
import time
from collections import deque
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np

UPRIGHT = ("standing", "bending", "sitting")
KINDS = ("fall", "unknown_person", "smoking", "fire")


class Alerts:
    def __init__(self, cfg, home, cam_name, base, log, faces=None):
        self.cfg = cfg or {}
        self.on = {k: bool(self.cfg.get(k, k in ("fall", "unknown_person"))) for k in KINDS}
        self.cam = cam_name
        self.cam_key = Path(home).name                    # the camera's folder name: unique on this device
        self.log = log
        self.dir = Path(home) / "alerts"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.recent = deque(maxlen=200)
        self.last = {}                                    # cooldown key -> time
        self.lock = threading.Lock()
        self._load_recent()
        # fall
        self.fall_window = float(self.cfg.get("fall_window_s", 4))      # upright -> lying within this time
        self.fall_confirm = float(self.cfg.get("fall_confirm_s", 3))    # and still lying this long
        # faces (staff names / unknown person): the shared face model (faces.py), faces from the full-resolution
        # snapshot when the camera has one (face_sample), else from the analysed video (face_step)
        self.faces = faces
        self.face_every = float(self.cfg.get("face_every_s", 2))
        self.min_face = int(self.cfg.get("min_face_px", 36))
        self.unknown_votes = int(self.cfg.get("unknown_votes", 3))         # good faces needed before "unknown"
        self.name_votes = int(self.cfg.get("name_votes", 2))               # good faces needed before a name
        self.staff_dir = Path(self.cfg.get("staff_dir") or os.environ.get("STAFF_DIR", "") or (Path(home).parent.parent / "staff"))
        self.staff = []                                   # [(staff id, name, embedding)]: every photo of every person
        self.staff_sig = None
        self.staff_ver = 0                                # +1 whenever the enrolled staff change: undecided people are checked again
        self.face_dir = Path(home) / "faces"              # best face photo of each person seen (for "who is this?")
        self.face_dir.mkdir(parents=True, exist_ok=True)
        self.face_recent = deque(maxlen=300)
        if faces is not None:
            m = faces
            self.match = float(self.cfg.get("staff_match", m.name_at))
            self.unknown_below = float(self.cfg.get("unknown_below", m.unknown_below))
            self.name_margin = float(self.cfg.get("name_margin", m.margin))
            log.info("[ok]  faces: %s recogniser, name >= %.2f (+%.2f ahead), unknown < %.2f", m.kind, self.match,
                     self.name_margin, self.unknown_below)
        elif self.on["unknown_person"]:
            log.warning("[--]  unknown-person alerts off: face models missing")
            self.on["unknown_person"] = False
        # smoking / fire: an object detector trained for them (not configured = off)
        self.safety = None
        self.safety_every = float(self.cfg.get("safety_every_s", 4))
        self.safety_conf = float(self.cfg.get("safety_conf", 0.5))
        self.safety_hits = {"smoking": deque(maxlen=3), "fire": deque(maxlen=3)}
        self.safety_last = 0.0
        self.class_map = self.cfg.get("safety_classes") or {
            "fire": ["fire", "flame", "smoke"], "smoking": ["cigarette", "lit cigarette", "smoking", "smoke_cigarette"]}
        mp = self.cfg.get("safety_model")
        if (self.on["smoking"] or self.on["fire"]) and mp and (base / mp).exists():
            from ultralytics import YOLO
            self.safety = YOLO(str(base / mp))
            log.info("[ok]  smoking / fire detector loaded (%s)", ", ".join(self.safety.names.values()))
        elif self.on["smoking"] or self.on["fire"]:
            log.warning("[--]  smoking / fire alerts off: no alerts.safety_model in cabin.yaml")
            self.on["smoking"] = self.on["fire"] = False
        log.info("[ok]  notifications: %s", ", ".join(k for k in KINDS if self.on[k]) or "none")

    # ------------------------------------------------------------------ storage
    def _load_recent(self):
        for f in sorted(self.dir.glob("*.json"))[-200:]:
            try:
                self.recent.append(json.loads(f.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                pass
        cutoff = time.time() - 7 * 86400                  # keep a week on the PC; the cloud keeps the history
        for f in self.dir.glob("*.*"):
            try:
                if f.stat().st_mtime < cutoff:
                    f.unlink()
            except OSError:
                pass

    def emit(self, kind, frame, box=None, title="", detail="", key=None, cooldown=None, extra=None):
        now = time.time()
        k = key or kind
        cd = float(self.cfg.get("cooldown_s", 300)) if cooldown is None else cooldown
        with self.lock:
            if now - self.last.get(k, 0) < cd:
                return None
            self.last[k] = now
        aid = datetime.now().strftime("%Y%m%d-%H%M%S") + f"-{kind}-{secrets.token_hex(2)}"
        img = frame.copy()
        if box is not None:
            x1, y1, x2, y2 = [int(v) for v in box]
            cv2.rectangle(img, (x1, y1), (x2, y2), (40, 40, 230), 3)
        h, w = img.shape[:2]
        s = 640 / max(w, 1)
        img = cv2.resize(img, (640, int(h * s)))
        cv2.imwrite(str(self.dir / f"{aid}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 75])
        a = {"id": aid, "kind": kind, "camera": self.cam, "title": title, "detail": detail,
             "at": datetime.now().astimezone().isoformat(timespec="seconds"), "ts": now, "image": f"{aid}.jpg", **(extra or {})}
        if box is not None:                              # the person's box in the saved (640 px wide) picture
            a["box"] = [round(float(v) * s) for v in box]
        tmp = self.dir / f"{aid}.json.tmp"
        tmp.write_text(json.dumps(a), encoding="utf-8")
        tmp.replace(self.dir / f"{aid}.json")
        with self.lock:
            self.recent.append(a)
        self.log.warning("NOTIFY %s: %s %s", kind, title, detail)
        return a

    def since(self, ts=0.0):
        with self.lock:
            return [a for a in self.recent if a["ts"] > ts]

    # ------------------------------------------------------------------ fall
    def fall_step(self, p, frame, now):
        if not self.on["fall"]:
            return
        st = p.__dict__.setdefault("_fall", {"upright": None, "box": None, "down": None, "dropped": False, "sent": False})
        h, w = frame.shape[:2]
        if p.posture in UPRIGHT:
            st["upright"], st["box"], st["down"], st["dropped"], st["sent"] = now, tuple(p.box), None, False, False
        elif p.posture == "lying":
            if FR.cut_off(p.box, (w, h)):                 # body cut off by the frame edge: cannot judge a fall
                return
            if st["down"] is None:
                st["down"] = now
            # a real fall moves the head down (not just a sideways-looking torso, e.g. slouching in a chair)
            st["dropped"] = st["dropped"] or FR.head_dropped(st["box"], p.box)
            quick = st["upright"] is not None and st["down"] - st["upright"] <= self.fall_window
            if quick and st["dropped"] and not st["sent"] and now - st["down"] >= self.fall_confirm:
                st["sent"] = True
                self.emit("fall", frame, p.box, f"Person fell down in {self.cam}",
                          f"Person {getattr(p, 'person_no', None) or p.id} has been on the floor for {int(now - st['down'])} s",
                          key=f"fall-{p.id}", cooldown=120)

    # ------------------------------------------------------------------ staff names / unknown person
    def _staff_refresh(self):
        idx = self.staff_dir / "index.json"
        try:
            sig = idx.stat().st_mtime
        except OSError:
            self.staff, self.staff_sig = [], None
            return
        if sig == self.staff_sig or getattr(self, "_staff_busy", False):
            return
        # Embedding every staff photo takes seconds to minutes: do it off the camera loop, and only for new photos.
        self._staff_busy = True
        threading.Thread(target=self._staff_load, args=(idx, sig), daemon=True, name="staff-faces").start()

    def _staff_load(self, idx, sig):
        t0 = time.time()
        try:
            people = json.loads(idx.read_text(encoding="utf-8"))
            cache = self.__dict__.setdefault("_staff_cache", {})
            disk = self._emb_disk_load()                  # face data the other cameras already worked out
            lock = self._emb_file().with_suffix(".lock")
            todo = 0
            for s in people:
                for ph in s.get("photos", []) + s.get("refs", []):
                    try:
                        mt = (self.staff_dir / ph).stat().st_mtime
                    except OSError:
                        continue
                    d = disk.get(ph)
                    todo += not (d is not None and abs(d[0] - mt) < 1e-3)
            mine = False
            if todo > 5:                                  # a big batch: one camera works it out, the others wait for it
                try:
                    if lock.exists() and time.time() - lock.stat().st_mtime < 900 and lock.read_text().strip() != str(os.getpid()):
                        self.log.info("staff faces: another camera is preparing %d photos, waiting for it", todo)
                        return                            # staff_sig unchanged: tried again in 30 s
                    lock.write_text(str(os.getpid()))
                    mine = True
                except OSError:
                    pass
            out, new, missed = [], 0, []
            for s in people:
                for ph in s.get("photos", []) + s.get("refs", []):   # refs: faces confirmed on the People list (match only)
                    path = self.staff_dir / ph
                    try:
                        key = (str(path), path.stat().st_mtime)
                    except OSError:
                        continue
                    if key not in cache:
                        d = disk.get(ph)
                        if d is not None and abs(d[0] - key[1]) < 1e-3:
                            cache[key] = None if d[1] is None else np.asarray(d[1], np.float32)
                        else:
                            img = cv2.imread(str(path))
                            f = self.faces.best_in(img, 16) if img is not None else None
                            cache[key] = self.faces.embed(img, f) if f is not None else None
                            new += 1
                        disk[ph] = (key[1], None if cache[key] is None else [round(float(x), 5) for x in cache[key]])
                    if cache[key] is not None:
                        out.append((s["id"], s["name"], cache[key]))
                    else:
                        missed.append(f"{s['name']} ({ph})")
            if new:
                self._emb_disk_save(disk)
            if mine:
                try:
                    lock.unlink()
                except OSError:
                    pass
            cent = {}
            for sid, name, g in out:                      # each person's average face, for judging by all photos
                cent.setdefault(sid, [name, []])[1].append(g)
            self.staff_cent = {sid: (n, self.faces.template(v)) for sid, (n, v) in cent.items()}
            self.staff, self.staff_sig = out, sig
            self.staff_ver += 1
            self.log.info("staff faces loaded: %d photos of %d people (%d new, %.1fs, in background)",
                          len(out), len({x[0] for x in out}), new, time.time() - t0)
            if missed:
                self.log.warning("staff photos with no usable face (not used for naming): %s", ", ".join(missed))
        except (OSError, ValueError) as e:
            self.log.warning("staff faces not loaded yet: %s", e)
        finally:
            self._staff_busy = False

    def _emb_file(self):
        return self.staff_dir / f"_faces_{self.faces.kind}.json"

    def _emb_disk_load(self):
        """Saved face data of the staff photos ({photo: (mtime, embedding)}), shared by every camera's engine: with
        25-30 photos per person each engine would otherwise spend minutes working them out again at every start."""
        try:
            return {k: tuple(v) for k, v in json.loads(self._emb_file().read_text(encoding="utf-8")).items()}
        except (OSError, ValueError):
            return {}

    def _emb_disk_save(self, disk):
        try:
            tmp = self._emb_file().with_suffix(f".{os.getpid()}.tmp")
            tmp.write_text(json.dumps(disk), encoding="utf-8")
            tmp.replace(self._emb_file())
        except OSError as e:
            self.log.warning("staff face data not saved: %s", e)

    def _rank(self, vec):
        """[(score, staff id, name)] best first. A person's score = half their closest photo, half their average face:
        one odd photo (another person by mistake, a side view, sunglasses) cannot win on its own, and many good photos
        of the right person add up."""
        per = {}
        for sid, name, g in self.staff:
            c = float(vec @ g)
            if c > per.get(sid, (-1.0, None))[0]:
                per[sid] = (c, name)
        cent = getattr(self, "staff_cent", {})
        out = []
        for sid, (c, n) in per.items():
            if sid in cent:
                c = 0.5 * c + 0.5 * float(vec @ cent[sid][1])
            out.append((c, sid, n))
        return sorted(out, reverse=True)

    def face_step(self, p, frame, now):
        """A face from the analysed video (used when the camera has no full-resolution snapshot)."""
        if self.faces is None or not self.on["unknown_person"]:
            return
        st = self._st(p)
        if st["name"] or st["sent"] or now - st["t"] < self.face_every:
            return
        st["t"] = now
        x1, y1, x2, y2 = [int(v) for v in p.box]
        hh = y2 - y1
        crop = frame[max(0, y1 - hh // 10):max(0, y1) + max(1, hh // 2), max(0, x1):max(x1 + 1, x2)]
        f = self.faces.best_in(crop, self.min_face) if crop.size else None
        if f is not None:
            self.face_sample(p, crop, f, frame, now, scene=frame)

    @staticmethod
    def _st(p):
        return p.__dict__.setdefault("_face", {"t": 0.0, "vecs": [], "seen": 0, "name": None, "score": None, "sent": False,
                                               "photos": [], "ver": -1, "alerted": False,
                                               "pn": 0, "saved": set()})  # photos: [(quality, crop, info, vec, scene, number)]

    def wants_face(self, p):
        """Does this person still need a face check (no name yet; or called "not staff" before the staff list changed)?"""
        now = time.time()
        if now - getattr(self, "_staff_checked", 0) > 30:
            self._staff_checked = now
            self._staff_refresh()
        st = self._st(p)
        return not st["name"] and (not st["sent"] or st["ver"] != self.staff_ver)

    def face_sample(self, p, img, face, alert_frame, now, vec=None, good=None, info=None, scene=None):
        """One face of person p (found in `img`: a full-resolution snapshot or a video crop). Only good faces (big,
        sharp, frontal) count; several of them together decide the name, or that the person is not staff.
        scene: the whole camera picture this very face was found in (opens when the face photo is clicked)."""
        if self.faces is None:
            return
        st = self._st(p)
        st["seen"] += 1
        if good is None:
            good, info = self.faces.quality(img, face)
        if not good:
            return
        vec = vec if vec is not None else self.faces.embed(img, face)
        if vec is None:
            return
        st["vecs"] = (st["vecs"] + [vec])[-10:]
        if self._keep_photo(st, img, face, info, vec, img if scene is None else scene):     # a new, different good photo of this person
            self._save_face(p, st, now)
        if now - getattr(self, "_staff_checked", 0) > 30:
            self._staff_checked = now
            self._staff_refresh()
        if st["sent"] and st["ver"] != self.staff_ver:     # staff were added since this person was "not staff": look again
            st["sent"] = False
        if not self.staff or st["name"] or st["sent"]:
            return
        tpl = self.faces.template(st["vecs"])
        ranked = self._rank(tpl)
        best, sid, who = ranked[0] if ranked else (-1.0, None, None)
        second = ranked[1][0] if len(ranked) > 1 else -1.0
        st["score"] = round(best, 2)
        pno = getattr(p, "person_no", None) or p.id
        if len(st["vecs"]) >= self.name_votes and best >= self.match and best - second >= self.name_margin:
            st["name"] = who
            st["margin"] = round(best - second, 2)     # how far ahead of the next person (for self-learning)
            p.staff_name = who
            self.log.info("FACE  person %s -> %s (%.2f, next %.2f, %d faces)", pno, who, best, second, len(st["vecs"]))
            self._save_face(p, st, now)
        elif (self.on["unknown_person"] and len(st["vecs"]) >= self.unknown_votes and best < self.unknown_below
              and all(float(v @ g) < self.unknown_below for v in st["vecs"][-self.unknown_votes:] for _, _, g in self.staff)):
            st["sent"], st["ver"] = True, self.staff_ver   # every one of the last good faces is far from all staff
            self.log.info("FACE  person %s: not staff (best %.2f, %d good faces)", pno, best, len(st["vecs"]))
            if st["alerted"]:                              # one alert per person, even when checked again later
                return
            st["alerted"] = True
            self.emit("unknown_person", alert_frame, p.box, f"Unknown person in {self.cam}",
                      "Face does not match any enrolled staff member", key=f"unknown-{p.id}", cooldown=600,
                      extra={"match": round(best, 2), "faces": len(st["vecs"])})

    MAX_PHOTOS = 6

    def _keep_photo(self, st, img, face, info, vec, scene):
        """Keep up to MAX_PHOTOS good photos of a person, each a bit different (another angle / moment): together they
        enrol the person far better than one photo. Returns True when the set changed."""
        q = face.size * face.score * (1 - min(1.0, info["yaw"]))
        ph = st["photos"]
        if any(float(vec @ v) > 0.92 for _, _, _, v, _, _ in ph):          # nearly the same photo as one already kept
            return False
        crop = self.faces.face_crop(img, face)
        if crop is None:
            return False
        if len(ph) >= self.MAX_PHOTOS:
            worst = min(range(len(ph)), key=lambda i: ph[i][0])
            if q <= ph[worst][0]:
                return False
            del ph[worst]
        # every photo keeps its own number for good: a better photo never overwrites the file of another one
        ph.append((q, crop, info, vec, self._scene_jpg(scene), st["pn"]))
        st["pn"] += 1
        ph.sort(key=lambda x: -x[0])
        return True

    @staticmethod
    def _scene_jpg(scene, width=960):
        """The whole camera picture as JPEG (about 90 KB), encoded at once: the frame may be drawn on later."""
        h, w = scene.shape[:2]
        if w > width:
            scene = cv2.resize(scene, (width, int(h * width / w)), interpolation=cv2.INTER_AREA)
        ok, buf = cv2.imencode(".jpg", scene, [cv2.IMWRITE_JPEG_QUALITY, 78])
        return buf.tobytes() if ok else None

    def _save_face(self, p, st, now):
        """The person's face photos -> faces/<day>-<camera>-<track>-<n>.jpg + one .json (with the person's face template,
        so the website can group photos of the same person seen by several cameras / visits) for "who is this?".
        <photo>_f.jpg is the whole camera picture of that same moment."""
        if not st["photos"]:
            return
        # with the time of the first photo: person numbers start again (app restarted), older photos must stay as they are
        fid = st.setdefault("fid", f"{datetime.now().strftime('%Y%m%d-%H%M%S')}-{self.cam_key}-{p.id}")
        try:
            names = []
            for _, crop, _, _, scene, k in st["photos"]:
                if k not in st["saved"]:
                    if scene:                    # first the scene: the app imports both once the .json names the photo
                        (self.face_dir / f"{fid}-{k}_f.jpg").write_bytes(scene)
                    if cv2.imwrite(str(self.face_dir / f"{fid}-{k}.jpg"), crop, [cv2.IMWRITE_JPEG_QUALITY, 90]):
                        st["saved"].add(k)       # not written (disk full...): tried again at the next save
                names.append(f"{fid}-{k}.jpg")
            info = st["photos"][0][2]
            tpl = self.faces.template([v for _, _, _, v, _, _ in st["photos"]])
            rec = {"id": fid, "camera": self.cam, "person_no": getattr(p, "person_no", None), "ts": now,
                   "at": datetime.now().astimezone().isoformat(timespec="seconds"), "image": names[0], "photos": names,
                   "vec": [round(float(x), 4) for x in tpl], "model": self.faces.kind,
                   "name": st["name"], "score": st["score"], "margin": st.get("margin"), "faces": len(st["vecs"]), **info}
            tmp = self.face_dir / f"{fid}.json.tmp"
            tmp.write_text(json.dumps(rec), encoding="utf-8")
            for k in range(6):                       # Windows: the app may be reading the old file right now
                try:
                    tmp.replace(self.face_dir / f"{fid}.json")
                    break
                except PermissionError:
                    if k == 5:
                        raise
                    time.sleep(0.05)
            with self.lock:
                self.face_recent.append(rec)
        except OSError as e:
            self.log.warning("face photo not saved: %s", e)

    def faces_since(self, ts=0.0):
        with self.lock:
            return [a for a in self.face_recent if a["ts"] > ts]

    # ------------------------------------------------------------------ smoking / fire
    def safety_step(self, frame, people, now):
        if self.safety is None or now - self.safety_last < self.safety_every:
            return
        self.safety_last = now
        r = self.safety.predict(frame, imgsz=int(self.cfg.get("safety_imgsz", 640)), conf=self.safety_conf * 0.6, verbose=False)[0]
        found = {"smoking": None, "fire": None}
        for c, cf, b in zip(r.boxes.cls.tolist(), r.boxes.conf.tolist(), r.boxes.xyxy.cpu().numpy()):
            lab = self.safety.names[int(c)].lower()
            for kind, labels in self.class_map.items():
                if lab in labels and cf >= self.safety_conf and (found[kind] is None or cf > found[kind][0]):
                    found[kind] = (cf, b)
        for kind in ("smoking", "fire"):
            if not self.on[kind]:
                continue
            self.safety_hits[kind].append(found[kind] is not None)
            if found[kind] is not None and sum(self.safety_hits[kind]) >= 2:      # 2 of the last 3 checks
                cf, b = found[kind]
                title = f"Fire or smoke detected in {self.cam}" if kind == "fire" else f"Person detected smoking in {self.cam}"
                self.emit(kind, frame, b, title, f"confidence {cf:.0%}", cooldown=600 if kind == "smoking" else 120)
