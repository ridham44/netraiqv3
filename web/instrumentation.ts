// Runs once when the server starts: applies the database migrations (db/migrations) before the first request.
// API routes also wait for this (server/db.ts ready()), and retry it if the database was down at start-up.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ready } = await import("./server/db");
    await ready().catch(() => undefined);               // already logged; the next API request tries again
  }
}
