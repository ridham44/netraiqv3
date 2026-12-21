// Super-admin only: customer companies and their logins (the Companies page). Routes: app/api/admin/...
import "server-only";
import type { NextRequest } from "next/server";
import { env } from "../config";
import { exec, many, one, tx } from "../db";
import { forgetUser } from "../guard";
import { type Body, type UserCtx, fail, origin, param, route } from "../http";
import { type MailResult, loginMail, mailConfigured, sendMail } from "../mail";
import { createEdge, renewSetupCode } from "../edges";
import { BUILTIN_MODEL, defaultModel, modelList, setDefaultModel, setTranslateModel, translateModel, validModel } from "../aiModels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,30}$/;
const USERNAME = /^[A-Za-z0-9._@-]{3,40}$/;
const COMPANY_ROLES = ["owner", "admin", "viewer"];
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,60}\.[^\s@]{2,}$/;
const PHONE = /^\+?[0-9][0-9 -]{6,18}$/;

const admin = (fn: (c: UserCtx) => unknown) => route({ roles: ["superadmin"] }, fn);

/** Database errors -> a message the super-admin can act on. */
function dbFail(e: unknown): never {
  const err = e as { code?: string; message?: string; constraint?: string } | null;
  const m = `${err?.constraint ?? ""} ${err?.message ?? ""}`;
  if (err?.code === "23505") fail(m.includes("username") ? "That username is already taken." : "That short name is already used by another company.", 409);
  if (err?.code === "22023") fail("The password must be at least 8 characters.", 400);
  if (err?.code === "23514") fail("Some details are not valid (short name: small letters, numbers, dashes).", 400);
  console.error("[admin]", err?.message);
  fail("The database could not complete this. Please try again in a minute.", 500);
}
async function guarded<T>(p: Promise<T>): Promise<T> {
  try { return await p; } catch (e) { dbFail(e); }
}

const str = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);

/** Checked contact details from a request body (only the fields that were sent). */
function contact(b: Body, required: boolean) {
  const out: { email?: string | null; phone?: string | null; location?: string | null } = {};
  if (required || b.email !== undefined) {
    const e = str(b.email, 120).toLowerCase();
    if (!EMAIL.test(e)) fail("Enter a valid e-mail address.", 400);
    out.email = e;
  }
  if (required || b.phone !== undefined) {
    const p = str(b.phone, 20);
    if (!PHONE.test(p)) fail("Enter a valid mobile number (digits, may start with +).", 400);
    out.phone = p;
  }
  if (required || b.location !== undefined) {
    const l = str(b.location, 120);
    if (!l) fail("Company location is required.", 400);
    out.location = l;
  }
  return out;
}

/** The website's sign-in page, for e-mails: APP_URL, else the address this request came in on. */
function loginUrl(req: NextRequest) {
  if (env.appUrl) return `${env.appUrl}/login`;
  const o = origin(req);
  return `${o.proto}://${o.host}/login`;
}

/** E-mail a login's details; the result tells the page whether to show them on screen instead. */
async function mailLogin(to: string | null | undefined, company: string, username: string, password: string, req: NextRequest,
                         reset = false): Promise<MailResult | null> {
  if (!to) return null;
  return sendMail(loginMail({ to, company, username, password, loginUrl: loginUrl(req), reset }));
}

// GET /api/admin/mail -> is e-mail (SMTP) set up?
export const mailStatus = admin(() => ({ configured: mailConfigured() }));

