"""A recorder on this PC for the tests: main and sub-stream that can be cut, go silent or refuse the login.
The video is made here (plain grey pictures, H.264 without compression), so no office pictures are needed."""
import base64
import re
import socket
import struct
import threading
import time


class Bits:
    def __init__(self):
        self.b = []

    def u(self, v, n):
        self.b += [(v >> (n - 1 - i)) & 1 for i in range(n)]
        return self

    def ue(self, v):
        n = (v + 1).bit_length()
        return self.u(0, n - 1).u(v + 1, n)

    def align(self, v=0):
        while len(self.b) % 8:
            self.b.append(v)
        return self

    def data(self):
        return bytes(int("".join(map(str, self.b[i:i + 8])), 2) for i in range(0, len(self.b), 8))


def nal(kind, bits):
    bits.u(1, 1).align()
    return bytes([kind]) + re.sub(rb"\x00\x00(?=[\x00-\x03])", b"\x00\x00\x03", bits.data())


def sps(w, h):
    return nal(0x67, Bits().u(66, 8).u(0xC0, 8).u(30, 8).ue(0).ue(0).ue(2).ue(1).u(0, 1).ue(w // 16 - 1).ue(h // 16 - 1)
               .u(1, 1).u(1, 1).u(0, 1).u(0, 1))


PPS = nal(0x68, Bits().ue(0).ue(0).u(0, 1).u(0, 1).ue(0).ue(0).ue(0).u(0, 1).u(0, 2).ue(0).ue(0).ue(0).u(0, 3))


def picture(w, h, grey, n):
    """Every block is stored as plain pixels."""
    b = Bits().ue(0).ue(7).ue(0).u(0, 4).ue(n % 2).u(0, 2).ue(0)
    pixels = bytes([grey]) * 256 + bytes([128]) * 128
    out = b""
    for _ in range(w // 16 * (h // 16)):
        b.ue(25).align()
        out += b.data() + pixels
        b = Bits()
    return bytes([0x65]) + out + b"\x80"


class Recorder:
    def __init__(self, fps=12):
        self.mode, self.logins, self.fps = {"main": "ok", "sub": "ok"}, {"main": 0, "sub": 0}, fps
        self.size = {"main": (320, 176), "sub": (160, 96)}
        self.sps = {k: sps(*s) for k, s in self.size.items()}
        self.video = {k: [picture(*self.size[k], 60 + 10 * i, i) for i in range(10)] for k in self.size}
        self.port, self.server = 0, None
        self.on()

    def url(self, kind="main"):
        return f"rtsp://127.0.0.1:{self.port}/cam/realmonitor?channel=1&subtype={int(kind == 'sub')}"

    def on(self):
        s = socket.socket()
        s.bind(("127.0.0.1", self.port))
        s.listen(20)
        self.port, self.server = s.getsockname()[1], s
        threading.Thread(target=self._accept, args=(s,), daemon=True).start()

    def off(self):
        self.server.close()
        self.mode.update(main="cut", sub="cut")

    def _accept(self, s):
        while True:
            try:
                c = s.accept()[0]
            except OSError:
                return
            threading.Thread(target=self._serve, args=(c,), daemon=True).start()

    def _play(self, s, kind, stop):
        q, i, t0 = 0, 0, time.monotonic()
        try:
            while not stop.is_set():
                if self.mode[kind] in ("cut", "deny"):
                    s.shutdown(socket.SHUT_RDWR)
                    return
                if self.mode[kind] == "ok":
                    n = self.video[kind][i % 10]
                    parts = [n[1 + x:1 + x + 1398] for x in range(0, len(n) - 1, 1398)]
                    for x, c in enumerate(parts):
                        last = x == len(parts) - 1
                        p = bytes([0x7C, (0x80 if x == 0 else 0) | (0x40 if last else 0) | 5]) + c
                        s.sendall(b"$\x00" + struct.pack(">H", len(p) + 12) + struct.pack(
                            ">BBHII", 0x80, 96 | (last << 7), q & 0xFFFF, i * 90000 // self.fps & 0xFFFFFFFF, 1) + p)
                        q += 1
                i += 1
                time.sleep(max(0.0, t0 + i / self.fps - time.monotonic()))
        except OSError:
            pass

    def _serve(self, s):
        buf, stop = b"", threading.Event()
        try:
            while True:
                while True:
                    while buf[:1] == b"$" and len(buf) >= 4 and len(buf) >= 4 + struct.unpack(">H", buf[2:4])[0]:
                        buf = buf[4 + struct.unpack(">H", buf[2:4])[0]:]
                    if buf[:1] != b"$" and b"\r\n\r\n" in buf:
                        break
                    d = s.recv(4096)
                    if not d:
                        return
                    buf += d
                head, buf = buf.split(b"\r\n\r\n", 1)
                head = head.decode(errors="replace")
                cmd, url = head.split()[:2]
                kind = "sub" if "subtype=1" in url else "main"
                seq = re.search(r"CSeq: *(\d+)", head, re.I).group(1)
                while self.mode[kind] == "silent" and not stop.is_set():
                    time.sleep(0.1)
                if cmd == "DESCRIBE":
                    self.logins[kind] += 1
                    if self.mode[kind] == "deny":
                        s.sendall(f"RTSP/1.0 401 Unauthorized\r\nCSeq: {seq}\r\n\r\n".encode())
                        return
                extra, body = "Session: 1\r\n", ""
                if cmd == "OPTIONS":
                    extra = "Public: DESCRIBE, SETUP, PLAY, TEARDOWN\r\n"
                elif cmd == "DESCRIBE":
                    b64 = [base64.b64encode(x).decode() for x in (self.sps[kind], PPS)]
                    extra = "Content-Type: application/sdp\r\n"
                    body = ("v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=t\r\nc=IN IP4 0.0.0.0\r\nt=0 0\r\nm=video 0 RTP/AVP 96\r\n"
                            "a=rtpmap:96 H264/90000\r\na=fmtp:96 packetization-mode=1;sprop-parameter-sets="
                            f"{b64[0]},{b64[1]}\r\na=control:t0\r\n")
                elif cmd == "SETUP":
                    extra = "Transport: RTP/AVP/TCP;unicast;interleaved=0-1\r\nSession: 1\r\n"
                s.sendall(f"RTSP/1.0 200 OK\r\nCSeq: {seq}\r\n{extra}Content-Length: {len(body)}\r\n\r\n{body}".encode())
                if cmd == "PLAY":
                    threading.Thread(target=self._play, args=(s, kind, stop), daemon=True).start()
                if cmd == "TEARDOWN":
                    return
        except (OSError, AttributeError, ValueError, IndexError):
            pass
        finally:
            stop.set()
            s.close()
