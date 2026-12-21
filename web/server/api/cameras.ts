// What the website's pages read: the company's cameras, its edge devices' status, live data and the video relay.
// Routes: app/api/{cameras,site,live-cabin,visits,ai-cameras,gw/...}.
import "server-only";
import { CAM_ID, cameras, companyOfCamera } from "../cameras";
import { exec, many, one } from "../db";
import { bytes, fail, param, route } from "../http";
import { relay } from "../relay";

const ONLINE_MS = 90_000;
const ids = (q: string | null) => (q ?? "").split(",").filter((x) => CAM_ID.test(x));

// GET /api/cameras -> {cameras: [{key, id, name, hint, kind, ai_on, can_ai, edge, lunch}], default} (key = id)
export const list = route({}, async ({ co }) => {
  const rows = await cameras(co, "and enabled");
  const def = await one<{ default_device: string | null }>("select default_device from companies where id = $1", [co]);
  return {
    cameras: rows.map((c) => ({ key: c.id, id: c.id, name: c.name, hint: c.hint ?? "", kind: c.kind, ai_on: c.ai_on,
      can_ai: !!c.pc_id, edge: c.pc_id, area: areaOf(c.settings), lunch: lunchOf(c.settings) })),
    default: def?.default_device ?? rows[0]?.id ?? null,
  };
});

// GET /api/site -> is an edge device of this company online? {online, last_seen, source, edges: [...]}
export const site = route({}, async ({ co }) => {
  const edges = await many<{ id: string; name: string; profile: string; last_seen: string | null }>(
    "select id, name, profile, last_seen from company_pcs where company_id = $1 and revoked_at is null order by created_at", [co]);
  const now = Date.now();
  const last = Math.max(0, ...edges.map((e) => (e.last_seen ? new Date(e.last_seen).getTime() : 0)));
  const live = edges.find((e) => e.last_seen && now - new Date(e.last_seen).getTime() < ONLINE_MS);
  return {
    online: !!live, last_seen: last ? new Date(last).toISOString() : null,
    source: live ? (live.profile === "pi5" ? "nvr-gateway" : "nvr-gateway-pc") : null,
    edges: edges.map((e) => ({ ...e, online: !!e.last_seen && now - new Date(e.last_seen).getTime() < ONLINE_MS })),
  };
});

// GET /api/live-cabin?ids=a,b -> live AI state of these cameras (default: all of the company's)
export const liveCabin = route({}, async ({ co, query }) => {
  const want = ids(query.get("ids"));
  return many(
    `select l.device_id, l.in_cabin, l.visitors_today, l.peak_today, l.objects_now, l.objects_unique, l.people, l.system, l.updated_at
     from live_cabin l join devices d on d.id = l.device_id
     where d.company_id = $1 and ($2::text[] is null or l.device_id = any($2))`, [co, want.length ? want : null]);
});

// GET /api/visits?ids=a,b&start=<iso>&end=<iso>&limit=500&status=inside|completed -> visits, newest first
export const visits = route({}, async ({ co, query }) => {
  const want = ids(query.get("ids"));
  const t = (s: string | null) => (s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : null);
  const limit = Math.min(1000, Math.max(1, Number(query.get("limit")) || 500));
  const status = query.get("status");
  return many(
    `select v.* from visits v join devices d on d.id = v.device_id
     where d.company_id = $1 and ($2::text[] is null or v.device_id = any($2))
       and ($3::timestamptz is null or v.in_time >= $3) and ($4::timestamptz is null or v.in_time < $4)
       and ($5::text is null or v.status = $5)
     order by v.in_time desc limit $6`,
    [co, want.length ? want : null, t(query.get("start")), t(query.get("end")),
      status === "inside" || status === "completed" ? status : null, limit]);
});

