// Everything an edge device (office PC or Raspberry Pi) does with the server. Every call carries
// "Authorization: Bearer nqe_..." (no login cookie). Routes: app/api/edge/...
import "server-only";
import { CAM_ID, cameraSource, cameras, companyOfCamera, hubs } from "../cameras";
import { exec, one, tx } from "../db";
import { getFile, listFiles, putFile, removeFiles, validPath } from "../files";
import { type Edge, forgetEdge } from "../guard";
import { type EdgeCtx, bytes, fail, param, readBytes, route } from "../http";
import { newToken, setupCodeHash, tokenHash } from "../secrets";
import { type AiProfile, PROMPT_KINDS, maxTokensOf, systemPrompts } from "../prompts";
import { companyModel, translateModel } from "../aiModels";
import { aiCall, aiKeySet } from "../aiProxy";
import { singleton } from "../config";
import { type GwCam, relay } from "../relay";
import { pushAlert } from "../push";

const edge = (fn: (c: EdgeCtx) => unknown, raw = false) => route({ edge: true, raw }, fn);

// GET /api/edge/config -> this edge device's settings and cameras (with their connection details)
export const config = edge(async ({ edge: e }) => {
  const [cams, hubList, co] = await Promise.all([
    cameras(e.company_id, "and pc_id = $2", [e.id]),
    hubs(e.company_id),
    one<{ slug: string; name: string; ai_profile: AiProfile; ai_model: string | null; gujarati: string }>("select slug, name, ai_profile, ai_model, gujarati from companies where id = $1", [e.company_id]),
  ]);
  const ai = co?.ai_profile ?? {};
  const [model, translateModelId] = await Promise.all([companyModel(co?.ai_model), translateModel()]);
  const hubById = new Map(hubList.map((h) => [h.id, h]));
  return {
    edge: { id: e.id, name: e.name, profile: e.profile, max_ai: e.max_ai },
    company: { id: e.company_id, slug: co?.slug, name: co?.name,
      // the organisation's context and its finished report prompts (web/server/prompts.ts); camera notes are in settings
      ai: { description: ai.description ?? "", goals: ai.goals ?? "", look_out_for: ai.look_out_for ?? "",
        system: systemPrompts(ai, co?.name ?? "the organisation"),
        max_tokens: Object.fromEntries(PROMPT_KINDS.map((k) => [k, maxTokensOf(ai, k)])),
        model,                                        // the AI model to use (super-admin panel); null = the device's own
        translate_model: translateModelId,            // the model for Gujarati versions; null = the report model
        gujarati: co?.gujarati ?? "auto",
        via_server: aiKeySet() } },                   // AI calls go through POST /api/edge/ai (the key stays on the server)         // when reports get their Gujarati version: auto | on_request | off
    cameras: cams.map((c) => ({
      id: c.id, name: c.name, kind: c.kind, enabled: c.enabled, ai_on: c.ai_on && c.enabled, settings: c.settings,
      hub: c.hub_id ? hubById.get(c.hub_id)?.name ?? null : null, channel: c.channel,
      source: cameraSource(c, c.hub_id ? hubById.get(c.hub_id) : undefined),
    })),
  };
});

// POST /api/edge/heartbeat {info: {...}} -> marks the edge device online
export const heartbeat = edge(async ({ edge: e, body: b }) => {
  const info = b.info && typeof b.info === "object" && JSON.stringify(b.info).length < 8000 ? b.info : {};
  await exec("update company_pcs set last_seen = now(), info = $2 where id = $1", [e.id, info]);
  await exec("select refresh_online()").catch(() => undefined);
  return { ok: true, time: new Date().toISOString() };
});

// POST /api/edge/ingest {device_id, p} | {items: [{device_id, p}, ...]} -> camera data (heartbeat, cabin, person_in...)
export const ingest = edge(async ({ edge: e, body: b }) => {
  const items = (Array.isArray(b.items) ? b.items : [b]).slice(0, 200) as { device_id?: unknown; p?: unknown }[];
  const out: unknown[] = [];
  for (const it of items) {
    const dev = String(it?.device_id ?? "");
    if (!it?.p || typeof it.p !== "object") fail("p is required", 400);
    // the camera must be one of this edge device's; ingest() then checks its device key as before
    const r = await one<{ r: unknown }>(
      "select ingest(d.id, d.device_key, $3::jsonb) as r from devices d where d.id = $1 and d.pc_id = $2",
      [dev, e.id, JSON.stringify(it.p)]).catch((err: Error) => fail(`ingest: ${err.message}`, 400));
    if (!r) fail(`camera ${dev} is not assigned to this edge device`, 403);
    out.push(r.r);
  }
  return Array.isArray(b.items) ? { ok: true, results: out } : out[0];
});

