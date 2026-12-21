import sqlite3, sys, json, time

db, mode = sys.argv[1], sys.argv[2]
cam = "cam-c23afba2aa"
con = sqlite3.connect(db)
bak = sqlite3.connect(db + f".bak-{time.strftime('%H%M%S')}")
con.backup(bak)
bak.close()
host, user, rport = con.execute("select host, username, rtsp_port from hubs where password_enc is not null").fetchone()
s = json.loads(con.execute("select settings from cameras where id=?", (cam,)).fetchone()[0] or "{}")
ai = s.get("ai") or {}
if mode == "on":
    ai["camera"] = {"rtsp_url": f"rtsp://{user}:{{password}}@{host}:{rport}/cam/realmonitor?channel=10&subtype=0",
                    "width": 1920, "height": 1080}
    ai["faces"] = {"snapshots": False}       # faces straight from the 1080p video
else:
    ai.pop("camera", None)
    ai.pop("faces", None)
if ai:
    s["ai"] = ai
else:
    s.pop("ai", None)
con.execute("update cameras set settings=? where id=?", (json.dumps(s), cam))
con.commit()
con.close()
print(f"main stream {mode}; ai override now: {json.dumps(s.get('ai', {}))}")