// POST /api/ai-cameras {"cams": [id, ...]} -> AI runs on exactly these cameras (each edge device: at most its max_ai)
export const aiCameras = route({}, async ({ co, body }) => {
  const all = await cameras(co, "and enabled");
  const byId = new Map(all.map((c) => [c.id, c]));
  const cams: string[] = Array.isArray(body.cams) ? [...new Set<string>(body.cams.map(String))].filter((k) => byId.get(k)?.pc_id) : [];
  const limits = new Map((await many<{ id: string; max_ai: number }>(
    "select id, max_ai from company_pcs where company_id = $1", [co])).map((p) => [p.id, p.max_ai]));
  const per = new Map<string, number>();
  for (const k of cams) {
    const pc = byId.get(k)!.pc_id!;
    per.set(pc, (per.get(pc) ?? 0) + 1);
    if (per.get(pc)! > (limits.get(pc) ?? 0)) fail(`at most ${limits.get(pc) ?? 0} cameras can be processed at once on that edge device`, 400);
  }
  await exec("update devices set ai_on = (id = any($2)) where company_id = $1 and kind is not null", [co, cams]);
  return { ok: true, cams };
});

// ------------------------------------------------------------------ video relay
async function mine(co: string, cam: string) {
  if (!CAM_ID.test(cam) || (await companyOfCamera(cam)) !== co) fail("not found", 404);
}

// GET /api/gw/api/cams -> {cams: [...], max_ai, mem_free_mb}
export const gwCams = route({}, async ({ co }) => relay.cams(new Set((await cameras(co)).map((c) => c.id))));

// GET /api/gw/snap/<camera>.jpg -> latest still
export const gwSnap = route({}, async (c) => {
  const cam = param(c, "file").replace(/\.jpg$/, "");
  await mine(c.co, cam);
  const jpg = relay.snap(cam);
  if (!jpg) return new Response("no picture yet", { status: 404, headers: { "Cache-Control": "no-store" } });
  return bytes(jpg, "image/jpeg");
});

// GET /api/gw/ai/<camera>/video -> the AI view as MJPEG, until the browser closes it
export const gwVideo = route({}, async (c) => {
  const cam = param(c, "cam");
  await mine(c.co, cam);
  return relay.stream(cam, c.req.signal);
});

// GET /api/gw/live/<camera> -> the camera's own live video as MJPEG (no AI), until the browser closes it
export const gwLive = route({}, async (c) => {
  const cam = param(c, "cam");
  await mine(c.co, cam);
  return relay.stream(cam, c.req.signal, true);
});

// GET /api/gw/ai/<camera>/person/<id>.jpg -> live crop of one person
export const gwPerson = route({}, async (c) => {
  const cam = param(c, "cam"), file = param(c, "file");
  await mine(c.co, cam);
  const jpg = /^\d+\.jpg$/.test(file) ? relay.person(cam, file.slice(0, -4)) : null;
  if (!jpg) return new Response(null, { status: 404 });
  return bytes(jpg, "image/jpeg");
});

/** A camera's area type (settings.area; older cameras: settings.lunch = a lunch area). */
function areaOf(s: Record<string, unknown> | null | undefined): string {
  const a = s?.area;
  return typeof a === "string" && ["work", "meeting", "lunch", "general"].includes(a) ? a : s?.lunch ? "lunch" : "work";
}
/** Lunch page settings: a lunch-area camera's {room, from, to}; a desk (or other) camera whose camera plan has a lunch
 *  window gets {from, to, days, desk: true} - the Lunch page shows it for that window only; else null. */
function lunchOf(s: Record<string, unknown> | null | undefined) {
  if (areaOf(s) === "lunch") return (s?.lunch as Record<string, string> | undefined) ?? {};
  const plan = s?.plan as { windows?: { name: string; from: string; to: string; days: string[] }[] } | undefined;
  const w = plan?.windows?.find((x) => x.name === "lunch");
  return w ? { from: w.from, to: w.to, days: w.days, desk: true } : null;
}
