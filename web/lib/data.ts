"use client";
import { useEffect, useState } from "react";

// Data from the NetraIQ API (the browser never talks to the database). Cameras are set up on the Setup page.

/** A camera of the company. `key` = `id` (pages use both names). */
export type Camera = {
  key: string; id: string; name: string; hint: string; kind: "nvr" | "ip" | "webcam"; ai_on: boolean; can_ai: boolean; edge: string | null;
  /** shown on the Lunch page: room name in the AI reports, and the time window of its lunch timeline */
  lunch: { room?: string; from?: string; to?: string; days?: string[]; desk?: boolean } | null;   // desk: a camera plan lunch window
};

/** GET a JSON API route; null on any error (pages keep showing their last data). */
export async function api<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(path, { cache: "no-store" });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

let camCache: { at: number; p: Promise<{ cameras: Camera[]; default: string | null } | null> } | null = null;
/** Forget the cached camera list (after changing cameras on the Setup page). */
export const refreshCameras = () => { camCache = null; };

/** The company's cameras (cached 30 s across pages). `loaded` is false until the first answer. */
export function useCameras() {
  const [state, setState] = useState<{ cameras: Camera[]; default: string | null; loaded: boolean }>({ cameras: [], default: null, loaded: false });
  useEffect(() => {
    let live = true;
    const load = () => {
      if (!camCache || Date.now() - camCache.at > 30_000) camCache = { at: Date.now(), p: api("/api/cameras") };
      camCache.p.then((r) => { if (live && r) setState({ cameras: r.cameras, default: r.default, loaded: true }); else if (live) setState((s) => ({ ...s, loaded: true })); });
    };
    load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return state;
}

export type Site = { online: boolean; last_seen: string | null; source: string | null; edges: { id: string; name: string; profile: string; last_seen: string | null; online: boolean }[] };

/** Is an edge device of this company online? Polled every `everyMs`. */
export function useSite(everyMs = 20_000) {
  const [site, setSite] = useState<Site | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => api<Site>("/api/site").then((s) => { if (live && s) setSite(s); });
    load();
    const t = setInterval(load, everyMs);
    return () => { live = false; clearInterval(t); };
  }, [everyMs]);
  return site;
}

/** Where the live pictures come from: the API relays them from the edge devices. */
export const GW_BASE = "/api/gw";

export type Door = { name: string; in: number; out: number };
export type Live = {
  device_id: string; inside: number; total_in: number; total_out: number;
  tracking: number; doors: Door[]; objects: Record<string, number>; updated_at: string;
};
export type Device = {
  id: string; name: string; last_seen: string | null; online: boolean; fps: number | null;
  cpu_temp: number | null; source: string | null; error: string | null; video_url: string | null;
};
export type Visit = {
  id: number; device_id: string; track_id: number | null; door_in: string | null; door_out: string | null;
  in_time: string; out_time: string | null; duration_s: number | null; status: "inside" | "completed";
  source?: string; doing?: string | null; attention?: string | null; person_no?: number | null;
  gender?: { label: string; conf: number | null } | null;
  clothing?: { upper?: Garment; lower?: Garment } | null;
};

export type Colours = { list: { name: string; share: number }[]; reliability: number };
export type Garment = { type: string; sleeves?: string; conf: number; colours: Colours };
export type PersonCard = {
  id: number; minutes: number; doing: string; posture: string; attention: string; drowsy: boolean;
  talking: boolean; gesture: string; near: string[]; action: string; seen_ago?: number;
  ppe: { item: string; state: string; conf: number | null }[];
  clothing: { upper?: Garment; lower?: Garment } | null; clothing_text: string;
  gender_estimate: { label: string; conf: number | null; checks: number } | null;
  identifying?: boolean; person_no?: number; entries?: number; done_s?: number;
  session_in?: string | null; sessions?: [string, string | null][];
  idle?: boolean; still_s?: number;
};
export type PersonDay = {
  person_no: number; entries: number; total_s: number; first_in: string; last_out: string | null;
  inside: boolean; current_in: string | null; sessions: { in: string; out: string | null; s: number | null }[];
};
export type Cabin = {
  device_id: string; in_cabin: number; visitors_today: number; peak_today: number;
  objects_now: Record<string, number>; objects_unique: Record<string, number>; people: PersonCard[];
  system: { mode?: string; heat?: string; fps?: number; camera_error?: string | null };
  updated_at: string;
};
export type ObjectEvent = {
  id: number; label: string; track_key: string; in_time: string; out_time: string | null;
  duration_s: number | null; status: "in_view" | "gone";
};
