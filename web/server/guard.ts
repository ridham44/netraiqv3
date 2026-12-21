// Who is calling: a logged-in user (session cookie) or an edge device (token). Used by route() in http.ts.
import "server-only";
import type { NextRequest } from "next/server";
import { type Role, type Session, SESSION_COOKIE, sessionToken, verifySession } from "@/lib/auth";
import { env, singleton } from "./config";
import { one } from "./db";
import { fail } from "./http";
import { tokenHash } from "./secrets";
import { portalOf } from "@/lib/portal";

export type { Role, Session };

type Status = { ok: boolean; mustChange: boolean; at: number };
const caches = singleton("authCaches", () => ({
  active: new Map<string, Status>(),                                       // user id -> still allowed (60 s)
  slugIds: new Map<string, { id: string | null; at: number }>(),          // company slug -> id (5 min)
  edges: new Map<string, { edge: Edge | null; at: number }>(),            // token hash -> edge device (30 s)
}));

/** Drop a login's cached status (after it changed its password, or an admin changed it). */
export const forgetUser = (id: string) => caches.active.delete(id);

/** Every user route needs a valid login session; disabled users and suspended companies are logged out within a minute.
 *  A login that must change its password (new login, or reset by an admin) can only use its account until it does.
 *  Camera data and camera management are always limited to the user's own company. */
export async function sessionFromRequest(req: NextRequest, o: { roles?: Role[]; anyCompany?: boolean })
  : Promise<{ s: Session; co: string | null }> {
  const s = await verifySession(sessionToken(req.cookies.get(SESSION_COOKIE)?.value, req.headers.get("authorization")), env.authSecret, env.user, env.defaultCompany);
  const st = s ? await status(s) : null;
  if (!s || !st?.ok) fail("login required", 401);
  // a session only counts on its own address: the super-admin panel's, or the company site's (lib/portal.ts)
  const portal = portalOf(req.headers, req.nextUrl.host);
  if ((portal === "panel" && s.role !== "superadmin") || (portal === "site" && s.role === "superadmin")) fail("login required", 401);
  if (st.mustChange && !o.anyCompany) fail("Please choose your own password first.", 403, { code: "must_change_password" });
  if (o.roles && !o.roles.includes(s.role)) fail("You do not have access to this.", 403);
  if (o.anyCompany || (s.role === "superadmin" && o.roles?.includes("superadmin"))) return { s, co: s.companyId };
  // camera data: the Admin portal manages companies but never opens their footage or reports
  if (s.role === "superadmin") fail("The Admin portal does not open camera data.", 403, { code: "admin_only" });
  if (!s.companyId && s.companySlug) s.companyId = await companyIdOf(s.companySlug);
  if (!s.companyId) fail("Your login has no company.", 403, { code: "not_connected" });
  return { s, co: s.companyId };
}

async function companyIdOf(slug: string): Promise<string | null> {
  const c = caches.slugIds.get(slug);
  if (c && Date.now() - c.at < 300_000) return c.id;
  const row = await one<{ id: string }>("select id from companies where slug = $1 and status = 'active'", [slug]).catch(() => null);
  caches.slugIds.set(slug, { id: row?.id ?? null, at: Date.now() });
  return row?.id ?? null;
}

/** Is this login still allowed, and must it change its password? Built-in logins never need to. */
async function status(s: Session): Promise<Status> {
  if (!s.userId) {                                                       // the built-in logins from the server settings
    const ok = (s.role === "superadmin" && !!env.superUser && s.user === env.superUser)
      || (s.role === "owner" && s.companySlug === env.defaultCompany && !!env.user && s.user === env.user);
    return { ok, mustChange: false, at: Date.now() };
  }
  const c = caches.active.get(s.userId);
  if (c && Date.now() - c.at < 60_000) return c;
  let row: { disabled: boolean; role: string; must_change_password: boolean; company_status: string | null } | null;
  try {
    row = await one(
      `select a.disabled, a.role, a.must_change_password, c.status as company_status
       from app_users a left join companies c on c.id = a.company_id where a.id = $1`, [s.userId]);
  } catch {
    return c ?? { ok: false, mustChange: false, at: 0 };                // database hiccup: keep the last answer
  }
  const ok = !!row && !row.disabled && row.role === s.role && (s.role === "superadmin" || row.company_status === "active");
  const st = { ok, mustChange: !!row?.must_change_password, at: Date.now() };
  caches.active.set(s.userId, st);
  return st;
}

/** Forget an edge device's cached token (new token or device removed): the old token stops working at once. */
export function forgetEdge(id: string) {
  for (const [h, c] of caches.edges) if (c.edge?.id === id) caches.edges.delete(h);
}

/** The edge device calling (from its token). */
export type Edge = { id: string; company_id: string; name: string; profile: string; max_ai: number };

/** Edge devices send "Authorization: Bearer <token>" (made on the website's Setup page). */
export async function edgeFromRequest(req: NextRequest): Promise<Edge> {
  const m = /^Bearer\s+(nqe_[\w-]{20,100})$/.exec(req.headers.get("authorization") ?? "");
  if (!m) fail("edge device token required", 401);
  const h = tokenHash(m[1]);
  let c = caches.edges.get(h);
  if (!c || Date.now() - c.at > 30_000) {
    const edge = await one<Edge>(
      `select p.id, p.company_id, p.name, p.profile, p.max_ai from company_pcs p join companies c on c.id = p.company_id
       where p.token_hash = $1 and p.revoked_at is null and c.status = 'active'`, [h]);
    c = { edge, at: Date.now() };
    caches.edges.set(h, c);
  }
  if (!c.edge) fail("unknown or revoked edge device token", 401);
  return c.edge;
}
