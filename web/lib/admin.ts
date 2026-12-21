// Admin portal helpers (super-admin only; the API refuses everyone else).

/** A customer company as GET /api/admin/companies returns it. */
export type Company = { id: string; slug: string; name: string; status: "active" | "suspended"; created_at: string;
  email: string | null; phone: string | null; location: string | null; ai_model?: string | null; gujarati?: "auto" | "on_request" | "off";
  users: number; cameras: number; cameras_live: number; pcs: number; pcs_online: number; last_seen: string | null };
/** Whether a login's details were e-mailed (null = no e-mail address given). */
export type MailResult = { sent: true } | { sent: false; reason: "not_configured" | "failed" } | null;
/** JSON request to the API; throws the server's error message. */
export async function call(url: string, method = "GET", body?: unknown) {
  const r = await fetch(url, { method, cache: "no-store", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "Error");
  return j;
}

/** US dollars as the AI cost log shows them: "$0.42", "<$0.01" for a tiny non-zero amount, "$0" for nothing. */
export const usd = (n: number | string | null | undefined) => {
  const v = Number(n ?? 0);
  return v === 0 ? "$0" : v < 0.01 ? "<$0.01" : `$${v.toFixed(2)}`;
};
