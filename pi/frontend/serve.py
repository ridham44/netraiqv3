"""WorkPass screens on this PC, backend on the Pi.

Serves the WorkPass web screens at http://localhost:<port> and forwards their requests to the WorkPass backend
(pi/backend/server.js) on the Raspberry Pi:  /ipc -> the backend's API, /media/... -> camera pictures and video.
Uses only the Python standard library.

usage:  python serve.py --backend http://work24rspi.local:8080 [--port 5180] [--token SECRET] [--renderer DIR]
        (or set WORKPASS_BACKEND / WORKPASS_TOKEN)
"""
import argparse
import http.client
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
ap = argparse.ArgumentParser(description="WorkPass screens on this PC, backend on the Pi")
ap.add_argument("--backend", default=os.environ.get("WORKPASS_BACKEND", "http://work24rspi.local:8080"))
ap.add_argument("--port", type=int, default=int(os.environ.get("WORKPASS_UI_PORT", "5180")))
ap.add_argument("--host", default="127.0.0.1", help="127.0.0.1 = this PC only")
ap.add_argument("--token", default=os.environ.get("WORKPASS_TOKEN", ""))
ap.add_argument("--renderer", default=str(HERE / "renderer"), help="folder with index.html and assets/")
args = ap.parse_args()

ROOT = Path(args.renderer).resolve()
BACK = urlsplit(args.backend)
if not (ROOT / "index.html").exists():
    sys.exit(f"no WorkPass screens in {ROOT} (copy dist/renderer there)")

TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css",
         ".svg": "image/svg+xml", ".png": "image/png", ".woff": "font/woff", ".woff2": "font/woff2",
         ".json": "application/json", ".ico": "image/x-icon"}
# The screens were built for the desktop window: pictures come from http://127.0.0.1:<port>. Here they come from
# this server's /media/ instead, which forwards to the Pi.
MEDIA_FROM = b"a=`http://127.0.0.1:${i.get(`mp`)}`"
MEDIA_TO = b"a=`${location.origin}/media`"


def page(name: str) -> bytes:
    data = (ROOT / name).read_bytes()
    if name == "index.html":
        data = data.replace(b'<script type="module"', b'<script src="./workpass-shim.js"></script>\n  <script type="module"', 1)
        data = data.replace(b"<title>NetraIQ Offline</title>", b"<title>NetraIQ WorkPass</title>")
    elif name.startswith("assets/") and name.endswith(".js") and MEDIA_FROM in data:
        data = data.replace(MEDIA_FROM, MEDIA_TO)
    return data


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "WorkPassUI"

    def log_message(self, fmt, *a):
        if not self.path.startswith(("/media/snap", "/media/live")):
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % a))

    def forward(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        conn = http.client.HTTPConnection(BACK.hostname, BACK.port or 80, timeout=30)
        hdr = {"Content-Type": self.headers.get("Content-Type", "application/json")}
        if args.token:
            hdr["X-WorkPass-Token"] = args.token
        try:
            conn.request(self.command, self.path, body=body, headers=hdr)
            r = conn.getresponse()
        except OSError as e:
            msg = b'{"error":"Cannot reach the WorkPass backend at ' + args.backend.encode() + b': ' + str(e).encode()[:120] + b'"}'
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)
            return
        self.send_response(r.status)
        ctype = r.getheader("Content-Type", "application/octet-stream")
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", r.getheader("Cache-Control", "no-store"))
        streaming = ctype.startswith("multipart/")          # live video: pass chunks on as they arrive
        clen = r.getheader("Content-Length")
        if clen and not streaming:
            self.send_header("Content-Length", clen)
        else:
            self.send_header("Connection", "close")
            self.close_connection = True
        self.end_headers()
        try:
            while True:
                chunk = r.read1(65536) if streaming else r.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)
                if streaming:
                    self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            conn.close()

    def do_POST(self):
        if self.path == "/ipc":
            return self.forward()
        self.send_error(404)

    def do_GET(self):
        p = urlsplit(self.path).path
        if p.startswith("/media/"):
            return self.forward()
        if p == "/workpass-shim.js":
            data, ctype = (HERE / "workpass-shim.js").read_bytes(), TYPES[".js"]
        else:
            name = "index.html" if p in ("/", "/index.html") else p.lstrip("/")
            f = (ROOT / name).resolve()
            if not str(f).startswith(str(ROOT)) or not f.is_file():
                return self.send_error(404)
            data, ctype = page(name), TYPES.get(f.suffix, "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"WorkPass screens: http://localhost:{args.port}   backend: {args.backend}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
