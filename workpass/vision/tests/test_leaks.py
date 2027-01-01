"""A long outage starts many connections: nothing of them may stay behind. Run: python tests/test_leaks.py"""
import gc
import os
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_recorder import Recorder  # noqa: E402
from capture.process import Connection  # noqa: E402


def handles():
    if os.name != "nt":
        return len(os.listdir("/proc/self/fd"))
    import ctypes
    n, k = ctypes.c_ulong(), ctypes.windll.kernel32
    k.GetProcessHandleCount(ctypes.c_void_p(-1), ctypes.byref(n))
    return n.value


class Leaks(unittest.TestCase):
    def test_many_connections(self):
        rec = Recorder()

        def batch():
            cs = [Connection(rec.url(), "main", False) for _ in range(5)]
            end = time.monotonic() + 20
            while time.monotonic() < end and not all(c.count for c in cs):
                for c in cs:
                    c.want(0.1)
                time.sleep(0.05)
            self.assertTrue(all(c.count for c in cs))
            for c in cs:
                c.stop()
                c.proc.wait(5)
            time.sleep(0.5)

        batch()
        gc.collect()
        before = handles()
        for _ in range(4):
            batch()
        gc.collect()
        grown = handles() - before
        print("open handles grew by", grown, "after 20 connections")
        self.assertLess(grown, 10)


if __name__ == "__main__":
    unittest.main()
