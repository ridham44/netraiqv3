import json, os, struct, sys

asar = sys.argv[1]
outdir = sys.argv[2]
with open(asar, "rb") as f:
    data = f.read()

# Chromium Pickle header
(header_total,) = struct.unpack("<I", data[4:8])
(json_len,) = struct.unpack("<I", data[12:16])
header_json = data[16:16+json_len].decode("utf-8")
base = 8 + header_total  # start of file data region (aligned)
header = json.loads(header_json)

def walk(node, path):
    if "files" in node:
        for name, child in node["files"].items():
            walk(child, path + [name])
    elif "offset" not in node:
        return  # unpacked or special node
    else:
        off = int(node["offset"])
        size = int(node["size"])
        start = base + off
        blob = data[start:start+size]
        rel = os.path.join(*path)
        dest = os.path.join(outdir, rel)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as o:
            o.write(blob)

walk(header, [])
print("extracted to", outdir)
