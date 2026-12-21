import sqlite3, sys, os, json, base64, ctypes
from ctypes import wintypes

db, local_state = sys.argv[1], sys.argv[2]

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

bc = ctypes.windll.bcrypt

def _key(k):
    alg = ctypes.c_void_p()
    if bc.BCryptOpenAlgorithmProvider(ctypes.byref(alg), "AES", None, 0): raise SystemExit("open alg")
    mode = ctypes.create_unicode_buffer("ChainingModeGCM")
    if bc.BCryptSetProperty(alg, "ChainingMode", mode, ctypes.sizeof(mode), 0): raise SystemExit("set gcm")
    h = ctypes.c_void_p()
    kb = ctypes.create_string_buffer(k, len(k))
    if bc.BCryptGenerateSymmetricKey(alg, ctypes.byref(h), None, 0, kb, len(k), 0): raise SystemExit("gen key")
    return alg, h

def gcm(k, nonce, data, tag=None):
    alg, h = _key(k)
    nb = ctypes.create_string_buffer(nonce, len(nonce))
    tb = ctypes.create_string_buffer(tag, 16) if tag else ctypes.create_string_buffer(16)
    info = AUTH_INFO(); info.cbSize = ctypes.sizeof(AUTH_INFO); info.dwInfoVersion = 1
    info.pbNonce = ctypes.cast(nb, ctypes.c_void_p); info.cbNonce = len(nonce)
    info.pbTag = ctypes.cast(tb, ctypes.c_void_p); info.cbTag = 16
    inb = ctypes.create_string_buffer(data, len(data)); outb = ctypes.create_string_buffer(len(data)); n = ctypes.c_ulong()
    fn = bc.BCryptDecrypt if tag else bc.BCryptEncrypt
    st = fn(h, inb, len(data), ctypes.byref(info), None, 0, outb, len(data), ctypes.byref(n), 0)
    bc.BCryptDestroyKey(h); bc.BCryptCloseAlgorithmProvider(alg, 0)
    if st: raise SystemExit(f"gcm failed 0x{st & 0xffffffff:08x}")
    return outb.raw[:n.value], tb.raw

ek = base64.b64decode(json.load(open(local_state, encoding="utf-8"))["os_crypt"]["encrypted_key"])
assert ek[:5] == b"DPAPI"
key = unprotect(ek[5:])
assert len(key) == 32

con = sqlite3.connect(db)
rows = con.execute("select id, password_enc from hubs where password_enc is not null").fetchall()
for hid, blob in rows:
    blob = bytes(blob)
    if blob[:3] == b"v10":
        print(f"hub {hid}: already v10, skipped"); continue
    pw = unprotect(blob)
    nonce = os.urandom(12)
    ct, tag = gcm(key, nonce, pw)
    new = b"v10" + nonce + ct + tag
    back, _ = gcm(key, new[3:15], new[15:-16], new[-16:])
    assert back == pw, "round-trip mismatch"
    con.execute("update hubs set password_enc=? where id=?", (new, hid))
    print(f"hub {hid}: converted to v10, round-trip OK")
con.commit(); con.close()
