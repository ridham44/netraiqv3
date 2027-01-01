import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { JPEG, setup } from "./help.ts";

const md5 = (s: string) => createHash("md5").update(s).digest("hex");
/** A recorder with digest login; counts wrong logins, because a real one blocks an address after a few. */
async function recorder(pages: Record<string, string | Buffer>) {
  const r = { wrong: 0, port: 0, close: () => srv.close() }, srv = createServer((req, res) => {
    const a = Object.fromEntries([...(req.headers.authorization ?? "").matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)].map((m) => [m[1], m[2] ?? m[3]]));
    const want = md5(`${md5("admin:NVR:right")}:n1:${a.nc}:${a.cnonce}:auth:${md5(`GET:${req.url}`)}`);
    if (a.response !== want) {
      if (a.response) r.wrong++;
      return void res.writeHead(401, { "www-authenticate": 'Digest realm="NVR", nonce="n1", qop="auth", opaque="o"' }).end();
    }
    const p = pages[req.url!];
    res.writeHead(p ? 200 : 404).end(p);
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  r.port = (srv.address() as AddressInfo).port;
  return r;
}
const form = (port: number, x: object) => ({ host: "127.0.0.1", http_port: port, password: "right", ...x });

test("channels with their names, from a saved recorder too", async () => {
  const t = setup(), list = "/cgi-bin/configManager.cgi?action=getConfig&name=ChannelTitle", r = await recorder({ [list]: "table.ChannelTitle[0].Name=Entry\r\ntable.ChannelTitle[1].Name=Exit\r\n" });
  assert.deepEqual(await t.s.cameras.find(form(r.port, { brand: "dahua" })), [{ channel: 1, name: "Entry" }, { channel: 2, name: "Exit" }]);
  const id = t.s.cameras.addRecorder({ name: "N", ...form(r.port, { brand: "dahua" }) });
  assert.equal((await t.s.cameras.find({ ...form(r.port, { brand: "dahua" }), password: "", id })).length, 2);
  r.close(); t.end();
});

test("a wrong password is tried once only", async () => {
  const t = setup();
  for (const brand of ["dahua", "hikvision", "generic"]) {
    const r = await recorder({});
    await assert.rejects(t.s.cameras.find({ ...form(r.port, { brand }), password: "no", picture_pattern: "http://{host}:{port}/p/{channel}", video_pattern: "rtsp://{host}/{channel}" }), /refused/);
    assert.equal(r.wrong, 1, brand);
    r.close();
  }
  t.end();
});

test("no list: the channels that give a picture", async () => {
  const t = setup(), r = await recorder({ "/p/1": JPEG, "/p/3": JPEG, "/p/6": JPEG });
  const f = form(r.port, { brand: "generic", max: 8, picture_pattern: "http://{host}:{port}/p/{channel}", video_pattern: "rtsp://{host}/{channel}" });
  assert.deepEqual((await t.s.cameras.find(f)).map((x) => x.channel), [1, 3, 6]);
  r.close(); t.end();
});
