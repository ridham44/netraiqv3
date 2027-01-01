"""Pictures of one connection in shared memory: the connection process writes, the AI service reads, nobody waits."""
import time
from multiprocessing import shared_memory

import numpy as np

SLOTS = 3
HEAD = 64                                        # numbers (float64) before the pictures
BEAT, COUNT, FIRST, LAST, SINCE, GPU, EVERY, SLOT = range(8)
META = 16                                        # per slot: number, width, height, wall time


class Buffer:
    """EVERY is set by the reader side: seconds between pictures it wants, below 0 = none (a connection on trial)."""

    def __init__(self, shm, size):
        self.shm, self.size = shm, size
        self.head = np.ndarray((HEAD,), np.float64, shm.buf)

    @classmethod
    def create(cls, width, height):
        size = width * height * 3
        b = cls(shared_memory.SharedMemory(create=True, size=HEAD * 8 + SLOTS * size), size)
        b.head[:] = 0
        b.head[EVERY], b.head[SLOT], b.head[BEAT] = -1, -1, time.monotonic()
        return b

    @classmethod
    def attach(cls, name, size):
        return cls(shared_memory.SharedMemory(name=name), size)

    def _pixels(self, slot, w, h):
        return np.ndarray((h, w, 3), np.uint8, self.shm.buf, HEAD * 8 + slot * self.size)

    def write(self, frame, number):
        h, w = frame.shape[:2]
        slot = (int(self.head[SLOT]) + 1) % SLOTS
        m = META + 4 * slot
        self.head[m] = -1                        # being written
        self._pixels(slot, w, h)[:] = frame
        self.head[m + 1:m + 4] = w, h, time.time()
        self.head[m] = number
        self.head[SLOT] = slot

    def read(self, after=0):
        """(number, wall time, picture) of the newest picture if it is newer than `after`, else None."""
        for _ in range(3):
            slot = int(self.head[SLOT])
            if slot < 0:
                return None
            m = META + 4 * slot
            number, w, h, t = self.head[m:m + 4].tolist()
            if number < 0:
                continue
            if number <= after:
                return None
            frame = self._pixels(slot, int(w), int(h)).copy()
            if self.head[m] == number:           # not overwritten while copying
                return int(number), t, frame
        return None

    def close(self, unlink=False):
        self.head = None
        try:
            self.shm.close()
            if unlink:
                self.shm.unlink()
        except (OSError, BufferError):
            pass
