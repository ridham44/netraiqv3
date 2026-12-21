// Login, logout, the logged-in user and their own password. Routes: app/api/{login,logout,me,me/password,health}.
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { type Role, type Session, SESSION_COOKIE, createSession, safeEqual } from "@/lib/auth";
import { env } from "../config";
import { exec, one, tx } from "../db";
import { forgetUser } from "../guard";
import { fail, origin, route, slow } from "../http";
import { portalOf } from "@/lib/portal";

/** HTTPS-only cookie when the site is reached over HTTPS (directly or behind a proxy that sets x-forwarded-proto).
 *  On a plain-HTTP office address a secure cookie would be dropped and login would fail. COOKIE_SECURE overrides. */
function cookieSecure(req: NextRequest): boolean {
  if (env.cookieSecure === "true" || env.cookieSecure === "false") return env.cookieSecure === "true";
  return origin(req).proto === "https";
}

type LoginRow = { user_id: string; username: string; role: Role; company_id: string | null; company_slug: string | null; company_name: string | null };
const checkLogin = (username: string, password: string) => one<LoginRow>("select * from check_login($1, $2)", [username, password]);

// GET /api/health -> for Docker / the reverse proxy (no login needed, no data); 503 while the database is down
export const health = route({ public: true }, async () => {
  await one("select 1").catch(() => fail("database not available", 503, { ok: false }));
  return { ok: true };
});

// POST /api/login {"username", "password", "portal"?: "admin"} -> sets the session cookie. Checked in this order:
//   SUPERADMIN_USER / SUPERADMIN_PASSWORD  -> the Admin portal (companies; no camera data)
//   DASHBOARD_USER / DASHBOARD_PASSWORD    -> owner login of the first company (DEFAULT_COMPANY)
//   company logins in the database (check_login, bcrypt)
// The Admin portal's login page sends portal "admin" and accepts only the Admin portal login.
// With SUPERADMIN_HOST (lib/portal.ts) the address decides: there only the super-admin login, elsewhere never.
export const login = route({ public: true }, async ({ req, body }) => {
  const portal = portalOf(req.headers, req.nextUrl.host);
  const { user: U, password: P, superUser: SU, superPassword: SP, authSecret: S } = env;
  if (!S) fail("Login is not configured on the server.", 500);
  const user = String(body.username ?? "").trim(), pass = String(body.password ?? "");
  const match = async (u: string, p: string) => !!u && !!p && (await safeEqual(user, u, S)) && (await safeEqual(pass, p, S));
  let session: Session | null = null;
  if (await match(SU, SP))
    session = portal === "site" ? null : { user: SU, role: "superadmin", companyId: null, companySlug: null, userId: null };
  else if (body.portal === "admin" || portal === "panel") session = null;   // the Admin portal takes no other login
  else if (await match(U, P)) {
    const c = await one<{ id: string }>("select id from companies where slug = $1", [env.defaultCompany]).catch(() => null);
    session = { user: U, role: "owner", companyId: c?.id ?? null, companySlug: env.defaultCompany, userId: null };
  } else if (user && pass && user.length <= 40 && pass.length <= 200) {
    let row: LoginRow | null = null;
    try { row = await checkLogin(user, pass); } catch { fail("Login is not available right now. Please try again in a minute.", 503); }
    if (row) session = { user: row.username, role: row.role, companyId: row.company_id, companySlug: row.company_slug, userId: row.user_id };
  }
  if (!session) {
    await slow();
    fail("Wrong username or password.", 401);
  }
  const c = await createSession(session, S);
  const res = NextResponse.json({ ok: true, role: session.role });
  res.cookies.set(SESSION_COOKIE, c.value, { httpOnly: true, secure: cookieSecure(req), sameSite: "lax", path: "/", maxAge: c.maxAge });
  return res;
});

