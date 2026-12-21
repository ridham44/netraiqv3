// Usage: node test/mobile.e2e.mjs <website url> <DASHBOARD_PASSWORD> <SUPERADMIN_PASSWORD>
// End-to-end test of the mobile app's API (app/api/mobile) and the push trigger. Use a test database only: it switches
// cameras. With FIREBASE_SERVICE_ACCOUNT=console the server log must show exactly one "[push] <id>" line.
const B = process.argv[2] || "http://127.0.0.1:3010";
let fails = 0;
const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) fails++; };
async function call(method, path, { body, cookie, token } = {}) {
  const r = await fetch(B + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json", ...(cookie && { cookie }), ...(token && { authorization: `Bearer ${token}` }) } });
  return { status: r.status, cookie: r.headers.get("set-cookie")?.split(";")[0], data: await r.json().catch(() => null) };
}

// login
const ml = await call("POST", "/api/mobile/login", { body: { username: "admin", password: process.argv[3] } });
const M = ml.data.token;
ok(ml.status === 200 && (await call("GET", "/api/me", { token: M })).data.role === "owner", "owner login -> bearer token works");
ok((await call("POST", "/api/mobile/login", { body: { username: "superadmin", password: process.argv[4] } })).data.code === "role_not_allowed", "super-admin refused");

// cameras: a 4-channel NVR on an edge device; channels 1 and 2 have AI, channel 4 is switched off on the website
const edge = (await call("POST", "/api/manage/edges", { token: M, body: { name: "Mobile test PC", profile: "pc", max_ai: 2 } })).data;
const T = edge.token;
const hub = (await call("POST", "/api/manage/hubs", { token: M, body: { name: "Mobile test NVR", brand: "dahua", host: "192.168.0.9", username: "a", password: "b", channels: 4, pc_id: edge.edge.id } })).data;
const [c1, c2, c3, c4] = (await call("GET", "/api/edge/config", { token: T })).data.cameras.sort((a, b) => a.channel - b.channel).map((c) => c.id);
const web = (id, enabled) => call("PATCH", `/api/manage/cameras/${id}`, { token: M, body: { enabled } });
await web(c4, false);
await call("POST", "/api/ai-cameras", { token: M, body: { cams: [c1, c2] } });
const list = async () => (await call("GET", "/api/mobile/cameras", { token: M })).data;
const state = async () => JSON.stringify((await list()).cameras);
const power = (body, o = { token: M }) => call("POST", "/api/mobile/cameras", { ...o, body });
ok((await list()).online === false, "edge device not connected yet");
await call("POST", "/api/edge/heartbeat", { token: T, body: { info: {} } });
ok((await list()).online === true, "edge device online");
const before = await state();
ok((await power({ on: false })).data.changed === 3 && (await list()).cameras.every((c) => !c.on && !c.ai), "all off");
ok((await power({ on: false })).data.changed === 0, "all off twice changes nothing");
ok((await call("GET", "/api/edge/config", { token: T })).data.cameras.every((c) => !c.enabled && !c.ai_on), "the edge device is told they are off");
ok((await power({ on: true })).data.changed === 3 && (await state()) === before, "all on restores every camera and its AI; the one switched off on the website stays off");
await power({ on: false, id: c1 });
const l1 = (await list()).cameras;
ok(!l1.find((c) => c.id === c1).on && l1.find((c) => c.id === c2).ai, "one camera off, the others keep running");
await call("POST", "/api/ai-cameras", { token: M, body: { cams: [c2, c3] } });
ok((await power({ on: true, id: c1 })).data.ai_over === true, "more AI cameras than the device can run is reported");
await call("POST", "/api/ai-cameras", { token: M, body: { cams: [c1, c2] } });
ok((await state()) === before, "back to the start");
await power({ on: false, id: c1 });
await web(c1, true); await web(c1, false);
ok((await power({ on: true })).data.changed === 0, "a camera switched on and off on the website is not touched by all on");
ok((await power({ on: true, id: c4 })).data.changed === 1, "a camera that is off on the website can be switched on by itself");
ok((await power({ on: "yes" })).status === 400 && (await power({ on: true, id: "nope" })).status === 404 && (await power({ on: true }, {})).status === 401, "bad requests rejected");

// another company, and a viewer
const sa = (await call("POST", "/api/login", { body: { username: "superadmin", password: process.argv[4] } })).cookie;
const slug = `m-${Date.now().toString(36)}`;
const co2 = (await call("POST", "/api/admin/companies", { cookie: sa, body: { name: "Mobile test", slug, email: "a@acme.test", phone: "+911234567890", location: "Pune", username: `${slug}-own`, password: "first-password-1" } })).data;
await call("POST", `/api/admin/companies/${co2.id}/users`, { cookie: sa, body: { username: `${slug}-view`, password: "first-password-1", role: "viewer" } });
ok((await call("POST", "/api/mobile/login", { body: { username: `${slug}-own`, password: "first-password-1" } })).data.code === "must_change_password", "a new login must set its password on the website first");
const enter = async (u) => {
  const c = (await call("POST", "/api/login", { body: { username: u, password: "first-password-1" } })).cookie;
  await call("POST", "/api/me/password", { cookie: c, body: { current: "first-password-1", next: "second-password-2" } });
  return c;
};
await enter(`${slug}-own`);
const V = await enter(`${slug}-view`);
const O2 = (await call("POST", "/api/mobile/login", { body: { username: `${slug}-own`, password: "second-password-2" } })).data.token;
ok((await power({ on: false, id: c2 }, { token: O2 })).status === 404 && (await power({ on: false }, { token: O2 })).data.changed === 0, "another company cannot switch these cameras");
ok((await power({ on: false }, { cookie: V })).status === 403, "a viewer cannot switch cameras");
ok((await call("POST", "/api/mobile/login", { body: { username: `${slug}-view`, password: "second-password-2" } })).data.code === "role_not_allowed", "viewer refused");

// push: one phone of each company
const phone = (n) => `e2e-phone-${n}-aaaaaaaaaaaa`;
const save = (o, body) => call("PUT", "/api/mobile/device", { ...o, body });
ok((await save({ token: M }, { fid: phone(1), platform: "android" })).status === 200 && (await save({ token: O2 }, { fid: phone(2), platform: "ios" })).status === 200, "phones registered");
ok((await save({ token: M }, { fid: "x" })).status === 400 && (await save({}, { fid: phone(1) })).status === 401, "bad phone ID or no login rejected");
const d = new Date(), day = d.toISOString().slice(0, 10);
const alertFile = async (at) => {
  const id = `${day.replace(/-/g, "")}-101010-fire-${Math.floor(Math.random() * 65536).toString(16).padStart(4, "0")}`;
  const rec = { id, kind: "fire", camera: "Gate", title: "Fire seen", at: at.toISOString(), ts: at.getTime() / 1000 };
  return [id, () => call("PUT", `/api/edge/files/alerts/${day}/${id}.json`, { token: T, body: rec })];
};
const [idNew, up] = await alertFile(d), [idOld, upOld] = await alertFile(new Date(d.getTime() - 3600e3));
ok((await up()).status === 200 && (await up()).status === 200, `alert uploaded twice: log shows one "[push] ${idNew} -> 1 phone(s)"`);
ok((await upOld()).status === 200, `hour-old alert uploaded: no push for ${idOld}`);
const tp = await call("POST", "/api/mobile/test-push", { token: M });
ok(tp.status === 200 && tp.data.phones === 1 && typeof tp.data.configured === "boolean", `test push answers: ${JSON.stringify(tp.data)}`);
ok((await call("POST", "/api/mobile/test-push", { cookie: V })).status === 403, "a viewer cannot send a test push");
ok((await call("DELETE", "/api/mobile/device", { token: M, body: { fid: phone(1) } })).status === 200, "phone removed at logout");

// clean up
await call("DELETE", "/api/mobile/device", { token: O2, body: { fid: phone(2) } });
await call("DELETE", "/api/edge/files", { token: T, body: { paths: [idNew, idOld].map((i) => `alerts/${day}/${i}.json`) } });
await call("DELETE", `/api/manage/hubs/${hub.id}`, { token: M });
await call("DELETE", `/api/manage/edges/${edge.edge.id}`, { token: M });
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
