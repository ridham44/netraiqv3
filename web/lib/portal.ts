// The super-admin panel can have its own address (SUPERADMIN_HOST, e.g. superadmin.netraiq.example.com). Then:
//   on that address   only the panel (/admin...) and its API; only the super-admin login is accepted
//   on every other    the company site; the panel and its API do not exist there, the super-admin login is refused
// Without SUPERADMIN_HOST (one address, e.g. development) the panel is at /admin as before.
// Used by middleware.ts (edge runtime) and the API (server/guard.ts, server/api/auth.ts): no Node-only imports here.

/** The host the browser asked for (behind the proxy: X-Forwarded-Host), lower case, without port. */
export function requestHost(headers: Headers, fallback = ""): string {
  const h = headers.get("x-forwarded-host")?.split(",")[0].trim() || headers.get("host") || fallback;
  return h.toLowerCase().replace(/:\d+$/, "");
}

export const superadminHost = () => (process.env.SUPERADMIN_HOST || "").trim().toLowerCase().replace(/:\d+$/, "");

/** "panel": the super-admin address; "site": the company site; "both": no separate address configured. */
export function portalOf(headers: Headers, fallback = ""): "panel" | "site" | "both" {
  const sh = superadminHost();
  if (!sh) return "both";
  return requestHost(headers, fallback) === sh ? "panel" : "site";
}

/** Pages and API of the super-admin panel. */
export const isPanelPath = (p: string) => p === "/admin" || p.startsWith("/admin/") || p === "/api/admin" || p.startsWith("/api/admin/");

/** What the panel address serves besides its own paths: sign-in / out, the login's own account, health. */
export const PANEL_SHARED = ["/api/login", "/api/logout", "/api/me", "/api/me/password", "/api/health"];