// POST /api/mobile/login {"username", "password"} -> {token, role, username, company}. For the NetraIQ mobile app:
// company owners and admins only (the Admin portal login and viewers are refused). The token is the same signed
// session as the cookie, valid 30 days, sent as "Authorization: Bearer <token>". A login that must change its
// password gets code "must_change_password" (it sets its own on the website first).
export const mobileLogin = route({ public: true }, async ({ body }) => {
  const { user: U, password: P, superUser: SU, superPassword: SP, authSecret: S } = env;
  if (!S) fail("Login is not configured on the server.", 500);
  const user = String(body.username ?? "").trim(), pass = String(body.password ?? "");
  const match = async (u: string, p: string) => !!u && !!p && (await safeEqual(user, u, S)) && (await safeEqual(pass, p, S));
  let session: Session | null = null, mustChange = false;
  if (await match(SU, SP)) fail("This app is for company owners and admins.", 403, { code: "role_not_allowed" });
  if (await match(U, P)) {
    const c = await one<{ id: string }>("select id from companies where slug = $1", [env.defaultCompany]).catch(() => null);
    session = { user: U, role: "owner", companyId: c?.id ?? null, companySlug: env.defaultCompany, userId: null };
  } else if (user && pass && user.length <= 40 && pass.length <= 200) {
    let row: LoginRow | null = null;
    try { row = await checkLogin(user, pass); } catch { fail("Login is not available right now. Please try again in a minute.", 503); }
    if (row) {
      if (row.role !== "owner" && row.role !== "admin") fail("This app is for company owners and admins.", 403, { code: "role_not_allowed" });
      session = { user: row.username, role: row.role, companyId: row.company_id, companySlug: row.company_slug, userId: row.user_id };
      mustChange = !!(await one<{ must_change_password: boolean }>("select must_change_password from app_users where id = $1", [row.user_id]))?.must_change_password;
    }
  }
  if (!session) {
    await slow();
    fail("Wrong username or password.", 401);
  }
  if (mustChange) fail("Please set your own password on the NetraIQ website first, then sign in here.", 403, { code: "must_change_password" });
  const c = await createSession(session, S, 30);
  const co = session.companyId ? await one<{ name: string }>("select name from companies where id = $1", [session.companyId]) : null;
  return { token: c.value, expiresIn: c.maxAge, role: session.role, username: session.user, company: co?.name ?? null };
});

// POST /api/logout -> clears the session cookie
export const logout = route({ public: true }, ({ req }) => {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, secure: cookieSecure(req), sameSite: "lax", path: "/", maxAge: 0 });
  return res;
});

// GET /api/me -> who is logged in: {username, role, builtin, company: {id, slug, name} | null, mustChangePassword, connected}
export const me = route({ anyCompany: true }, async ({ s }) => {
  type Co = { id: string; slug: string; name: string };
  let company: Co | null = null;
  if (s.companyId) company = await one<Co>("select id, slug, name from companies where id = $1", [s.companyId]);
  else if (s.companySlug) company = await one<Co>("select id, slug, name from companies where slug = $1", [s.companySlug]);
  let mustChangePassword = false;
  if (s.userId) {
    const r = await one<{ must_change_password: boolean }>("select must_change_password from app_users where id = $1", [s.userId]);
    mustChangePassword = !!r?.must_change_password;
  }
  return { username: s.user, role: s.role, builtin: !s.userId, company, mustChangePassword,
    connected: s.role !== "superadmin" && !!company };
});

// POST /api/me/password {"current", "next"} -> changes the logged-in user's own password (also ends "must change")
export const password = route({ anyCompany: true }, async ({ s, body }) => {
  if (!s.userId) fail("This login's password is set in the server settings, not here.", 400);
  const userId = s.userId;
  const current = String(body.current ?? ""), next = String(body.next ?? "");
  if (next.length < 8 || next.length > 200) fail("The new password must be at least 8 characters.", 400);
  if (next === current) fail("Choose a new password, different from the current one.", 400);
  if (!(await checkLogin(s.user, current))) {
    await slow();
    fail("Your current password is not correct.", 400);
  }
  try {
    await tx(async (c) => {
      await exec("select set_password($1, $2)", [userId, next], c);
      await exec("update app_users set must_change_password = false where id = $1", [userId], c);
    });
  } catch { fail("The password could not be changed. Please try again.", 500); }
  forgetUser(userId);
  return { ok: true };
});
