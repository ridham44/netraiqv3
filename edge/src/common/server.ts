// The NetraIQ server, as seen by this edge device: every call goes to EDGE_SERVER/api/edge/... with
// "Authorization: Bearer EDGE_TOKEN". The server decides which cameras this device runs; it never connects here.
import { ENV } from "./paths";

export class HttpError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

const BASE = (ENV.EDGE_SERVER || "").replace(/\/+$/, "");
const TOKEN = ENV.EDGE_TOKEN || "";

export function serverMissing(): string | null {
  if (!BASE) return "EDGE_SERVER is not set (edge/.env): the website's address, e.g. https://netraiq.example.com";
  if (!/^nqe_/.test(TOKEN)) return "EDGE_TOKEN is not set (edge/.env): copy it from the website's Setup page";
  return null;
}

type Opts = { json?: unknown; body?: Buffer; ctype?: string; timeoutMs?: number };

async function call(method: string, p: string, o: Opts = {}): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}` };
  let body: string | Uint8Array | undefined;
  if (o.json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(o.json); }
  else if (o.body) { headers["Content-Type"] = o.ctype || "application/octet-stream"; body = new Uint8Array(o.body); }
  const r = await fetch(`${BASE}/api/edge/${p}`, { method, headers, body, signal: AbortSignal.timeout(o.timeoutMs ?? 20_000) });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    throw new HttpError(r.status, `HTTP ${r.status} ${t.slice(0, 200)}`);
  }
  return r;
}
const json = async <T>(r: Response): Promise<T> => { const t = await r.text(); return (t && t !== "null" ? JSON.parse(t) : null) as T; };

// ------------------------------------------------------------------ device
export type CamSource = { rtsp_url: string | null; snapshot_url: string | null; username: string | null; password: string | null; webcam: number | string | null };
export type ServerCam = { id: string; name: string; kind: "nvr" | "ip" | "webcam"; enabled: boolean; ai_on: boolean;
  settings: Record<string, any>; hub: string | null; channel: number | null; source: CamSource };
export type EdgeConfig = { edge: { id: string; name: string; profile: "pc" | "pi5" | "other"; max_ai: number };
  company: { id: string; slug: string; name: string; ai?: CompanyAi }; cameras: ServerCam[] };
/** The organisation's context and finished report prompts from the website (AI & reports page). */
export type CompanyAi = { description: string; goals: string; look_out_for: string;
  system: Partial<Record<"report" | "lunch" | "conference" | "ask", string>>;
  max_tokens?: Partial<Record<"report" | "lunch" | "conference" | "ask", number>>;
  model?: string | null; translate_model?: string | null; via_server?: boolean; gujarati?: "auto" | "on_request" | "off" };
/** One AI call's usage and cost, for the company's cost log in the super-admin panel. */
export const postUsage = async (u: { kind: string; model: string | null; tokens_in: number | null; tokens_out: number | null; cost_usd: number | null }) =>
  { await call("POST", "usage", { json: u, timeoutMs: 10_000 }); };

/** An AI call through the website (it holds the OpenRouter key and logs the cost): OpenRouter's JSON answer. */
export const aiViaServer = async (kind: string, body: unknown) =>
  json<Record<string, any>>(await call("POST", "ai", { json: { kind, body }, timeoutMs: 200_000 }));

export const getConfig = async () => json<EdgeConfig>(await call("GET", "config"));
export const heartbeat = async (info: Record<string, unknown>) => { await call("POST", "heartbeat", { json: { info } }); };
/** Camera data (cabin snapshot, person in/out...) for one of this device's cameras. */
export const ingest = async (deviceId: string, p: Record<string, unknown>) => json(await call("POST", "ingest", { json: { device_id: deviceId, p } }));
/** Run the AI on exactly these cameras of this device (timed sessions); the website's switches show it. */
export const aiSelect = async (ids: string[]) => json<{ ok: boolean; cams: string[] }>(await call("POST", "ai-select", { json: { cams: ids } }));
export const claimCommand = async () => json<{ id: number; kind: string; params: any; device_id: string | null } | null>(await call("POST", "commands/claim"));
export const finishCommand = async (id: number, status: "running" | "done" | "failed", result: unknown) => {
  await call("POST", `commands/${id}/finish`, { json: { status, result } });
};

// ------------------------------------------------------------------ the company's files (reports, notifications, staff)
const enc = (name: string) => name.split("/").map(encodeURIComponent).join("/");

export async function putBytes(name: string, data: Buffer, ctype = "image/jpeg") {
  await call("PUT", `files/${enc(name)}`, { body: data, ctype: ctype === "image/jpeg" ? "image/jpeg" : "application/octet-stream" });
}
export async function getBytes(name: string): Promise<Buffer | null> {
  try { return Buffer.from(await (await call("GET", `files/${enc(name)}`)).arrayBuffer()); }
  catch (e) { if (e instanceof HttpError && e.status === 404) return null; throw e; }
}
export async function putJson(name: string, obj: unknown) {
  await putBytes(name, Buffer.from(JSON.stringify(obj), "utf-8"), "application/json");
}
export async function getJson<T = any>(name: string, fallback: T | null = null): Promise<T | null> {
  const b = await getBytes(name);
  if (!b) return fallback;
  try { return JSON.parse(b.toString("utf-8")) as T; } catch { return fallback; }
}
/** Files under a prefix such as "requests/" (names relative to it). */
export const listPrefix = async (prefix: string) => json<{ name: string }[]>(await call("GET", `files?prefix=${encodeURIComponent(prefix)}`));
export const deleteObjects = async (names: string[]) => { await call("DELETE", "files", { json: { paths: names } }); };

// ------------------------------------------------------------------ live pictures for the website
export type RelayCam = { key: string; ai: boolean; can_ai: boolean; can_live: boolean; snap_age: number | null; snap_err: string | null; has_snap: boolean };
/** Camera list -> the camera ids someone is watching on the website, and those open in the live viewer. */
export const putState = async (cams: RelayCam[], mem: number) => {
  const r = await json<{ watch?: string[]; live?: string[] }>(await call("PUT", "gw/state", { json: { cams, mem_free_mb: mem }, timeoutMs: 10_000 }));
  return { watch: r.watch ?? [], live: r.live ?? [] };
};
export const putSnap = async (id: string, jpg: Buffer) => { await call("PUT", `gw/snap/${id}`, { body: jpg, ctype: "image/jpeg", timeoutMs: 15_000 }); };
/** One frame of the camera's own live video; false = the live viewer was closed. */
export const putLive = async (id: string, jpg: Buffer) =>
  (await json<{ watch: boolean }>(await call("PUT", `gw/live/${id}`, { body: jpg, ctype: "image/jpeg", timeoutMs: 10_000 }))).watch;
/** One AI-view frame; false = nobody watches any more. */
export const putFrame = async (id: string, jpg: Buffer) =>
  (await json<{ watch: boolean }>(await call("PUT", `gw/frame/${id}`, { body: jpg, ctype: "image/jpeg", timeoutMs: 10_000 }))).watch;
