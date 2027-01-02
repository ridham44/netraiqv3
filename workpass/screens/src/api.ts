import { useCallback, useEffect, useRef, useState } from "react";

/** What only the Windows app can do; missing in a plain browser. */
export interface Host {
  version: string;
  chooseFolder(title: string): Promise<string | null>;
  oldData(): Promise<{ there: boolean; running: boolean }>;
  importOld(): Promise<{ ok?: Record<string, number>; error?: string }>;
  restore(folder: string): Promise<{ ok?: unknown; error?: string }>;
  autostart(on?: boolean): Promise<boolean>;
  openFolder(which: "data" | "logs"): Promise<void>;
}
export const host = (window as unknown as { workpass?: Host }).workpass;

const given = /[#&]k=([\w-]+)/.exec(location.hash)?.[1];
if (given) { sessionStorage.setItem("k", given); history.replaceState(null, "", location.pathname); }
const token = given ?? sessionStorage.getItem("k") ?? "";
export const photo = (file: string) => `/photos/${file}?k=${token}`;
export const stillUrl = (camera: string, n: number) => `/still/${camera}?k=${token}&n=${n}`;
export const liveUrl = (camera: string, n: number) => `/live/${camera}?k=${token}&n=${n}`;

type Event = { topic: string; [k: string]: unknown };
const ears = new Set<(e: Event) => void>();
const tell = (e: Event) => ears.forEach((f) => f(e));
export function listen(f: (e: Event) => void) { ears.add(f); return () => void ears.delete(f); }

export class ApiError extends Error { status: number; constructor(m: string, status: number) { super(m); this.status = status; } }
export async function call<T = any>(method: string, url: string, body?: object): Promise<T> {
  let r: Response;
  try { r = await fetch(url, { method, headers: { authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) }); } catch { throw new ApiError("WorkPass is starting. Try again in a moment.", 0); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 423) tell({ topic: "lock" });
  if (!r.ok) throw new ApiError(d.error ?? "Something went wrong.", r.status);
  return d;
}
export const q = (o: Record<string, string | number | null | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== "").map(([k, v]) => [k, String(v)])).toString();

let source: EventSource | null = null;
/** The core tells when something changed; the screens never ask again and again. */
export function connect(on: boolean) {
  source?.close(); source = null;
  if (!on) return;
  const s = source = new EventSource(`/api/events?k=${token}`);
  let lost = false;
  s.onmessage = (e) => tell(JSON.parse(e.data));
  s.onopen = () => { if (lost) tell({ topic: "*" }); lost = false; };                        // something may have been missed
  s.onerror = () => { lost = true; if (s.readyState === EventSource.CLOSED && source === s) setTimeout(() => source === s && connect(true), 2000); };
}

/** Loads url, and again whenever one of the topics changes. Old answers that come late are ignored. */
export function useData<T>(url: string | null, ...topics: string[]) {
  const [s, set] = useState<{ url: string | null; data?: T; error?: string }>({ url: null }), turn = useRef(0), names = topics.join();
  const load = useCallback(async () => {
    if (!url) return;
    const n = ++turn.current;
    try { const data = await call<T>("GET", url); if (n === turn.current) set({ url, data }); }
    catch (e) { if (n === turn.current) set((o) => ({ url, data: o.url === url ? o.data : undefined, error: (e as Error).message })); }
  }, [url]);
  useEffect(() => {
    void load();
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = listen((e) => { if (e.topic === "*" || names.split(",").includes(e.topic)) { clearTimeout(t); t = setTimeout(load, 300); } });
    return () => { off(); clearTimeout(t); turn.current++; };
  }, [load, names]);
  return { data: url === null ? undefined : s.data, fresh: s.url === url, error: s.url === url ? s.error : undefined, reload: load };
}

/** A photo file as JPEG, at most 1280 px: big phone photos would only slow the PC down. */
export async function asJpeg(f: File): Promise<string> {
  const b = await createImageBitmap(f, { imageOrientation: "from-image" }), k = Math.min(1, 1280 / Math.max(b.width, b.height)), c = document.createElement("canvas");
  c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
  c.getContext("2d")!.drawImage(b, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.92);
}
