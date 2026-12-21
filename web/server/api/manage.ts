// Camera setup from the web panel (owners and admins): edge devices, NVR / DVR hubs, and cameras. Camera passwords
// are write-only here: the panel can set or clear them but never reads them back. Routes: app/api/manage/...
import "server-only";
import { randomBytes } from "node:crypto";
import { CAM_ID, type Hub, cameras, forgetCamera, hubs } from "../cameras";
import { exec, many, one } from "../db";
import { forgetEdge } from "../guard";
import { type Body, type UserCtx, fail, param, route } from "../http";
import { PROFILES, createEdge, setupCode } from "../edges";
import { type AiProfile, DEFAULT_MAX_TOKENS, DEFAULT_PROMPTS, MAX_PROMPT, MAX_TEXT, MAX_TOKENS_RANGE, PROMPT_KINDS, fixedPart, maxTokensOf } from "../prompts";
import { encryptSecret, newToken, tokenHash } from "../secrets";
import { getJson, putJson } from "../files";
import { listSensors } from "./sensors";
import { aiCall } from "../aiProxy";
import { BUILTIN_MODEL, companyModel } from "../aiModels";
import { type CameraPlan, PLAN_SYSTEM, cleanPlan, notesHash, parsePlanJson } from "../cameraPlan";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOST = /^[A-Za-z0-9.-]{1,253}$|^\[[0-9a-fA-F:]+\]$/;
const BRANDS = ["dahua", "hikvision", "generic"];

