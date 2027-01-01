import assert from "node:assert/strict";
import { test } from "node:test";
import { serve } from "../src/server.ts";
import { office, PHOTO, setup } from "./help.ts";

async function start() {
  const t = setup(), logged: unknown[] = [], srv = await serve(t.c, t.s, "tok", { log: (e: unknown) => logged.push(e) }), base = `http://127.0.0.1:${srv.port}`;
  const call = async (method: string, url: string, body?: unknown, token = "tok") => {
    const r = await fetch(base + url, { method, headers: { authorization: `Bearer ${token}` }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    return { status: r.status, data: await r.json() as any };
  };
  return { ...t, base, call, logged, end: async () => { await srv.close(); t.end(); } };
}

test("token, unknown calls and bad input", async () => {
  const t = await start();
  assert.equal((await t.call("GET", "/api/staff", undefined, "no")).status, 401);
  assert.equal((await t.call("POST", "/api/lock?k=tok", {}, "")).status, 401);            // a link must not be able to change anything
  assert.equal((await t.call("GET", "/api/nothing")).status, 404);
  assert.equal((await t.call("POST", "/api/staff", "{broken")).status, 400);
  assert.equal((await t.call("GET", "/photos/..%2F..%2Fworkpass.db?k=tok")).status, 404);
  assert.equal((await t.call("GET", "/photos/%E0?k=tok")).status, 400);
  assert.deepEqual(t.logged, []);
  await t.end();
});

test("staff with a photo, seen through HTTP", async () => {
  const t = await start(), s = (await t.call("POST", "/api/staff", { name: "Asha", consent: true, photos: [PHOTO] })).data;
  const r = await fetch(`${t.base}/photos/${s.photos[0]}?k=tok`);
  assert.deepEqual([r.status, r.headers.get("content-type"), (await r.arrayBuffer()).byteLength], [200, "image/jpeg", 202]);
  assert.equal((await t.call("PATCH", `/api/staff/${s.id}`, { name: "" })).data.error, "Name is required");
  await t.end();
});

test("while locked only unlocking works, photos included", async () => {
  const t = await start(), s = (await t.call("POST", "/api/staff", { name: "Asha", consent: true, photos: [PHOTO] })).data;
  await t.call("POST", "/api/pin", { pin: "1234" });
  await t.call("POST", "/api/lock");
  for (const u of ["/api/staff", "/api/events", `/photos/${s.photos[0]}`, "/api/nothing"]) assert.equal((await t.call("GET", u)).status, 423, u);
  assert.equal((await t.call("POST", "/api/unlock", { pin: "1234" })).status, 200);
  assert.equal((await t.call("GET", "/api/staff")).status, 200);
  await t.end();
});

test("the screens hear about a new entry", async () => {
  const t = await start(), o = office(t), ac = new AbortController(), r = await fetch(`${t.base}/api/events?k=tok`, { signal: ac.signal }), rd = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  await rd.read();
  t.s.passes.add({ id: "x", camera_id: o.in, at: "2027-01-01 09:00:00", dir: "in" });
  assert.match((await rd.read()).value!, /"topic":"passes","id":"x"/);
  ac.abort();
  const d = (await t.call("GET", `/api/reports/department?dept=${o.dept}`)).data;
  assert.deepEqual([d.visits, d.unknown, d.dept], [1, 1, "Work24"]);
  await t.end();
});