// POST /api/edge/ai-select {cams: [id, ...]} -> AI on exactly these of this edge device's cameras (timed sessions,
// e.g. lunch); its other cameras are switched off. At most its max_ai. The website's switches show the change.
export const aiSelect = edge(async ({ edge: e, body: b }) => {
  const mine = new Set((await cameras(e.company_id, "and pc_id = $2 and enabled", [e.id])).map((c) => c.id));
  const cams = (Array.isArray(b.cams) ? [...new Set<string>(b.cams.map(String))] : []).filter((k) => mine.has(k)).slice(0, e.max_ai);
  await exec("update devices set ai_on = (id = any($2)) where pc_id = $1 and kind is not null", [e.id, cams]);
  return { ok: true, cams };
});

// POST /api/edge/commands/claim -> the oldest waiting command for this edge device or its cameras, or null
export const claim = edge(async ({ edge: e }) => tx(async (c) => {
  await exec(
    `update commands set status = 'failed', result = '{"error":"not picked up in time"}', finished_at = now()
     where status = 'pending' and created_at < now() - interval '10 minutes'
       and (pc_id = $1 or device_id in (select id from devices where pc_id = $1))`, [e.id], c);
  const cmd = await one<{ id: number; kind: string; params: unknown; device_id: string | null }>(
    `select id, kind, params, device_id from commands
     where status = 'pending' and (pc_id = $1 or device_id in (select id from devices where pc_id = $1))
     order by created_at limit 1 for update skip locked`, [e.id], c);
  if (!cmd) return null;
  await exec("update commands set status = 'running', started_at = now() where id = $1", [cmd.id], c);
  return cmd;
}));

// POST /api/edge/commands/<id>/finish {status: running|done|failed, result}
export const finish = edge(async (c) => {
  const st = String(c.body.status);
  if (!["running", "done", "failed"].includes(st)) fail("bad status", 400);
  const id = Number(param(c, "id"));
  if (!Number.isInteger(id)) fail("bad id", 400);
  await exec(
    `update commands set status = $3, result = $4, finished_at = case when $3 in ('done','failed') then now() else finished_at end
     where id = $1 and (pc_id = $2 or device_id in (select id from devices where pc_id = $2))`,
    [id, c.edge.id, st, c.body.result === undefined ? null : JSON.stringify(c.body.result)]);
  return { ok: true };
});

// ------------------------------------------------------------------ the company's files (AI reports, notifications)
const filePath = (c: EdgeCtx) => {
  const v = c.params.path;
  const p = (Array.isArray(v) ? v : [v ?? ""]).join("/");
  if (!validPath(p)) fail("bad path", 400);
  return p;
};

// GET /api/edge/files?prefix=requests/ -> [{name, size, updated_at}]
export const listFilesRoute = edge(async ({ edge: e, query }) => {
  const prefix = query.get("prefix") ?? "";
  if (prefix && !validPath(prefix)) fail("bad prefix", 400);
  return listFiles(e.company_id, prefix, 1000);
});

// GET /api/edge/files/<path>
export const getFileRoute = edge(async (c) => {
  const f = await getFile(c.edge.company_id, filePath(c));
  if (!f) fail("not found", 404);
  return bytes(f.content, f.content_type);
}, true);

// PUT /api/edge/files/<path>  (body: the file; Content-Type kept)
export const putFileRoute = edge(async (c) => {
  const p = filePath(c);
  const body = await readBytes(c.req);
  await putFile(c.edge.company_id, p, body, String(c.req.headers.get("content-type") || "application/octet-stream").split(";")[0]);
  void pushAlert(c.edge.company_id, p, body);            // mobile app: new alert -> push notification (server/push.ts)
  return { ok: true };
}, true);

// DELETE /api/edge/files {paths: [...]}
export const removeFilesRoute = edge(async ({ edge: e, body: b }) => {
  const paths = (Array.isArray(b.paths) ? b.paths : []).map(String).filter(validPath).slice(0, 1000);
  await removeFiles(e.company_id, paths);
  return { ok: true, removed: paths.length };
});

// ------------------------------------------------------------------ live pictures for the website
async function own(e: Edge, cam: string) {
  if (!CAM_ID.test(cam) || (await companyOfCamera(cam)) !== e.company_id) fail("not your camera", 403);
}
async function jpeg(c: EdgeCtx): Promise<Buffer> {
  const b = await readBytes(c.req, 8 * 1024 * 1024);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) fail("send a JPEG (Content-Type: image/jpeg)", 400);
  return b;
}