// GET /api/admin/companies -> every company with its logins, cameras (and how many sent data in the last
// 10 minutes), edge devices (and how many are online: seen in the last 3 minutes) and last data
export const companies = admin(async () => {
  type R = { company_id: string | null; last_seen?: string | null; revoked_at?: string | null };
  const [co, us, dev, pcs] = await guarded(Promise.all([
    many("select * from companies order by created_at"),
    many<R>("select company_id from app_users"),
    many<R>("select company_id, last_seen from devices where kind is not null"),
    many<R>("select company_id, revoked_at, last_seen from company_pcs"),
  ]));
  const now = Date.now(), within = (t: string | null | undefined, min: number) => !!t && now - new Date(t).getTime() < min * 60e3;
  const count = (rows: R[], id: string, keep: (r: R) => boolean = () => true) => rows.filter((r) => r.company_id === id && keep(r)).length;
  return {
    companies: co.map((c) => {
      const seen = dev.filter((d) => d.company_id === c.id && d.last_seen).map((d) => new Date(d.last_seen as string).toISOString()).sort();
      const { id, slug, name, status, created_at, email = null, phone = null, location = null, ai_model = null, gujarati = "auto" } = c;
      return { id, slug, name, status, created_at, email, phone, location, ai_model, gujarati, users: count(us, c.id), cameras: count(dev, c.id),
        cameras_live: count(dev, c.id, (d) => within(d.last_seen, 10)),
        pcs: count(pcs, c.id, (p) => !p.revoked_at),
        pcs_online: count(pcs, c.id, (p) => !p.revoked_at && within(p.last_seen, 3)),
        last_seen: seen.at(-1) ?? null };
    }),
  };
});

// POST /api/admin/companies {name, slug, email, phone, location, username, password} -> new company + its owner
// login (who must change the password at first sign-in); the details are e-mailed to the company's e-mail.
export const createCompany = admin(async ({ req, body: b }) => {
  const name = str(b.name, 80), slug = str(b.slug, 31).toLowerCase(), username = str(b.username, 40), password = String(b.password ?? "");
  if (!name) fail("Company name is required.", 400);
  if (!SLUG.test(slug)) fail("Short name: 2-31 small letters, numbers or dashes, e.g. zxc-traders.", 400);
  if (!USERNAME.test(username)) fail("Username: 3-40 letters, numbers or . _ @ -", 400);
  if (password.length < 8 || password.length > 200) fail("The password must be at least 8 characters.", 400);
  const info = contact(b, true);
  const id = await guarded(tx(async (c) => {
    const r = await one<{ id: string }>("select create_company($1, $2, $3, $4) as id", [slug, name, username, password], c);
    await exec("update companies set email = $2, phone = $3, location = $4 where id = $1", [r!.id, info.email, info.phone, info.location], c);
    await exec("update app_users set email = $2, must_change_password = true where company_id = $1", [r!.id, info.email], c);
    return r!.id;
  }));
  return { ok: true, id, mail: await mailLogin(info.email, name, username, password, req) };
});

// PATCH /api/admin/companies/<id> {name?, email?, phone?, location?, status?: "active" | "suspended"}
export const updateCompany = admin(async (c) => {
  const id = param(c, "id"), b = c.body;
  if (!UUID.test(id)) fail("bad id", 400);
  const patch: Record<string, string | null | undefined> = { ...contact(b, false) };
  if (b.name !== undefined) { const n = str(b.name, 80); if (!n) fail("Company name is required.", 400); patch.name = n; }
  if (b.status !== undefined) {
    if (b.status !== "active" && b.status !== "suspended") fail("bad status", 400);
    patch.status = b.status;
  }
  if (b.ai_model !== undefined) {                     // "" / null = the platform default
    const m = str(b.ai_model, 120);
    if (m && !(await validModel(m))) fail("Unknown AI model: pick one from the list.", 400);
    patch.ai_model = m || null;
  }
  if (b.gujarati !== undefined) {
    if (!["auto", "on_request", "off"].includes(String(b.gujarati))) fail("Gujarati version: auto, on_request or off.", 400);
    patch.gujarati = String(b.gujarati);
  }
  if (!Object.keys(patch).length) fail("nothing to change", 400);
  const cur = await one<{ slug: string }>("select slug from companies where id = $1", [id]);
  if (!cur) fail("not found", 404);
  if (cur.slug === env.defaultCompany && patch.status === "suspended") fail("The main company cannot be suspended.", 400);
  const cols = Object.keys(patch).filter((k) => ["name", "email", "phone", "location", "status", "ai_model", "gujarati"].includes(k));
  await guarded(exec(`update companies set ${cols.map((k, i) => `${k} = $${i + 2}`).join(", ")} where id = $1`, [id, ...cols.map((k) => patch[k] ?? null)]));
  return { ok: true };
});

