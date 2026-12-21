# NetraIQ website and API (Next.js)

One app: the dashboard pages and the API that the pages and the edge devices call.

| Path | What it is |
|---|---|
| `app/` | Pages |
| `app/api/**/route.ts` | API routes (one line each), e.g. `/api/manage/cameras` |
| `server/` | Server-only code: database (`db.ts`), login and edge-token checks (`guard.ts`, `http.ts`), camera passwords (`secrets.ts`), files, e-mail, video relay (`relay.ts`) |
| `server/api/` | What each API route does, by area: `auth`, `cameras`, `manage` (Setup page), `admin`, `reports` (reports, notifications, staff), `edge` (edge devices) |
| `instrumentation.ts` | Applies the database migrations (`../db/migrations`) when the server starts |
| `middleware.ts` | Page guard: sends signed-out visitors to the sign-in page (API routes check the login again themselves) |
| `test/e2e.mjs` | End-to-end test of the API against a running server |

Every API route is `route(options, handler)` from `server/http.ts`: it checks the login (or, with `edge: true`, the
edge device token), the role, and the company, parses the body, and turns errors into `{"error": "..."}`.

Run it as one long-lived Node server (`npm start` or the Docker image): the video relay keeps pictures in memory.

**Server setup:** see the main [README](../README.md).

## Development

```bash
docker compose --env-file ../.env up -d db   # PostgreSQL (from the repo root)
npm install
npm run dev -- -p 3000                         # reads ../.env (DATABASE_URL, AUTH_SECRET, ...)
node test/e2e.mjs http://127.0.0.1:3000 <DASHBOARD_PASSWORD> <SUPERADMIN_PASSWORD>
```
