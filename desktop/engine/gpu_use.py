"""Graphics card use in percent for the sidebar (Windows): one short line of JSON every few seconds, until the app closes.

Same number as Task Manager: per graphics card the busiest engine type (3D, video decode, ...), all programs together.
Reads the Windows performance counters directly, which costs almost nothing (PowerShell's Get-Counter takes seconds)."""
import ctypes as C
import json
import re
import sys
import time
from ctypes import wintypes as W

EVERY = float(sys.argv[1]) if len(sys.argv) > 1 else 4.0
PDH_FMT_DOUBLE, PDH_MORE_DATA = 0x200, 0x800007D2


class Val(C.Structure):
    _fields_ = [("status", W.DWORD), ("value", C.c_double)]


class Item(C.Structure):
    _fields_ = [("name", W.LPWSTR), ("v", Val)]


def main():
    pdh = C.WinDLL("pdh")
    for f in (pdh.PdhOpenQueryW, pdh.PdhAddEnglishCounterW, pdh.PdhCollectQueryData, pdh.PdhGetFormattedCounterArrayW):
        f.restype = W.DWORD
    pdh.PdhAddEnglishCounterW.argtypes = [C.c_void_p, W.LPCWSTR, C.c_void_p, C.c_void_p]
    pdh.PdhCollectQueryData.argtypes = [C.c_void_p]
    pdh.PdhGetFormattedCounterArrayW.argtypes = [C.c_void_p, W.DWORD, C.POINTER(W.DWORD), C.POINTER(W.DWORD), C.c_void_p]
    q, c = C.c_void_p(), C.c_void_p()
    if pdh.PdhOpenQueryW(None, None, C.byref(q)) or \
            pdh.PdhAddEnglishCounterW(q, r"\GPU Engine(*)\Utilization Percentage", None, C.byref(c)):
        return
    pdh.PdhCollectQueryData(q)
    time.sleep(1)
    while True:
        pdh.PdhCollectQueryData(q)
        size, n = W.DWORD(0), W.DWORD(0)
        use = {}
        if pdh.PdhGetFormattedCounterArrayW(c, PDH_FMT_DOUBLE, C.byref(size), C.byref(n), None) == PDH_MORE_DATA:
            buf = C.create_string_buffer(size.value)
            if pdh.PdhGetFormattedCounterArrayW(c, PDH_FMT_DOUBLE, C.byref(size), C.byref(n), buf) == 0:
                for it in C.cast(buf, C.POINTER(Item))[:n.value]:
                    m = re.search(r"(luid_\w+?_0x\w+?)_phys_\d+_eng_\d+_engtype_(.*)$", it.name or "", re.I)
                    if m and it.v.status in (0, 1):
                        k = (m[1], m[2])
                        use[k] = use.get(k, 0.0) + it.v.value
        print(json.dumps({"gpu": round(min(100.0, max(use.values(), default=0.0)))}), flush=True)   # app gone: pipe error ends this
        time.sleep(EVERY)


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyboardInterrupt):
        pass
