// Server settings, read from the environment (see ../../.env.example). Server-only: never import from a page.
import "server-only";
import * as path from "node:path";

export const env = {
  databaseUrl: process.env.DATABASE_URL || "",
  /** Database TLS: "disable" (default, same machine / Docker network), "require" (encrypted, certificate not checked),
   *  "verify" (encrypted and checked). */
  databaseSsl: (process.env.DATABASE_SSL || "disable").toLowerCase(),
  /** db/migrations: next to web/ in the repo; /app/db/migrations in the Docker image (MIGRATIONS_DIR). */
  migrationsDir: process.env.MIGRATIONS_DIR || path.resolve(process.cwd(), "../db/migrations"),
  user: process.env.DASHBOARD_USER || "",                  // built-in login of the first company (slug DEFAULT_COMPANY)
  password: process.env.DASHBOARD_PASSWORD || "",
  defaultCompany: process.env.DEFAULT_COMPANY || "work24",
  superUser: process.env.SUPERADMIN_USER || "",            // the Admin portal (/admin): companies, no camera data
  superPassword: process.env.SUPERADMIN_PASSWORD || "",
  authSecret: process.env.AUTH_SECRET || "",
  /** Key for camera passwords in the database. Falls back to AUTH_SECRET; set it separately so that changing
   *  AUTH_SECRET (which logs everyone out) does not also make the stored camera passwords unreadable. */
  secretsKey: process.env.SECRETS_KEY || process.env.AUTH_SECRET || "",
  cookieSecure: process.env.COOKIE_SECURE?.toLowerCase(),
  appUrl: (process.env.APP_URL || "").replace(/\/+$/, ""),        // website address for e-mails (else taken from the request)
  smtp: {                                                   // e-mail for new logins / password resets; empty host = no e-mail
    host: process.env.SMTP_HOST || "",
    port: Number(process.env.SMTP_PORT || 587),
    secure: (process.env.SMTP_SECURE || "").toLowerCase() === "true" || Number(process.env.SMTP_PORT) === 465,
    user: process.env.SMTP_USER || "",
    pass: process.env.SMTP_PASS || "",
    from: process.env.SMTP_FROM || process.env.SMTP_USER || "",
  },
};

/** One shared instance per server process. Next.js may load a module more than once (separate route bundles,
 *  hot reload in development), so shared state (database pool, video relay, caches) lives on globalThis. */
export function singleton<T>(name: string, make: () => T): T {
  const g = globalThis as unknown as Record<string, T | undefined>;
  const key = `__netraiq_${name}`;
  return (g[key] ??= make());
}
