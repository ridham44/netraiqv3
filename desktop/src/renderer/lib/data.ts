// Data for the pages. The backend runs in the app (Electron main process) and is reached over IPC, not HTTP:
// fetch("/api/...") is routed to it here, so the pages copied from the v2 website keep their fetch() calls.
// Pictures (<img>) come from the app's own picture server on 127.0.0.1 with a per-launch token: media("/snap/x.jpg").
import { useEffect, useState } from "react";

declare global {
  interface Window { netraiq: { api: (m: string, url: string, body?: unknown) => Promise<{ status: number; data: any }>; openLogs: () => Promise<void> } }
}

const q = new URLSearchParams(location.search);
const MEDIA = `http://127.0.0.1:${q.get("mp")}`, KEY = q.get("mk") ?? "";
/** URL of a picture from the app's picture server. */
export const media = (p: string) => `${MEDIA}${p}${p.includes("?") ? "&" : "?"}k=${KEY}`;

const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith("/api/")) return realFetch(input, init);
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  const r = await window.netraiq.api((init?.method ?? "GET").toUpperCase(), url, body);
  if (r.status === 423) window.dispatchEvent(new Event("netraiq-locked"));
  return new Response(JSON.stringify(r.data), { status: r.status, headers: { "Content-Type": "application/json" } });
};

/** GET a JSON API route; null on any error (pages keep showing their last data). */
export async function api<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(path);
    return r.ok ? ((await r.json()) as T) : null;
  } catch { return null; }
}
/** POST / PUT / PATCH / DELETE. */
export async function send(method: string, path: string, body?: unknown): Promise<{ ok: boolean; data: any }> {
  const r = await fetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return { ok: r.ok, data: await r.json().catch(() => ({})) };
}

export function usePoll<T>(path: string, everyMs: number): [T | null, () => void] {
  const [d, setD] = useState<T | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () => api<T>(path).then((x) => { if (live && x) setD(x); });
    load();
    const t = setInterval(load, everyMs);
    return () => { live = false; clearInterval(t); };
  }, [path, everyMs, n]);
  return [d, () => setN((x) => x + 1)];
}

// ------------------------------------------------------------------ tiny hash router (instead of Next.js routing)
export function usePath(): string {
  const [p, setP] = useState(location.hash.slice(1) || "/cameras");
  useEffect(() => {
    const f = () => setP(location.hash.slice(1) || "/cameras");
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return p;
}
export const go = (p: string) => { location.hash = p; };
