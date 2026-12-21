import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, sessionToken, verifySession } from "@/lib/auth";
import { notFoundPage } from "@/lib/notFoundPage";
import { PANEL_SHARED, isPanelPath, portalOf } from "@/lib/portal";

// 1. Which half of the website this address serves (lib/portal.ts): with SUPERADMIN_HOST set, the super-admin panel
//    exists only on that address and the company site only on the others; anything else is "not found".
// 2. Every page and API route needs a valid login session, except the sign-in pages/API, the edge devices' API
//    (own token), health and static files. This is only the first gate: each API route checks the login again
//    (role, company, address, disabled users) in server/guard.ts.
function notFound(api: boolean, panel: boolean) {
  if (api) return NextResponse.json({ error: "not found" }, { status: 404 });
  const home = panel ? { href: "/admin", label: "Go to the admin panel" } : { href: "/", label: "Go to the dashboard" };
  return new NextResponse(notFoundPage(home), { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const api = pathname.startsWith("/api/");
  const portal = portalOf(req.headers, req.nextUrl.host);
  // Build redirects from the request's own Host (or the proxy's X-Forwarded-Host): on a self-hosted server
  // req.nextUrl says "localhost", which would send remote browsers to a dead page.
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim() || req.nextUrl.protocol.replace(":", "");
  const here = (path: string) => new URL(path, `${proto}://${req.headers.get("x-forwarded-host")?.split(",")[0].trim() || req.headers.get("host") || req.nextUrl.host}`);

  if (portal === "panel") {
    if (pathname === "/" || pathname === "/login") return NextResponse.redirect(here(pathname === "/" ? "/admin" : "/admin/login"));
    if (!isPanelPath(pathname) && !PANEL_SHARED.includes(pathname)) return notFound(api, true);
  } else if (portal === "site" && isPanelPath(pathname)) {
    return notFound(api, false);
  }

  // public: sign-in, the edge devices' API and the sensors' readings (token checked per route), health
  if (pathname === "/login" || pathname === "/admin/login" || pathname === "/api/login" || pathname === "/api/mobile/login" || pathname === "/api/health"
    || pathname.startsWith("/api/edge/") || pathname === "/api/sensors/readings") return NextResponse.next();

  const user = await verifySession(sessionToken(req.cookies.get(SESSION_COOKIE)?.value, req.headers.get("authorization")), process.env.AUTH_SECRET, process.env.DASHBOARD_USER,
    process.env.DEFAULT_COMPANY || "work24");
  if (user) return NextResponse.next();
  if (api) return NextResponse.json({ error: "login required" }, { status: 401 });
  const admin = portal === "panel" || isPanelPath(pathname);
  const next = pathname === "/" || pathname === "/admin" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(here(`${admin ? "/admin/login" : "/login"}${next}`));
}

// everything except Next's own files and static images (those carry no data)
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|ico|webp|txt)$).*)"],
};