// DELETE /api/admin/companies/<id> {confirm: "<short name>"} -> deletes the company with its logins, edge devices,
// cameras and all their data. Needs the short name typed again; the main company can never be deleted.
export const removeCompany = admin(async (c) => {
  const id = param(c, "id");
  if (!UUID.test(id)) fail("bad id", 400);
  const cur = await one<{ slug: string }>("select slug from companies where id = $1", [id]);
  if (!cur) fail("not found", 404);
  if (cur.slug === env.defaultCompany) fail("The main company cannot be deleted.", 400);
  if (str(c.body.confirm, 31) !== cur.slug) fail("Type the company's short name to confirm.", 400);
  await guarded(exec("delete from companies where id = $1", [id]));
  return { ok: true };
});

// GET /api/admin/companies/<id>/users -> the company's logins (never passwords)
export const users = admin(async (c) => {
  const id = param(c, "id");
  if (!UUID.test(id)) fail("bad id", 400);
  const data = await guarded(many("select * from app_users where company_id = $1 order by created_at", [id]));
  return { users: data.map((u) => ({ id: u.id, username: u.username, role: u.role, disabled: u.disabled, last_login: u.last_login,
    created_at: u.created_at, email: u.email ?? null, must_change_password: !!u.must_change_password })) };
});

// POST /api/admin/companies/<id>/users {username, password, role, email?} -> adds a login to the company (must change
// the password at first sign-in); with an e-mail the details are sent there.
export const addUser = admin(async (c) => {
  const id = param(c, "id"), b = c.body;
  if (!UUID.test(id)) fail("bad id", 400);
  const username = str(b.username, 40), password = String(b.password ?? ""), role = str(b.role, 10);
  if (!USERNAME.test(username)) fail("Username: 3-40 letters, numbers or . _ @ -", 400);
  if (!COMPANY_ROLES.includes(role)) fail("Role must be owner, admin or viewer.", 400);
  if (password.length < 8 || password.length > 200) fail("The password must be at least 8 characters.", 400);
  const email = str(b.email) ? contact({ email: b.email }, false).email : null;
  const co = await one<{ name: string }>("select name from companies where id = $1", [id]);
  if (!co) fail("not found", 404);
  const uid = await guarded(tx(async (t) => {
    const r = await one<{ id: string }>("select create_user($1, $2, $3, $4) as id", [id, username, password, role], t);
    await exec("update app_users set email = $2, must_change_password = true where id = $1", [r!.id, email], t);
    return r!.id;
  }));
  return { ok: true, id: uid, mail: await mailLogin(email, co.name, username, password, c.req) };
});

// PATCH /api/admin/users/<id> {password?, disabled?, role?, email?} -> reset a password (the login must change it
// at next sign-in; e-mailed when the login has an e-mail), switch a login off/on, change role or e-mail
export const updateUser = admin(async (c) => {
  const id = param(c, "id"), b = c.body;
  if (!UUID.test(id)) fail("bad id", 400);
  const u = await one<{ role: string; username: string; email: string | null; company_name: string | null }>(
    "select a.role, a.username, a.email, c.name as company_name from app_users a left join companies c on c.id = a.company_id where a.id = $1", [id]);
  if (!u) fail("not found", 404);
  if (u.role === "superadmin") fail("Super-admin logins are not changed here.", 400);
  if (b.password !== undefined) {
    const p = String(b.password);
    if (p.length < 8 || p.length > 200) fail("The password must be at least 8 characters.", 400);
    await guarded(exec("select set_password($1, $2)", [id, p]));
  }
  const patch: Record<string, unknown> = {};
  if (b.password !== undefined) patch.must_change_password = true;
  if (b.email !== undefined) patch.email = str(b.email) ? contact({ email: b.email }, false).email : null;
  if (typeof b.disabled === "boolean") patch.disabled = b.disabled;
  if (b.role !== undefined) { if (!COMPANY_ROLES.includes(String(b.role))) fail("Role must be owner, admin or viewer.", 400); patch.role = b.role; }
  const cols = Object.keys(patch);
  if (cols.length)
    await guarded(exec(`update app_users set ${cols.map((k, i) => `${k} = $${i + 2}`).join(", ")} where id = $1`, [id, ...cols.map((k) => patch[k])]));
  forgetUser(id);
  if (b.password === undefined) return { ok: true };
  const to = (patch.email as string | null | undefined) ?? u.email;
  return { ok: true, mail: await mailLogin(to, u.company_name ?? "NetraIQ", u.username, String(b.password), c.req, true) };
});

