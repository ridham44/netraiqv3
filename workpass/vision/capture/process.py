"""The AI service's side of a connection process: start it, look at it, end it."""
import json
import subprocess
import sys
import threading
import time
from pathlib import Path

from . import buffer as B

SCRIPT = Path(__file__).with_name("connection.py")
START_LIMIT = 30.0                               # a busy PC may need long to start a process
READ_LIMIT = 12.0                                # reading fails by itself after 5 s: longer means frozen


class Connection:
    def __init__(self, url, kind, gpu, width=1920, height=1080, silent_s=5.0, script=SCRIPT):
        self.kind, self.gpu, self.error, self.stopped = kind, gpu, None, False
        self.buf, self.started = None, time.monotonic()
        self.proc = subprocess.Popen([sys.executable, str(script)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        try:
            self.proc.stdin.write((json.dumps({"url": url, "gpu": gpu, "width": width, "height": height,
                                               "silent_s": silent_s}) + "\n").encode())
            self.proc.stdin.flush()
        except OSError:
            pass
        threading.Thread(target=self._listen, daemon=True, name=f"video-{kind}").start()

    def _listen(self):
        for line in self.proc.stdout:
            try:
                d = json.loads(line)
                if "buffer" in d:
                    self.buf = B.Buffer.attach(d["buffer"], d["size"])
                if "error" in d:
                    self.error = d["error"]
            except (ValueError, KeyError, OSError):
                pass
        self.proc.wait()
        for pipe in (self.proc.stdout, self.proc.stdin):
            try:
                pipe.close()
            except OSError:
                pass
        self.error = self.error or "the video process ended"

    def _h(self, i):
        return float(self.buf.head[i]) if self.buf is not None and self.buf.head is not None else 0.0

    count = property(lambda s: int(s._h(B.COUNT)))
    first = property(lambda s: s._h(B.FIRST))
    last = property(lambda s: s._h(B.LAST))
    since = property(lambda s: s._h(B.SINCE))
    on_gpu = property(lambda s: s._h(B.GPU) > 0)

    def frozen(self, m, slept_until=0.0):
        beat = self._h(B.BEAT)
        limit, beat = (READ_LIMIT, beat) if beat else (START_LIMIT, self.started)
        return self.error is None and m - max(beat, slept_until) > limit

    def want(self, every):
        if self.buf is not None and self.buf.head is not None:
            self.buf.head[B.EVERY] = every

    def read(self, after=0):
        return self.buf.read(after) if self.buf is not None and self.buf.head is not None else None

    def stop(self):
        """Ends the process even when it is frozen inside the decoder or the graphics driver."""
        if self.stopped:
            return
        self.stopped = True
        self.proc.kill()