const str = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const int = (v: unknown, lo: number, hi: number, what: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) fail(`${what} must be a whole number from ${lo} to ${hi}.`, 400);
  return n;
};
const bool = (v: unknown) => v === true || v === "true";
function url(v: unknown, schemes: string[], what: string): string | null {
  const s = str(v, 500);
  if (!s) return null;
  try {
    const u = new URL(s.replace("{password}", "x"));
    if (!schemes.includes(u.protocol.replace(":", ""))) throw new Error();
  } catch { fail(`${what}: enter a full address starting with ${schemes.map((x) => `${x}://`).join(" or ")}`, 400); }
  return s;
}

/** Owners and admins of the company only. */
const manage = (fn: (c: UserCtx) => unknown) => route({ roles: ["owner", "admin"] }, fn);

async function ownPc(co: string, id: unknown): Promise<string | null> {
  if (id === null || id === undefined || id === "") return null;
  if (!UUID.test(String(id))) fail("bad edge device", 400);
  const r = await one("select id from company_pcs where id = $1 and company_id = $2 and revoked_at is null", [id, co]);
  if (!r) fail("That edge device does not exist.", 404);
  return String(id);
}

/** update <table> set ... where id and company match (column names come from this file only, never from input). */
async function update(table: "company_pcs" | "camera_hubs" | "devices", id: string, co: string, set: Record<string, unknown>) {
  const cols = Object.keys(set);
  if (!cols.length) return;
  const n = await exec(
    `update ${table} set ${cols.map((c, i) => `${c} = $${i + 3}`).join(", ")} where id = $1 and company_id = $2`,
    [id, co, ...cols.map((c) => set[c])]);
  if (!n) fail("not found", 404);
}

// GET /api/manage -> everything on the setup page
export const all = manage(async ({ co }) => {
  const [edges, hubList, cams, def, sensors] = await Promise.all([
    many(`select id, name, profile, max_ai, info, last_seen, created_at,
             (select count(*)::int from devices d where d.pc_id = p.id) as cameras
          from company_pcs p where company_id = $1 and revoked_at is null order by created_at`, [co]),
    hubs(co),
    cameras(co),
    one<{ default_device: string | null }>("select default_device from companies where id = $1", [co]),
    listSensors(co),
  ]);
  return {
    edges,
    hubs: hubList.map(({ password_enc, ...h }) => ({ ...h, has_password: !!password_enc })),
    // never to the browser: the encrypted password and the device key
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    cameras: cams.map(({ secret_enc, device_key, ...c }) => ({ ...c, has_password: !!secret_enc })),
    default_camera: def?.default_device ?? null,
    sensors,
  };
});

// ------------------------------------------------------------------ edge devices
// POST /api/manage/edges {name, profile: pc|pi5|other, max_ai} -> {edge, token, setup_code, setup_code_expires}.
// Token and code are shown once: the code for the Windows installer, the token for installing by hand.
export const addEdge = manage(async ({ co, body: b }) => {
  const name = str(b.name, 80) || "Edge device";
  const profile = PROFILES.includes(String(b.profile)) ? String(b.profile) : "pc";
  const maxAi = b.max_ai === undefined ? (profile === "pi5" ? 1 : 2) : int(b.max_ai, 0, 16, "AI cameras at once");
  return { ok: true, ...(await createEdge(co, name, profile, maxAi)) };
});

// PATCH /api/manage/edges/<id> {name?, profile?, max_ai?}
export const editEdge = manage(async (c) => {
  const id = param(c, "id"), b = c.body;
  await ownPc(c.co, id);
  const set: Record<string, unknown> = {};
  if (b.name !== undefined) { set.name = str(b.name, 80); if (!set.name) fail("Name is required.", 400); }
  if (b.profile !== undefined) { if (!PROFILES.includes(String(b.profile))) fail("bad profile", 400); set.profile = b.profile; }
  if (b.max_ai !== undefined) set.max_ai = int(b.max_ai, 0, 16, "AI cameras at once");
  await update("company_pcs", id, c.co, set);
  return { ok: true };
});

// POST /api/manage/edges/<id>/token -> a new token and setup code; the old token stops working at once
export const newEdgeToken = manage(async (c) => {
  const id = param(c, "id");
  await ownPc(c.co, id);
  const token = newToken(), sc = setupCode();
  await exec("update company_pcs set token_hash = $3, setup_code_hash = $4, setup_code_expires = $5 where id = $1 and company_id = $2",
    [id, c.co, tokenHash(token), sc.hash, sc.expires]);
  forgetEdge(id);
  return { ok: true, token, setup_code: sc.code, setup_code_expires: sc.expires };
});

// DELETE /api/manage/edges/<id> -> removes the edge device (its cameras stay, without an edge device)
export const removeEdge = manage(async (c) => {
  const id = param(c, "id");
  await ownPc(c.co, id);
  await exec("delete from company_pcs where id = $1 and company_id = $2", [id, c.co]);
  forgetEdge(id);
  return { ok: true };
});

// ------------------------------------------------------------------ NVR / DVR hubs
function hubFields(b: Body, creating: boolean) {
  const f: Record<string, unknown> = {};
  const has = (k: string) => creating || b[k] !== undefined;
  if (has("name")) { f.name = str(b.name, 80); if (!f.name) fail("Name is required.", 400); }
  if (has("brand")) { f.brand = BRANDS.includes(String(b.brand)) ? b.brand : creating ? "dahua" : fail("bad brand", 400); }
  if (has("host")) { f.host = str(b.host, 253); if (!HOST.test(f.host as string)) fail("Address: an IP address or host name, e.g. 192.168.0.200", 400); }
  if (has("https")) f.https = b.https === undefined ? true : bool(b.https);
  if (has("http_port")) f.http_port = b.http_port === undefined || b.http_port === "" ? (f.https === false ? 80 : 443) : int(b.http_port, 1, 65535, "Web port");
  if (has("rtsp_port")) f.rtsp_port = b.rtsp_port === undefined || b.rtsp_port === "" ? 554 : int(b.rtsp_port, 1, 65535, "RTSP port");
  if (has("username")) f.username = str(b.username, 60) || "admin";
  if (has("channels")) f.channels = int(b.channels ?? 8, 1, 128, "Channels");
  if (b.rtsp_template !== undefined) f.rtsp_template = str(b.rtsp_template, 500) || null;
  if (b.snapshot_template !== undefined) f.snapshot_template = str(b.snapshot_template, 500) || null;
  if (b.password !== undefined) f.password_enc = encryptSecret(String(b.password ?? "").slice(0, 200));
  return f;
}

/** Makes sure the hub has exactly one camera per channel (new ones: "<hub> ch N"; extra ones removed). */
async function syncChannels(co: string, hub: Hub) {
  const have = new Set((await many<{ channel: number }>("select channel from devices where hub_id = $1", [hub.id])).map((r) => r.channel));
  for (let ch = 1; ch <= hub.channels; ch++) {
    if (have.has(ch)) continue;
    await exec(
      `insert into devices (id, name, company_id, pc_id, kind, hub_id, channel, sort, enabled)
       values ($1, $2, $3, $4, 'nvr', $5, $6, $7, true)`,
      [`cam-${randomBytes(5).toString("hex")}`, `${hub.name} ch ${ch}`, co, hub.pc_id, hub.id, ch, ch]);
  }
  await exec("delete from devices where hub_id = $1 and channel > $2", [hub.id, hub.channels]);
}

// POST /api/manage/hubs {name, brand, host, https, http_port, rtsp_port, username, password, channels, pc_id}
//   -> the hub and one camera per channel
export const addHub = manage(async ({ co, body: b }) => {
  const f = hubFields(b, true);
  if (f.brand === "generic" && !f.rtsp_template && !f.snapshot_template)
    fail("Generic hubs need an RTSP or snapshot address pattern with {channel} in it.", 400);
  f.pc_id = await ownPc(co, b.pc_id);
  const cols = Object.keys(f);
  const hub = await one<Hub>(
    `insert into camera_hubs (company_id, ${cols.join(", ")}) values ($1, ${cols.map((_, i) => `$${i + 2}`).join(", ")}) returning *`,
    [co, ...cols.map((k) => f[k])]);
  await syncChannels(co, hub!);
  return { ok: true, id: hub!.id };
});

// PATCH /api/manage/hubs/<id> {...same fields} (password: "" clears it; leave it out to keep it)
export const editHub = manage(async (c) => {
  const id = param(c, "id"), b = c.body;
  if (!UUID.test(id)) fail("bad id", 400);
  const f = hubFields(b, false);
  if (b.pc_id !== undefined) f.pc_id = await ownPc(c.co, b.pc_id);
  await update("camera_hubs", id, c.co, f);
  const hub = await one<Hub>("select * from camera_hubs where id = $1 and company_id = $2", [id, c.co]);
  if (!hub) fail("not found", 404);
  if (b.pc_id !== undefined) await exec("update devices set pc_id = $2 where hub_id = $1", [id, hub.pc_id]);
  await syncChannels(c.co, hub);
  return { ok: true };
});

// DELETE /api/manage/hubs/<id> -> removes the hub with its cameras and their data
export const removeHub = manage(async (c) => {
  const id = param(c, "id");
  if (!UUID.test(id)) fail("bad id", 400);
  if (!(await exec("delete from camera_hubs where id = $1 and company_id = $2", [id, c.co]))) fail("not found", 404);
  return { ok: true };
});

// ------------------------------------------------------------------ cameras
function connection(kind: string, b: Body, creating: boolean, cur: Record<string, unknown> = {}) {
  if (kind === "webcam") {
    const raw = b.index ?? cur.index ?? 0;
    const index = /^\d+$/.test(String(raw)) ? Number(raw) : str(raw, 120);       // number, or a device name / path
    if (index === "") fail("Webcam: enter its number (0 = first camera) or device name.", 400);
    return { source: { index }, secret: undefined };
  }
  const source = { ...cur };
  if (creating || b.rtsp_url !== undefined) source.rtsp_url = url(b.rtsp_url, ["rtsp", "rtsps", "http", "https"], "Video stream (RTSP)");
  if (creating || b.snapshot_url !== undefined) source.snapshot_url = url(b.snapshot_url, ["http", "https"], "Snapshot address");
  if (creating || b.username !== undefined) source.username = str(b.username, 60) || null;
  if (!source.rtsp_url && !source.snapshot_url) fail("Enter the camera's video stream (RTSP) or snapshot address.", 400);
  const secret = b.password !== undefined ? encryptSecret(String(b.password ?? "").slice(0, 200)) : undefined;
  return { source, secret };
}

// POST /api/manage/cameras {kind: "ip", name, pc_id, rtsp_url?, snapshot_url?, username?, password?}
//                          {kind: "webcam", name, pc_id, index}
export const addCamera = manage(async ({ co, body: b }) => {
  const kind = String(b.kind);
  if (kind !== "ip" && kind !== "webcam") fail("Choose the camera type: Wi-Fi / IP camera or webcam. NVR cameras come from their hub.", 400);
  const name = str(b.name, 80);
  if (!name) fail("Name is required.", 400);
  const pc = await ownPc(co, b.pc_id);
  const { source, secret } = connection(kind, b, true);
  const id = `cam-${randomBytes(5).toString("hex")}`;
  const n = await one<{ n: number }>("select coalesce(max(sort), 0) + 1 as n from devices where company_id = $1", [co]);
  await exec(
    `insert into devices (id, name, company_id, pc_id, kind, connection, secret_enc, sort, hint, enabled)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, true)`,
    [id, name, co, pc, kind, source, secret ?? null, n!.n, str(b.hint, 120) || null]);
  return { ok: true, id };
});

// PATCH /api/manage/cameras/<id> {name?, enabled?, pc_id?, sort?, hint?, settings?, default?, rtsp_url?, snapshot_url?,
//                                 username?, password?, index?}
export const editCamera = manage(async (c) => {
  const id = param(c, "id"), b = c.body;
  if (!CAM_ID.test(id)) fail("bad id", 400);
  const cur = await one<{ kind: string; source: Record<string, unknown>; hub_id: string | null }>(
    "select kind, connection as source, hub_id from devices where id = $1 and company_id = $2 and kind is not null", [id, c.co]);
  if (!cur) fail("not found", 404);
  const set: Record<string, unknown> = {};
  if (b.name !== undefined) { set.name = str(b.name, 80); if (!set.name) fail("Name is required.", 400); }
  if (b.enabled !== undefined) { set.enabled = bool(b.enabled); if (!set.enabled) set.ai_on = false; }
  if (b.sort !== undefined) set.sort = int(b.sort, 0, 100000, "Order");
  if (b.hint !== undefined) set.hint = str(b.hint, 120) || null;
  if (b.settings !== undefined) {
    if (typeof b.settings !== "object" || b.settings === null || Array.isArray(b.settings) || JSON.stringify(b.settings).length > 20000)
      fail("bad settings", 400);
    const area = (b.settings as Record<string, unknown>).area;
    if (area !== undefined && !["work", "meeting", "lunch", "general"].includes(String(area))) fail("Area type: work, meeting, lunch or general.", 400);
    set.settings = b.settings;
  }
  if (b.pc_id !== undefined) {
    if (cur.hub_id) fail("NVR cameras use their hub's edge device: change it on the hub.", 400);
    set.pc_id = await ownPc(c.co, b.pc_id);
    if (!set.pc_id) set.ai_on = false;
  }
  if (cur.kind !== "nvr" && ["rtsp_url", "snapshot_url", "username", "password", "index"].some((k) => b[k] !== undefined)) {
    const { source, secret } = connection(cur.kind, b, false, cur.source);
    set.connection = source;
    if (secret !== undefined) set.secret_enc = secret;
  }
  await update("devices", id, c.co, set);
  if (b.default === true) await exec("update companies set default_device = $2 where id = $1", [c.co, id]);
  return { ok: true };
});

// DELETE /api/manage/cameras/<id> -> removes an IP camera or webcam with its data (NVR channels: lower the hub's
// channel count, or switch the camera off)
export const removeCamera = manage(async (c) => {
  const id = param(c, "id");
  if (!CAM_ID.test(id)) fail("bad id", 400);
  const cur = await one<{ hub_id: string | null }>("select hub_id from devices where id = $1 and company_id = $2 and kind is not null", [id, c.co]);
  if (!cur) fail("not found", 404);
  if (cur.hub_id) fail("This camera belongs to an NVR. Switch it off instead, or lower the hub's channel count.", 400);
  await exec("delete from devices where id = $1 and company_id = $2", [id, c.co]);
  forgetCamera(id);
  return { ok: true };
});

// ------------------------------------------------------------------ AI & reports (per company)
// GET /api/manage/ai -> the organisation's description, behaviour goals and look-out notes, its own report prompts
// (null = the default is used), the defaults, the platform rules that are always added, and each camera's notes.
export const aiSettings = manage(async ({ co }) => {
  const [c, cams] = await Promise.all([
    one<{ name: string; ai_profile: AiProfile }>("select name, ai_profile from companies where id = $1", [co]),
    cameras(co),
  ]);
  const p = c?.ai_profile ?? {};
  return {
    organisation: c?.name ?? "",
    profile: { description: p.description ?? "", goals: p.goals ?? "", look_out_for: p.look_out_for ?? "" },
    prompts: Object.fromEntries(PROMPT_KINDS.map((k) => [k, p.prompts?.[k] ?? null])),
    defaults: DEFAULT_PROMPTS, fixed: Object.fromEntries(PROMPT_KINDS.map((k) => [k, fixedPart(k)])),
    max_tokens: Object.fromEntries(PROMPT_KINDS.map((k) => [k, maxTokensOf(p, k)])), default_max_tokens: DEFAULT_MAX_TOKENS,
    cameras: cams.map((x) => {
      const s = (x.settings ?? {}) as Record<string, unknown>;
      const description = String(s.description ?? ""), look_out_for = String(s.look_out_for ?? "");
      const plan = (s.plan ?? null) as CameraPlan | null;
      return { id: x.id, name: x.name, enabled: x.enabled, area: s.area ?? (s.lunch ? "lunch" : "work"), description, look_out_for,
        // the camera plan in use, and whether it was made from the description as it is now (else: out of date)
        plan, plan_state: !plan ? "none" : plan.source === notesHash(description, look_out_for) ? "current" : "stale" };
    }),
  };
});

const text = (v: unknown, max: number, what: string) => {
  const t = String(v ?? "").replace(/\r\n/g, "\n").trim();
  if (t.length > max) fail(`${what}: at most ${max} characters.`, 400);
  return t;
};

// PUT /api/manage/ai {description?, goals?, look_out_for?, prompts?: {report?|lunch?|conference?|ask?: text | null},
//                     cameras?: [{id, description?, look_out_for?}]} -> saves what was sent; a prompt of null or ""
// goes back to the default. Changes reach the edge device within 15 seconds.
export const saveAiSettings = manage(async ({ co, body: b }) => {
  const c = await one<{ ai_profile: AiProfile }>("select ai_profile from companies where id = $1", [co]);
  const p: AiProfile = { ...(c?.ai_profile ?? {}) };
  if (b.description !== undefined) p.description = text(b.description, MAX_TEXT, "Description");
  if (b.goals !== undefined) p.goals = text(b.goals, MAX_TEXT, "Behaviour goals");
  if (b.look_out_for !== undefined) p.look_out_for = text(b.look_out_for, MAX_TEXT, "What to look out for");
  if (b.prompts !== undefined) {
    if (typeof b.prompts !== "object" || b.prompts === null || Array.isArray(b.prompts)) fail("bad prompts", 400);
    const prompts = { ...(p.prompts ?? {}) };
    for (const [k, v] of Object.entries(b.prompts as Record<string, unknown>)) {
      if (!(PROMPT_KINDS as readonly string[]).includes(k)) fail(`unknown prompt: ${k}`, 400);
      const t = v === null ? "" : text(v, MAX_PROMPT, "Prompt");
      if (t && t !== DEFAULT_PROMPTS[k as keyof typeof DEFAULT_PROMPTS]) prompts[k as keyof typeof prompts] = t;
      else delete prompts[k as keyof typeof prompts];
    }
    p.prompts = prompts;
  }
  if (b.max_tokens !== undefined) {
    if (typeof b.max_tokens !== "object" || b.max_tokens === null || Array.isArray(b.max_tokens)) fail("bad max_tokens", 400);
    const mt = { ...(p.max_tokens ?? {}) };
    for (const [k, v] of Object.entries(b.max_tokens as Record<string, unknown>)) {
      if (!(PROMPT_KINDS as readonly string[]).includes(k)) fail(`unknown report kind: ${k}`, 400);
      const key = k as keyof typeof mt;
      if (v === null || v === DEFAULT_MAX_TOKENS[key]) { delete mt[key]; continue; }
      const n = Number(v);
      if (!Number.isInteger(n) || n < MAX_TOKENS_RANGE.min || n > MAX_TOKENS_RANGE.max)
        fail(`Maximum length: ${MAX_TOKENS_RANGE.min} to ${MAX_TOKENS_RANGE.max} tokens.`, 400);
      mt[key] = n;
    }
    p.max_tokens = mt;
  }
  await exec("update companies set ai_profile = $2 where id = $1", [co, p]);
  if (Array.isArray(b.cameras)) {
    for (const x of b.cameras as Record<string, unknown>[]) {
      const id = String(x?.id ?? "");
      if (!CAM_ID.test(id)) fail("bad camera id", 400);
      const notes: Record<string, string> = {};
      if (x.description !== undefined) notes.description = text(x.description, MAX_TEXT, "Camera description");
      if (x.look_out_for !== undefined) notes.look_out_for = text(x.look_out_for, MAX_TEXT, "Camera look-out notes");
      const r = await exec("update devices set settings = coalesce(settings, '{}'::jsonb) || $3::jsonb where id = $1 and company_id = $2",
        [id, co, JSON.stringify(notes)]);
      if (!r) fail(`camera ${id} not found`, 404);
    }
  }
  return { ok: true };
});

// ------------------------------------------------------------------ camera plan (server/cameraPlan.ts)
const camNotes = (b: Body) => ({ description: text(b.description, MAX_TEXT, "Camera description"),
  look_out_for: text(b.look_out_for, MAX_TEXT, "Camera look-out notes") });
async function companyCamera(co: string, id: string) {
  if (!CAM_ID.test(id)) fail("bad camera id", 400);
  const cam = (await cameras(co)).find((x) => x.id === id);
  if (!cam) fail("camera not found", 404);
  return { cam, settings: (cam.settings ?? {}) as Record<string, unknown> };
}
const areaNow = (s: Record<string, unknown>) => String(s.area ?? (s.lunch ? "lunch" : "work"));

// POST /api/manage/ai/plan {camera, description, look_out_for} -> {plan}: the AI reads the camera's description and
// fills in the camera plan; checked by cleanPlan. Nothing is saved: the person sees it and confirms (PUT). One AI call.
export const aiPlanDraft = manage(async ({ co, body: b }) => {
  const { cam, settings } = await companyCamera(co, String(b.camera ?? ""));
  const notes = camNotes(b);
  const all = `${notes.description}\n${notes.look_out_for}`.trim();
  if (all.length < 10) fail("Write what this camera sees first (a sentence or two).", 400);
  const c = await one<{ ai_model: string | null }>("select ai_model from companies where id = $1", [co]);
  const model = (await companyModel(c?.ai_model)) ?? BUILTIN_MODEL;
  const user = `Camera: ${cam.name}\nCurrent area type: ${areaNow(settings)}\n\nWhat this camera sees:\n${notes.description || "-"}`
    + `\n\nWhat to look out for here:\n${notes.look_out_for || "-"}`;
  const res = await aiCall(co, null, "other", { model, temperature: 0, max_tokens: 1200,
    messages: [{ role: "system", content: PLAN_SYSTEM }, { role: "user", content: user }] }) as
    { choices?: { message?: { content?: string } }[]; model?: string };
  const raw = parsePlanJson(String(res.choices?.[0]?.message?.content ?? ""));
  const plan = cleanPlan(raw, all, areaNow(settings), { source: notesHash(notes.description, notes.look_out_for), model: String(res.model ?? model) });
  return { plan };
});

// PUT /api/manage/ai/plan {camera, description, look_out_for, plan} -> saves the description and the confirmed plan
// together (checked again against the text). The plan's area type becomes the camera's; a lunch area also gets its
// lunch times (the Lunch page and lunch sessions use them). The edge device gets it within a minute.
export const aiPlanSave = manage(async ({ co, body: b }) => {
  const { settings } = await companyCamera(co, String(b.camera ?? ""));
  const notes = camNotes(b);
  const prev = (b.plan ?? {}) as Partial<CameraPlan>;
  const plan = cleanPlan(b.plan, `${notes.description}\n${notes.look_out_for}`, areaNow(settings),
    { source: notesHash(notes.description, notes.look_out_for), model: String(prev.model ?? "") });
  const patch: Record<string, unknown> = { ...notes, plan, area: plan.area };
  const lunch = plan.windows.find((w) => w.name === "lunch");
  if (plan.area === "lunch" && lunch)
    patch.lunch = { ...((settings.lunch ?? {}) as Record<string, unknown>), from: lunch.from, to: lunch.to };
  await exec("update devices set settings = coalesce(settings, '{}'::jsonb) || $3::jsonb where id = $1 and company_id = $2",
    [String(b.camera), co, JSON.stringify(patch)]);
  return { ok: true, plan };
});

// DELETE /api/manage/ai/plan?camera=<id> -> the camera works from its area type alone again
export const aiPlanRemove = manage(async ({ co, req }) => {
  const id = req.nextUrl.searchParams.get("camera") ?? "";
  await companyCamera(co, id);
  await exec("update devices set settings = settings - 'plan' where id = $1 and company_id = $2", [id, co]);
  return { ok: true };
});

// POST /api/manage/ai/preview {kind, prompt, max_tokens, question?} -> {id}: asks the company's edge device to run this
// (unsaved) prompt once on the latest numbers; the result appears at GET /api/manage/ai/preview?id=<id> within about a
// minute. Costs one AI call, logged in the cost log.
export const aiPreview = manage(async ({ co, body: b }) => {
  const kind = String(b.kind);
  if (!(PROMPT_KINDS as readonly string[]).includes(kind)) fail("unknown report kind", 400);
  const prompt = text(b.prompt, MAX_PROMPT, "Prompt") || DEFAULT_PROMPTS[kind as keyof typeof DEFAULT_PROMPTS];
  const n = Number(b.max_tokens ?? DEFAULT_MAX_TOKENS[kind as keyof typeof DEFAULT_MAX_TOKENS]);
  if (!Number.isInteger(n) || n < MAX_TOKENS_RANGE.min || n > MAX_TOKENS_RANGE.max) fail("bad max_tokens", 400);
  const online = await one("select 1 from company_pcs where company_id = $1 and last_seen > now() - interval '3 minutes'", [co]);
  if (!online) fail("No edge device of this company is online to run the preview.", 409);
  const c = await one<{ name: string }>("select name from companies where id = $1", [co]);
  const id = `p${Date.now().toString(36)}${randomBytes(4).toString("hex")}`;
  const system = `${prompt.replaceAll("{organisation}", c?.name ?? "the organisation")}\n\n${fixedPart(kind as (typeof PROMPT_KINDS)[number])}`;
  await putJson(co, `requests/preview-${id}.json`,
    { type: "preview", id, kind, system, max_tokens: n, question: b.question ? text(b.question, 300, "Question") : undefined });
  return { ok: true, id };
});

// GET /api/manage/ai/preview?id=<id> -> {done: false} until the edge device has written the preview, then the preview
export const aiPreviewResult = manage(async ({ co, req }) => {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^p[a-z0-9]{8,30}$/.test(id)) fail("bad id", 400);
  const r = await getJson<Record<string, unknown> | null>(co, `previews/${id}.json`, null);
  return r ? { done: true, ...r } : { done: false };
});