// DELETE /api/admin/users/<id> -> removes a company login (the company and its data stay)
export const removeUser = admin(async (c) => {
  const id = param(c, "id");
  if (!UUID.test(id)) fail("bad id", 400);
  const u = await one<{ role: string }>("select role from app_users where id = $1", [id]);
  if (!u) fail("not found", 404);
  if (u.role === "superadmin") fail("Super-admin logins are not changed here.", 400);
  await guarded(exec("delete from app_users where id = $1", [id]));
  forgetUser(id);
  return { ok: true };
});

// ------------------------------------------------------------------ edge devices of a company (installers)
// The super-admin can add a company's edge devices and hand out their setup codes, so a new client can be set up
// from here. Only names, status and setup codes: never a device token, cameras or footage.

/** The company site's address (downloads, pairing): APP_URL, else this request's address. */
function siteUrl(req: NextRequest) {
  if (env.appUrl) return env.appUrl;
  const o = origin(req);
  return `${o.proto}://${o.host}`;
}
async function companyOf(id: string) {
  if (!UUID.test(id)) fail("not found", 404);
  const c = await one<{ id: string }>("select id from companies where id = $1", [id]);
  if (!c) fail("not found", 404);
  return c.id;
}

// GET /api/admin/companies/<id>/edges -> {edges: [...], site_url}
export const edges = admin(async (c) => {
  const co = await companyOf(param(c, "id"));
  const rows = await many(
    `select id, name, profile, max_ai, created_at, last_seen, last_seen > now() - interval '90 seconds' as online,
            (setup_code_hash is not null and setup_code_expires > now()) as code_pending, setup_code_expires,
            (select count(*)::int from devices d where d.pc_id = p.id) as cameras
     from company_pcs p where company_id = $1 order by created_at`, [co]);
  return { edges: rows.map((r) => ({ ...r, setup_code_expires: r.code_pending ? r.setup_code_expires : null })), site_url: siteUrl(c.req) };
});

// POST /api/admin/companies/<id>/edges {name, profile: pc|pi5} -> {edge, setup_code, setup_code_expires, site_url}
export const addEdge = admin(async (c) => {
  const co = await companyOf(param(c, "id"));
  const name = str(c.body.name, 80) || "Edge device";
  const profile = c.body.profile === "pi5" ? "pi5" : "pc";
  const { edge, setup_code, setup_code_expires } = await createEdge(co, name, profile, profile === "pi5" ? 1 : 2);
  return { ok: true, edge, setup_code, setup_code_expires, site_url: siteUrl(c.req) };
});

// POST /api/admin/companies/<id>/edges/<edge>/code -> a new setup code (the device keeps working until it is used)
export const edgeCode = admin(async (c) => {
  const co = await companyOf(param(c, "id")), id = param(c, "edge");
  if (!UUID.test(id) || !(await one("select 1 from company_pcs where id = $1 and company_id = $2", [id, co]))) fail("not found", 404);
  return { ok: true, ...(await renewSetupCode(co, id)), site_url: siteUrl(c.req) };
});

// GET /api/admin/edges -> every edge device of every company, for the Overview: company, status, what the device
// reports in its heartbeat (computer name, system, app version, free memory, error) and its cameras. No footage.
export const allEdges = admin(async (c) => {
  const rows = await guarded(many(
    `select p.id, p.name, p.profile, p.max_ai, p.created_at, p.last_seen,
            p.last_seen > now() - interval '3 minutes' as online,
            (p.setup_code_hash is not null and p.setup_code_expires > now()) as code_pending,
            p.info->>'hostname' as hostname, p.info->>'os' as os, p.info->>'version' as version,
            (p.info->>'mem_free_mb')::int as mem_free_mb, p.info->>'error' as error,
            coalesce(jsonb_array_length(case when jsonb_typeof(p.info->'ai') = 'array' then p.info->'ai' end), 0) as ai_running,
            c.id as company_id, c.name as company, c.slug as company_slug, c.status as company_status,
            (select count(*)::int from devices d where d.pc_id = p.id and d.enabled) as cameras,
            (select count(*)::int from devices d where d.pc_id = p.id and d.enabled and d.last_seen > now() - interval '10 minutes') as cameras_live
     from company_pcs p join companies c on c.id = p.company_id
     where p.revoked_at is null
     order by c.name, p.created_at`));
  return { edges: rows, site_url: siteUrl(c.req) };
});