// PUT /api/edge/gw/state {cams: [{key, ai, can_ai, snap_age, snap_err, has_snap}], mem_free_mb} -> {watch: [camera ids]}
export const state = edge(async ({ edge: e, body: b }) => {
  const mine = new Set((await cameras(e.company_id, "and pc_id = $2", [e.id])).map((c) => c.id));
  const cams = (Array.isArray(b.cams) ? b.cams as GwCam[] : []).filter((c) => mine.has(String(c?.key))).map((c) => ({
    key: String(c.key), ai: !!c.ai, can_ai: !!c.can_ai, can_live: !!c.can_live, has_snap: !!c.has_snap,
    snap_age: typeof c.snap_age === "number" ? c.snap_age : null, snap_err: c.snap_err ? String(c.snap_err).slice(0, 200) : null,
  }));
  const mem = typeof b.mem_free_mb === "number" ? b.mem_free_mb : null;
  return relay.putState(e.id, cams, mem, e.max_ai);
});

// PUT /api/edge/gw/snap/<camera>   (image/jpeg)
export const snap = edge(async (c) => {
  const cam = param(c, "cam");
  await own(c.edge, cam);
  relay.putSnap(cam, await jpeg(c));
  return { ok: true };
}, true);

// PUT /api/edge/gw/frame/<camera>  (image/jpeg) -> one frame of the AI view; {watch: bool} says if anyone still looks
export const frame = edge(async (c) => {
  const cam = param(c, "cam");
  await own(c.edge, cam);
  relay.putFrame(cam, await jpeg(c));
  return { watch: relay.watched([cam]).length > 0 };
}, true);

// PUT /api/edge/gw/live/<camera>  (image/jpeg) -> one frame of the camera's own video; {watch: bool} says if the
// live viewer is still open
export const live = edge(async (c) => {
  const cam = param(c, "cam");
  await own(c.edge, cam);
  relay.putLive(cam, await jpeg(c));
  return { watch: relay.liveWatched([cam]).length > 0 };
}, true);

// PUT /api/edge/gw/person/<camera>/<person id>  (image/jpeg)
export const person = edge(async (c) => {
  const cam = param(c, "cam"), pid = param(c, "pid");
  await own(c.edge, cam);
  if (!/^\d{1,9}$/.test(pid)) fail("bad person id", 400);
  relay.putPerson(cam, pid, await jpeg(c));
  return { ok: true };
}, true);

// ------------------------------------------------------------------ installer pairing
// POST /api/edge/pair {code} -> {token, name, profile}: the Windows installer exchanges the one-time setup code shown on
// the website for the device's token. The code works once and expires; a new token is made, so a code seen by
// someone else is useless after the installer used it. At most 10 wrong codes per address in 10 minutes.
const pairFails = singleton("pairFails", () => new Map<string, { n: number; t: number }>());
export const pair = route({ public: true }, async ({ req, body: b }) => {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
  const now = Date.now(), f = pairFails.get(ip);
  if (f && now - f.t < 600_000 && f.n >= 10) fail("Too many wrong codes. Wait 10 minutes and try again.", 429);
  const code = String(b.code ?? "");
  if (!/^[A-Za-z0-9 -]{8,12}$/.test(code)) fail("Enter the setup code shown on the website (e.g. K7Q2-M9XF).", 400);
  const token = newToken();
  const pc = await one<{ id: string; name: string; profile: string }>(
    `update company_pcs set token_hash = $2, setup_code_hash = null, setup_code_expires = null
     where setup_code_hash = $1 and setup_code_expires > now() returning id, name, profile`,
    [setupCodeHash(code), tokenHash(token)]);
  if (!pc) {
    pairFails.set(ip, f && now - f.t < 600_000 ? { n: f.n + 1, t: f.t } : { n: 1, t: now });
    fail("This setup code is wrong, used already or expired. Make a new one on the website: Setup > Edge devices > New token.", 404);
  }
  forgetEdge(pc.id);
  return { ok: true, token, name: pc.name, profile: pc.profile };
});

// POST /api/edge/ai {kind, body: {model, messages, temperature, max_tokens}} -> OpenRouter's answer. The website adds
// the key and logs the cost (server/aiProxy.ts).
export const ai = edge(async ({ edge: e, body: b }) => aiCall(e.company_id, e.id, b.kind, b.body));

// POST /api/edge/usage {kind, model, tokens_in, tokens_out, cost_usd} -> one AI call's usage for the company's cost log
// (edge devices that call OpenRouter themselves, with their own key)
const USAGE_KINDS = ["report", "lunch", "conference", "ask", "translate", "other"];
export const usage = edge(async ({ edge: e, body: b }) => {
  const kind = USAGE_KINDS.includes(String(b.kind)) ? String(b.kind) : "other";
  const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
  await exec(
    `insert into ai_usage (company_id, pc_id, kind, model, tokens_in, tokens_out, cost_usd)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [e.company_id, e.id, kind, String(b.model ?? "").slice(0, 120) || null, num(b.tokens_in, 5e6), num(b.tokens_out, 5e6), num(b.cost_usd, 1000)]);
  return { ok: true };
});
