// Usage: node test/e2e.mjs <website url> <DASHBOARD_PASSWORD> <SUPERADMIN_PASSWORD>   (needs the running website + database)
// End-to-end test of the API (app/api): browser flows + edge device flows + isolation between companies.
const B = process.argv[2] || "http://127.0.0.1:3010";
let fails = 0;
const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) fails++; };
async function call(method, path, { body, cookie, token, raw, ctype } = {}) {
  const h = {};
  if (cookie) h.cookie = cookie;
  if (token) h.authorization = `Bearer ${token}`;
  if (body !== undefined && !raw) h["content-type"] = "application/json";
  if (raw) h["content-type"] = ctype || "image/jpeg";
  const r = await fetch(B + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const t = r.headers.get("content-type") || "";
  return { status: r.status, cookie: r.headers.get("set-cookie")?.split(";")[0], data: t.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

const login = await call("POST", "/api/login", { body: { username: "admin", password: process.argv[3] } });
ok(login.status === 200 && login.cookie, "built-in owner login");
const C = login.cookie;
const me = await call("GET", "/api/me", { cookie: C });
ok(me.data.company?.slug === "work24" && me.data.connected, `me -> company ${me.data.company?.slug}, connected`);

const edge = await call("POST", "/api/manage/edges", { cookie: C, body: { name: "Office PC", profile: "pc", max_ai: 2 } });
ok(edge.status === 200 && edge.data.token?.startsWith("nqe_"), "add edge device -> token shown once");
const T = edge.data.token, pc = edge.data.edge.id;
const hub = await call("POST", "/api/manage/hubs", { cookie: C, body: { name: "Office NVR", brand: "dahua", host: "192.168.0.200", username: "admin", password: "nvr-secret", channels: 4, pc_id: pc } });
ok(hub.status === 200, "add Dahua NVR hub with 4 channels");
const ip = await call("POST", "/api/manage/cameras", { cookie: C, body: { kind: "ip", name: "Gate Wi-Fi cam", pc_id: pc, rtsp_url: "rtsp://admin:{password}@192.168.0.55:554/stream1", password: "ip-secret" } });
ok(ip.status === 200, "add Wi-Fi/IP camera");
const wc = await call("POST", "/api/manage/cameras", { cookie: C, body: { kind: "webcam", name: "Desk webcam", pc_id: pc, index: 0 } });
ok(wc.status === 200, "add webcam");
const bad = await call("POST", "/api/manage/cameras", { cookie: C, body: { kind: "ip", name: "x", pc_id: pc, rtsp_url: "ftp://nope" } });
ok(bad.status === 400, `bad camera address rejected: ${bad.data.error}`);

const all = await call("GET", "/api/manage", { cookie: C });
const mineCams = all.data.cameras.filter((c) => c.hub_id === hub.data.id || [ip.data.id, wc.data.id].includes(c.id));
ok(mineCams.length === 6 && all.data.hubs.some((h) => h.id === hub.data.id), `manage lists the hub's 4 channels + 2 cameras (${mineCams.length})`);
const txt = JSON.stringify(all.data);
ok(!txt.includes("nvr-secret") && !txt.includes("ip-secret") && !txt.includes("password_enc") && !txt.includes("secret_enc") && !txt.includes("device_key"),
   "web panel never receives passwords, encrypted secrets or device keys");

const cfg = await call("GET", "/api/edge/config", { token: T });
ok(cfg.status === 200 && cfg.data.cameras.length === 6, `edge config: ${cfg.data.cameras?.length} cameras`);
const ch2 = cfg.data.cameras.find((c) => c.channel === 2);
ok(ch2?.source.snapshot_url === "https://192.168.0.200/cgi-bin/snapshot.cgi?channel=2" && ch2.source.password === "nvr-secret"
   && ch2.source.rtsp_url === "rtsp://admin:{password}@192.168.0.200:554/cam/realmonitor?channel=2&subtype=1", "NVR channel resolved to Dahua URLs + decrypted password");
const ipc = cfg.data.cameras.find((c) => c.kind === "ip");
ok(ipc.source.password === "ip-secret", "IP camera password delivered only to its edge device");
ok(ipc.source.rtsp_url === "rtsp://admin:{password}@192.168.0.55:554/stream1", "IP camera stream address delivered to its edge device");
ok(cfg.data.cameras.find((c) => c.kind === "webcam").source.webcam === 0, "webcam index delivered");
ok((await call("GET", "/api/edge/config", { token: "nqe_" + "x".repeat(43) })).status === 401, "unknown edge token rejected");

ok((await call("POST", "/api/edge/heartbeat", { token: T, body: { info: { os: "win32", version: "2.0.0" } } })).status === 200, "edge heartbeat");
const site = await call("GET", "/api/site", { cookie: C });
ok(site.data.online === true, "site shows edge device online");
const cam = ch2.id;
const ing = await call("POST", "/api/edge/ingest", { token: T, body: { device_id: cam, p: { type: "cabin", in_cabin: 3, visitors_today: 9, peak_today: 4, objects_now: { laptop: 2 } } } });
ok(ing.status === 200 && ing.data.ok, "edge ingests cabin data");
await call("POST", "/api/edge/ingest", { token: T, body: { items: [{ device_id: cam, p: { type: "person_in", person_id: 7, person_no: 1 } }] } });
const live = await call("GET", `/api/live-cabin?ids=${cam}`, { cookie: C });
ok(live.data[0]?.in_cabin === 3, "browser reads live cabin from PostgreSQL");
const vis = await call("GET", `/api/visits?ids=${cam}`, { cookie: C });
ok(vis.data.length === 1 && vis.data[0].status === "inside", "browser reads visits");

const sel = await call("POST", "/api/ai-cameras", { cookie: C, body: { cams: [cam, ipc.id] } });
ok(sel.status === 200, "select 2 cameras for AI");
ok((await call("POST", "/api/ai-cameras", { cookie: C, body: { cams: cfg.data.cameras.slice(0, 3).map((c) => c.id) } })).status === 400, "3rd AI camera over max_ai=2 rejected");
await call("POST", "/api/ai-cameras", { cookie: C, body: { cams: [cam, ipc.id] } });
const cfg2 = await call("GET", "/api/edge/config", { token: T });
ok(cfg2.data.cameras.filter((c) => c.ai_on).length === 2, "edge config reflects AI selection");

const as = await call("POST", "/api/edge/ai-select", { token: T, body: { cams: [ipc.id, cam, wc.data.id] } });
ok(as.status === 200 && as.data.cams.length === 2, "edge timed session selects AI cameras (capped at max_ai)");
await call("POST", "/api/ai-cameras", { cookie: C, body: { cams: [cam, ipc.id] } });
const st = await call("PUT", "/api/edge/gw/state", { token: T, body: { cams: cfg.data.cameras.map((c) => ({ key: c.id, ai: c.id === cam, can_ai: true, snap_age: 1, snap_err: null, has_snap: true })), mem_free_mb: 3000 } });
ok(Array.isArray(st.data.watch), "edge pushes camera state");
ok((await call("PUT", `/api/edge/gw/snap/${cam}`, { token: T, raw: JPG })).status === 200, "edge pushes snapshot");
const snap = await call("GET", `/api/gw/snap/${cam}.jpg`, { cookie: C });
ok(snap.status === 200 && Buffer.compare(snap.data, JPG) === 0, "browser gets the snapshot through the relay");
const gwc = await call("GET", "/api/gw/api/cams", { cookie: C });
ok(gwc.data.cams.length === 6 && gwc.data.max_ai === 2, "relay camera list");
const st2 = await call("PUT", "/api/edge/gw/state", { token: T, body: { cams: [{ key: cam, ai: true, can_ai: true, has_snap: true }] } });
ok(st2.data.watch.includes(cam), "edge is told the camera is being watched");

// MJPEG: open the stream, push 2 frames, read them back
const ctl = new AbortController();
const vr = await fetch(`${B}/api/gw/ai/${cam}/video`, { headers: { cookie: C }, signal: ctl.signal });
ok(vr.headers.get("content-type")?.startsWith("multipart/x-mixed-replace"), "MJPEG stream opens");
const reader = vr.body.getReader();
await call("PUT", `/api/edge/gw/frame/${cam}`, { token: T, raw: JPG });
await call("PUT", `/api/edge/gw/frame/${cam}`, { token: T, raw: JPG });
let got = "";
for (let i = 0; i < 5 && (got.match(/Content-Type: image\/jpeg/g) || []).length < 2; i++) got += Buffer.from((await reader.read()).value).toString("latin1");
ok((got.match(/Content-Type: image\/jpeg/g) || []).length >= 2, "frames from the edge reach the browser live");
ctl.abort();

ok((await call("PUT", "/api/edge/files/reports/r1.json", { token: T, raw: Buffer.from('{"id":"r1"}'), ctype: "application/octet-stream" })).status === 200, "edge writes a file");
await call("PUT", "/api/edge/files/index.json", { token: T, raw: Buffer.from('[{"id":"r1"}]'), ctype: "application/octet-stream" });
const rep = await call("GET", "/api/ai-reports", { cookie: C });
ok(rep.data.reports?.[0]?.id === "r1", "browser lists AI reports written by the edge");
await call("POST", "/api/ai-reports", { cookie: C, body: { window: "today" } });
const reqs = await call("GET", "/api/edge/files?prefix=requests/", { token: T });
ok(reqs.data.some((f) => f.name.endsWith(".json")), "edge sees the report request from the website");
await call("DELETE", "/api/edge/files", { token: T, body: { paths: reqs.data.map((f) => `requests/${f.name}`) } });
const cl = await call("POST", "/api/edge/commands/claim", { token: T });
ok(cl.status === 200, "edge claims commands (none waiting)");

// ------------------------------------------------------------------ more of the API
// login, pages and the middleware
ok((await call("POST", "/api/login", { body: { username: "admin", password: "wrong-password" } })).status === 401, "wrong password rejected");
ok((await fetch(B + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" })).status === 400, "invalid JSON body -> 400");
ok((await call("GET", "/api/cameras")).status === 401, "API without login -> 401");
const home = await fetch(B + "/cameras", { redirect: "manual" });
ok([302, 307].includes(home.status) && home.headers.get("location")?.includes("/login"), "page without login -> sign-in page");
const rr = await fetch(B + "/reports", { headers: { cookie: C }, redirect: "manual" });
ok(rr.status === 307 && new URL(rr.headers.get("location"), B).pathname === "/", "page /reports -> home page (AI reports dashboard)");
for (const pg of ["/", "/cameras", "/live", "/table", "/visits", "/notifications", "/staff", "/setup", "/account"]) {
  const r = await fetch(B + pg, { headers: { cookie: C }, redirect: "manual" });
  ok(r.status === 200, `page ${pg} renders (${r.status})`);
}

// setup page: edit and remove
await call("PATCH", `/api/manage/edges/${pc}`, { cookie: C, body: { name: "Office PC 2" } });
ok((await call("GET", "/api/manage", { cookie: C })).data.edges.some((e) => e.id === pc && e.name === "Office PC 2"), "rename edge device");
await call("PATCH", `/api/manage/hubs/${hub.data.id}`, { cookie: C, body: { channels: 2 } });
ok((await call("GET", "/api/edge/config", { token: T })).data.cameras.filter((c) => c.channel).length === 2, "lower hub channels 4 -> 2 removes 2 cameras");
await call("PATCH", `/api/manage/cameras/${ip.data.id}`, { cookie: C, body: { password: "new-secret", rtsp_url: "rtsp://admin:{password}@192.168.0.56:554/s" } });
const ipc2 = (await call("GET", "/api/edge/config", { token: T })).data.cameras.find((c) => c.id === ip.data.id);
ok(ipc2.source.password === "new-secret" && ipc2.source.rtsp_url.includes("192.168.0.56"), "edit IP camera address and password");
await call("PATCH", `/api/manage/cameras/${ip.data.id}`, { cookie: C, body: { default: true } });
ok((await call("GET", "/api/cameras", { cookie: C })).data.default === ip.data.id, "set default camera");
await call("PATCH", `/api/manage/cameras/${wc.data.id}`, { cookie: C, body: { enabled: false } });
ok(!(await call("GET", "/api/cameras", { cookie: C })).data.cameras.some((c) => c.id === wc.data.id), "switched-off camera hidden from pages");
ok((await call("DELETE", `/api/manage/cameras/${cam}`, { cookie: C })).status === 400, "NVR channel cannot be deleted on its own");
ok((await call("PATCH", `/api/manage/cameras/${ip.data.id}`, { cookie: C, body: { pc_id: "not-a-uuid" } })).status === 400, "bad edge device id rejected");

// live pictures: person crops, bad uploads
ok((await call("PUT", `/api/edge/gw/person/${cam}/5`, { token: T, raw: JPG })).status === 200, "edge pushes a person crop");
const pcrop = await call("GET", `/api/gw/ai/${cam}/person/5.jpg`, { cookie: C });
ok(pcrop.status === 200 && Buffer.compare(pcrop.data, JPG) === 0, "browser gets the person crop");
ok((await call("PUT", `/api/edge/gw/snap/${cam}`, { token: T, raw: Buffer.from("not a jpeg") })).status === 400, "non-JPEG picture rejected");

// notifications written by the edge
const AID = "20261213-101010-fall-abcd", APATH = `alerts/2026-12-13/${AID}.jpg`;
await call("PUT", `/api/edge/files/${APATH}`, { token: T, raw: JPG });
await call("PUT", "/api/edge/files/alerts/index.json", { token: T, raw: Buffer.from(JSON.stringify([{ id: AID, kind: "fall", at: "2026-12-13T04:40:10Z", image: APATH }])), ctype: "application/octet-stream" });
ok((await call("GET", "/api/notifications", { cookie: C })).data.notifications.length === 1, "notifications list");
ok((await call("GET", "/api/notifications?kind=fire", { cookie: C })).data.notifications.length === 0, "notifications filter by kind");
const nimg = await call("GET", `/api/notifications/image?path=${encodeURIComponent(APATH)}`, { cookie: C });
ok(nimg.status === 200 && Buffer.compare(nimg.data, JPG) === 0, "notification picture");
await call("DELETE", `/api/notifications/${AID}`, { cookie: C });
ok((await call("GET", "/api/notifications", { cookie: C })).data.notifications.length === 0
   && (await call("GET", `/api/notifications/image?path=${encodeURIComponent(APATH)}`, { cookie: C })).status === 404, "clear a notification with its picture");
ok((await call("GET", "/api/edge/files/missing.json", { token: T })).status === 404, "edge: missing file -> 404");
ok((await call("PUT", "/api/edge/files/x..json", { token: T, raw: JPG })).status === 400, "edge: bad file path rejected");

// staff (face enrollment)
const photo = `data:image/jpeg;base64,${JPG.toString("base64")}`;
ok((await call("POST", "/api/staff", { cookie: C, body: { name: "Ravi", photos: [photo] } })).status === 400, "staff without consent rejected");
const stf = await call("POST", "/api/staff", { cookie: C, body: { name: "Ravi", role: "Driver", consent: true, photos: [photo] } });
ok(stf.status === 200, "enroll staff with a face photo");
ok((await call("GET", "/api/staff", { cookie: C })).data.staff.some((x) => x.id === stf.data.staff.id), "staff list");
const sp = await call("GET", `/api/staff/photo?f=${stf.data.staff.photos[0]}`, { cookie: C });
ok(sp.status === 200 && Buffer.compare(sp.data, JPG) === 0, "staff photo");
await call("DELETE", `/api/staff/${stf.data.staff.id}`, { cookie: C });
ok(!(await call("GET", "/api/staff", { cookie: C })).data.staff.some((x) => x.id === stf.data.staff.id), "remove staff");

// AI questions and translations go to the edge as requests
ok((await call("POST", "/api/ai-ask", { cookie: C, body: { question: "How many visitors today?" } })).status === 200, "ask the AI a question");
ok(Array.isArray((await call("GET", "/api/ai-ask", { cookie: C })).data.qa), "list questions");
ok((await call("POST", "/api/ai-reports", { cookie: C, body: { translate: "r1-report" } })).status === 200, "ask for a translation");
ok((await call("GET", "/api/ai-reports?id=missing-id", { cookie: C })).status === 404, "missing report -> 404");
const reqs2 = await call("GET", "/api/edge/files?prefix=requests/", { token: T });
ok(reqs2.data.length === 2, `edge sees the question and the translation request (${reqs2.data.length})`);
await call("DELETE", "/api/edge/files", { token: T, body: { paths: reqs2.data.map((f) => `requests/${f.name}`) } });
ok((await call("POST", "/api/edge/commands/1/finish", { token: T, body: { status: "bogus" } })).status === 400, "edge: bad command status rejected");

// new edge token: the old one stops at once
const nt = await call("POST", `/api/manage/edges/${pc}/token`, { cookie: C });
ok((await call("GET", "/api/edge/config", { token: T })).status === 401, "old edge token stops working at once");
ok((await call("GET", "/api/edge/config", { token: nt.data.token })).status === 200, "new edge token works");
const T2 = nt.data.token;

// isolation: a second company must not see or touch the first company's cameras
const sa = await call("POST", "/api/login", { body: { username: "superadmin", password: process.argv[4], portal: "admin" } });
const co2 = await call("POST", "/api/admin/companies", { cookie: sa.cookie, body: { name: "Acme", slug: "acme-test", email: "a@acme.test", phone: "+911234567890", location: "Pune", username: "acmeowner", password: "acme-password-1" } });
ok(co2.status === 200, "super-admin creates a second company");
const L2 = await call("POST", "/api/login", { body: { username: "acmeowner", password: "acme-password-1" } });
const pw = await call("POST", "/api/me/password", { cookie: L2.cookie, body: { current: "acme-password-1", next: "acme-password-2" } });
ok(pw.status === 200, "new login changes its first password");
const c2 = (await call("GET", "/api/cameras", { cookie: L2.cookie })).data;
ok(c2.cameras?.length === 0, "second company sees none of the first company's cameras");
ok((await call("GET", `/api/gw/snap/${cam}.jpg`, { cookie: L2.cookie })).status === 404, "second company cannot open the first company's video");
ok((await call("PATCH", `/api/manage/cameras/${cam}`, { cookie: L2.cookie, body: { name: "hacked" } })).status === 404, "second company cannot edit the first company's camera");
const e2 = await call("POST", "/api/manage/edges", { cookie: L2.cookie, body: { name: "Acme PC" } });
ok((await call("POST", "/api/edge/ingest", { token: e2.data.token, body: { device_id: cam, p: { type: "heartbeat" } } })).status === 403, "another company's edge device cannot send data for this camera");

// roles and the Admin portal
ok((await call("GET", "/api/admin/mail", { cookie: sa.cookie })).data.configured === false, "admin: e-mail status");
ok((await call("GET", "/api/admin/companies", { cookie: sa.cookie })).data.companies.some((x) => x.slug === "acme-test"), "admin: companies list");
ok((await call("GET", "/api/cameras", { cookie: sa.cookie })).data.code === "admin_only", "Admin portal never opens camera data");
ok((await call("GET", "/api/admin/companies", { cookie: C })).status === 403, "company owner cannot open the Admin portal");
const vu = await call("POST", `/api/admin/companies/${co2.data.id}/users`, { cookie: sa.cookie, body: { username: "acmeviewer", password: "viewer-pass-1", role: "viewer" } });
ok(vu.status === 200, "admin: add a viewer login");
ok((await call("GET", `/api/admin/companies/${co2.data.id}/users`, { cookie: sa.cookie })).data.users.length === 2, "admin: list a company's logins");
ok((await call("POST", `/api/admin/companies/${co2.data.id}/users`, { cookie: sa.cookie, body: { username: "acmeviewer", password: "viewer-pass-1", role: "viewer" } })).status === 409, "admin: duplicate username rejected");
const V = (await call("POST", "/api/login", { body: { username: "acmeviewer", password: "viewer-pass-1" } })).cookie;
ok((await call("GET", "/api/cameras", { cookie: V })).data.code === "must_change_password", "new login must change its password first");
await call("POST", "/api/me/password", { cookie: V, body: { current: "viewer-pass-1", next: "viewer-pass-2" } });
ok((await call("GET", "/api/cameras", { cookie: V })).status === 200, "viewer reads cameras");
ok((await call("GET", "/api/manage", { cookie: V })).status === 403, "viewer cannot open camera setup");
await call("PATCH", `/api/admin/users/${vu.data.id}`, { cookie: sa.cookie, body: { disabled: true } });
ok((await call("GET", "/api/me", { cookie: V })).status === 401, "disabled login is signed out at once");
ok((await call("DELETE", `/api/admin/users/${vu.data.id}`, { cookie: sa.cookie })).status === 200, "admin: remove a login");
ok((await call("DELETE", `/api/admin/companies/${co2.data.id}`, { cookie: sa.cookie, body: { confirm: "wrong" } })).status === 400, "admin: delete needs the short name");
ok((await call("DELETE", `/api/admin/companies/${me.data.company.id}`, { cookie: sa.cookie, body: { confirm: "work24" } })).status === 400, "admin: main company cannot be deleted");
const lo = await call("POST", "/api/logout", { cookie: V });
ok(lo.status === 200, "logout");
ok((await call("DELETE", `/api/admin/companies/${co2.data.id}`, { cookie: sa.cookie, body: { confirm: "acme-test" } })).status === 200, "admin: delete a company");

// clean up what this test made in the first company
// the closed video stream was let go: after 15 s nobody counts as watching
await new Promise((r) => setTimeout(r, 16_000));
ok((await call("PUT", `/api/edge/gw/frame/${cam}`, { token: T2, raw: JPG })).data.watch === false, "closed video stream is released (edge stops sending frames)");

await call("DELETE", "/api/edge/files", { token: T2, body: { paths: ["reports/r1.json", "index.json", "alerts/index.json"] } });
await call("DELETE", `/api/manage/hubs/${hub.data.id}`, { cookie: C });
for (const id of [ip.data.id, wc.data.id]) await call("DELETE", `/api/manage/cameras/${id}`, { cookie: C });
await call("DELETE", `/api/manage/edges/${pc}`, { cookie: C });
ok((await call("GET", "/api/edge/config", { token: T2 })).status === 401, "removed edge device's token stops working");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