// ------------------------------------------------------------------ AI cost per company
// GET /api/admin/usage -> per company: AI calls and cost (USD, as OpenRouter reports it) this month, in the last
// 30 days and in total, the 30-day split by kind, and the last call; plus the totals over all companies.
export const usageAll = admin(async () => {
  const rows = await guarded(many(
    `select c.id, c.name, c.slug,
            count(u.id) filter (where u.created_at > now() - interval '30 days')::int as calls_30d,
            coalesce(sum(u.cost_usd) filter (where u.created_at > now() - interval '30 days'), 0)::float8 as cost_30d,
            coalesce(sum(u.cost_usd) filter (where u.created_at >= date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'), 0)::float8 as cost_month,
            coalesce(sum(u.cost_usd), 0)::float8 as cost_total,
            count(u.id) filter (where u.created_at > now() - interval '30 days' and u.kind in ('report', 'lunch', 'conference'))::int as reports_30d,
            count(u.id) filter (where u.created_at > now() - interval '30 days' and u.kind = 'ask')::int as questions_30d,
            max(u.created_at) as last_at
     from companies c left join ai_usage u on u.company_id = c.id
     group by c.id order by cost_30d desc, c.name`));
  const total = (k: string) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  return { companies: rows, totals: { cost_30d: total("cost_30d"), cost_month: total("cost_month"), cost_total: total("cost_total"), calls_30d: total("calls_30d") } };
});

// GET /api/admin/companies/<id>/usage -> that company's last 200 AI calls, cost per day (30 days) and per kind
export const usageOf = admin(async (c) => {
  const co = await companyOf(param(c, "id"));
  const [entries, days, kinds] = await guarded(Promise.all([
    many(`select u.created_at, u.kind, u.model, u.tokens_in, u.tokens_out, u.cost_usd::float8 as cost_usd, p.name as edge
          from ai_usage u left join company_pcs p on p.id = u.pc_id where u.company_id = $1 order by u.created_at desc limit 200`, [co]),
    many(`select to_char((created_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as day, count(*)::int as calls,
                 coalesce(sum(cost_usd), 0)::float8 as cost
          from ai_usage where company_id = $1 and created_at > now() - interval '30 days' group by 1 order by 1`, [co]),
    many(`select kind, count(*)::int as calls, coalesce(sum(cost_usd), 0)::float8 as cost
          from ai_usage where company_id = $1 and created_at > now() - interval '30 days' group by kind order by cost desc`, [co]),
  ]));
  return { entries, days, kinds };
});

// ------------------------------------------------------------------ AI model
// GET /api/admin/ai-models -> the platform default model, the built-in fallback, OpenRouter's models with prices
// (USD per million tokens) and each company's own choice
export const aiModels = admin(async () => {
  const [models, def, tr, cos] = await Promise.all([modelList(), defaultModel(), translateModel(),
    guarded(many<{ id: string; name: string; ai_model: string | null; gujarati: string }>("select id, name, ai_model, gujarati from companies order by name"))]);
  return { default_model: def, translate_model: tr, builtin: BUILTIN_MODEL, models, companies: cos };
});

// PUT /api/admin/ai-model {model?: id | null, translate_model?: id | null} -> the platform default (null = each edge
// device's own setting) and the model for Gujarati versions (null = the report model). Only the keys sent change.
export const setAiModel = admin(async ({ body: b }) => {
  const out: Record<string, string | null> = {};
  for (const [key, save] of [["model", setDefaultModel], ["translate_model", setTranslateModel]] as const) {
    if (b[key] === undefined) continue;
    const m = str(b[key], 120);
    if (m && !(await validModel(m))) fail("Unknown AI model: pick one from the list.", 400);
    await guarded(save(m || null));
    out[key] = m || null;
  }
  return { ok: true, ...out };
});
