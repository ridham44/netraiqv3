// AI calls of edge devices go through the website: the device sends its request with its own token, the website adds
// the OpenRouter key (OPENROUTER_API_KEY in the server's .env, never on a client's device), makes the call and logs its
// cost per company. A company may make at most CALLS_PER_HOUR calls an hour, so a faulty device cannot run up a bill.
import "server-only";
import { exec } from "./db";
import { singleton } from "./config";
import { fail } from "./http";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
export const CALLS_PER_HOUR = 300;
const MAX_CHARS = 1_500_000;                                  // all messages together (a big report is ~100 000)
const KINDS = ["report", "lunch", "conference", "ask", "translate", "other"];
const MODEL = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i;

const recent = singleton("aiProxyCalls", () => new Map<string, number[]>());   // company -> call times (last hour)

export const aiKeySet = () => Boolean(process.env.OPENROUTER_API_KEY);

/** The OpenRouter request an edge device may send: only these fields, checked. */
function cleanBody(b: Record<string, unknown>) {
  const model = String(b.model ?? "");
  if (!MODEL.test(model) || model.length > 120) fail("AI: unknown model.", 400);
  const msgs = Array.isArray(b.messages) ? b.messages : [];
  if (!msgs.length || msgs.length > 20) fail("AI: 1 to 20 messages.", 400);
  let chars = 0;
  const messages = msgs.map((m) => {
    const x = (m ?? {}) as Record<string, unknown>;
    if (!["system", "user", "assistant"].includes(String(x.role)) || typeof x.content !== "string") fail("AI: bad message.", 400);
    chars += (x.content as string).length;
    return { role: String(x.role), content: x.content as string };
  });
  if (chars > MAX_CHARS) fail("AI: the request is too long.", 413);
  const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  return { model, messages, temperature: num(b.temperature, 0, 2, 0.3), max_tokens: Math.round(num(b.max_tokens, 1, 32_000, 4_000)),
    usage: { include: true } };
}

/** One AI call for a company's edge device: OpenRouter's answer (JSON), its cost logged in ai_usage. */
export async function aiCall(company: string, pc: string | null, kindIn: unknown, bodyIn: unknown): Promise<unknown> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) fail("AI is not set up on the server (OPENROUTER_API_KEY).", 503);
  const body = cleanBody((bodyIn ?? {}) as Record<string, unknown>);
  const kind = KINDS.includes(String(kindIn)) ? String(kindIn) : "other";
  const now = Date.now();
  const times = (recent.get(company) ?? []).filter((t) => now - t < 3600_000);
  if (times.length >= CALLS_PER_HOUR) fail(`AI: at most ${CALLS_PER_HOUR} calls an hour per company. Try again later.`, 429);
  times.push(now);
  recent.set(company, times);

  let r: Response;
  try {
    r = await fetch(OPENROUTER_URL, { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(180_000),
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", "X-Title": "NetraIQ reports" } });
  } catch (e) {
    fail(`AI service not reachable: ${(e as Error).message}`.slice(0, 200), 502);
  }
  const text = await r.text();
  let j: Record<string, unknown> | null = null;
  try { j = JSON.parse(text); } catch { /* not JSON */ }
  if (!r.ok || !j) {
    const msg = ((j?.error as { message?: string } | undefined)?.message ?? text).slice(0, 200);
    fail(`AI service error (HTTP ${r.status}): ${msg}`, 502);
  }
  const u = (j.usage ?? {}) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  await exec(`insert into ai_usage (company_id, pc_id, kind, model, tokens_in, tokens_out, cost_usd) values ($1, $2, $3, $4, $5, $6, $7)`,
    [company, pc, kind, String(j.model ?? body.model).slice(0, 120), n(u.prompt_tokens), n(u.completion_tokens), n(u.cost)])
    .catch((e) => console.warn(`[ai] cost log failed: ${(e as Error).message}`));
  return j;
}
