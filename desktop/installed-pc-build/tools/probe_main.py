import sqlite3, sys, os, json, base64, ctypes, time, urllib.parse
from ctypes import wintypes

db, local_state, subtype = sys.argv[1], sys.argv[2], sys.argv[3]


class DATA_BLOB(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]


def unprotect(b):
    buf = ctypes.create_string_buffer(b, len(b))
    inb = DATA_BLOB(len(b), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    out = DATA_BLOB()
    if not ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(inb), None, None, None, None, 0, ctypes.byref(out)):
        raise SystemExit("DPAPI decrypt failed")
    d = ctypes.string_at(out.pbData, out.cbData)
    ctypes.windll.kernel32.LocalFree(out.pbData)
    return d


class AUTH_INFO(ctypes.Structure):
    _fields_ = [("cbSize", ctypes.c_ulong), ("dwInfoVersion", ctypes.c_ulong),
                ("pbNonce", ctypes.c_void_p), ("cbNonce", ctypes.c_ulong),
                ("pbAuthData", ctypes.c_void_p), ("cbAuthData", ctypes.c_ulong),
                ("pbTag", ctypes.c_void_p), ("cbTag", ctypes.c_ulong),
                ("pbMacContext", ctypes.c_void_p), ("cbMacContext", ctypes.c_ulong),
                ("cbAAD", ctypes.c_ulong), ("cbData", ctypes.c_ulonglong), ("dwFlags", ctypes.c_ulong)]


def gcm_decrypt(k, nonce, data, tag):
    bc = ctypes.windll.bcrypt
    alg, h = ctypes.c_void_p(), ctypes.c_void_p()
    bc.BCryptOpenAlgorithmProvider(ctypes.byref(alg), "AES", None, 0)
    mode = ctypes.create_unicode_buffer("ChainingModeGCM")
    bc.BCryptSetProperty(alg, "ChainingMode", mode, ctypes.sizeof(mode), 0)
    kb = ctypes.create_string_buffer(k, len(k))
    bc.BCryptGenerateSymmetricKey(alg, ctypes.byref(h), None, 0, kb, len(k), 0)
    nb, tb = ctypes.create_string_buffer(nonce, len(nonce)), ctypes.create_string_buffer(tag, 16)
    info = AUTH_INFO(); info.cbSize = ctypes.sizeof(AUTH_INFO); info.dwInfoVersion = 1
    info.pbNonce, info.cbNonce = ctypes.cast(nb, ctypes.c_void_p), len(nonce)
    info.pbTag, info.cbTag = ctypes.cast(tb, ctypes.c_void_p), 16
    inb, outb, n = ctypes.create_string_buffer(data, len(data)), ctypes.create_string_buffer(len(data)), ctypes.c_ulong()
    st = bc.BCryptDecrypt(h, inb, len(data), ctypes.byref(info), None, 0, outb, len(data), ctypes.byref(n), 0)
    bc.BCryptDestroyKey(h); bc.BCryptCloseAlgorithmProvider(alg, 0)
    if st:
        raise SystemExit("AES-GCM decrypt failed")
    return outb.raw[:n.value]


ek = base64.b64decode(json.load(open(local_state, encoding="utf-8"))["os_crypt"]["encrypted_key"])
key = unprotect(ek[5:])
con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
host, user, rport, blob = con.execute(
    "select host, username, rtsp_port, password_enc from hubs where password_enc is not null").fetchone()
con.close()
blob = bytes(blob)
pw = urllib.parse.quote(gcm_decrypt(key, blob[3:15], blob[15:-16], blob[-16:]).decode("utf-8"), safe="")

os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"] = "rtsp_transport;tcp|stimeout;15000000"
import cv2
cv2.setNumThreads(1)
url = f"rtsp://{user}:{pw}@{host}:{rport}/cam/realmonitor?channel=10&subtype={subtype}"
t0 = time.time()
cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG)
if not cap.isOpened():
    raise SystemExit(f"subtype={subtype}: could NOT open")
open_s = time.time() - t0
fourcc = int(cap.get(cv2.CAP_PROP_FOURCC))
codec = "".join(chr((fourcc >> 8 * i) & 0xFF) for i in range(4))
fps_hdr = cap.get(cv2.CAP_PROP_FPS)
n, shape = 0, None
cpu0, t1 = time.process_time(), time.time()
while n < 100:
    ok, f = cap.read()
    if not ok:
        break
    n += 1
    shape = f.shape
el, cpu = time.time() - t1, time.process_time() - cpu0
cap.release()
print(f"subtype={subtype}: {shape[1]}x{shape[0]}  codec {codec}  header fps {fps_hdr:.0f}  "
      f"measured {n / el:.1f} frames/s  decode CPU {cpu / el * 100:.0f}% of one core  (opened in {open_s:.1f}s)")
