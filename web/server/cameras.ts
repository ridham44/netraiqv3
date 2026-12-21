// Cameras, NVR / DVR hubs and how an edge device reaches each camera.
import "server-only";
import { singleton } from "./config";
import { many, one } from "./db";
import { decryptSecret } from "./secrets";

export type CameraKind = "nvr" | "ip" | "webcam";
export type Hub = {
  id: string; company_id: string; pc_id: string | null; name: string; brand: "dahua" | "hikvision" | "generic";
  host: string; http_port: number; https: boolean; rtsp_port: number; username: string; password_enc: string | null;
  channels: number; rtsp_template: string | null; snapshot_template: string | null; created_at: string;
};
export type CameraRow = {
  id: string; company_id: string; pc_id: string | null; name: string; kind: CameraKind; hub_id: string | null;
  channel: number | null; source: { rtsp_url?: string; snapshot_url?: string; username?: string; index?: number | string };
  secret_enc: string | null; enabled: boolean; ai_on: boolean; sort: number; hint: string | null;
  settings: Record<string, unknown>; device_key: string; last_seen: string | null; created_at: string;
};
/** How an edge device reaches a camera. rtsp_url may contain "{password}", filled in on the edge device. */
export type Source = { rtsp_url: string | null; snapshot_url: string | null; username: string | null; password: string | null; webcam: number | string | null };

export const CAM_ID = /^[\w-]{1,64}$/;

const fill = (t: string, v: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));

/** Connection details of an NVR / DVR channel, by brand. */
export function hubChannelSource(h: Hub, ch: number): Source {
  const scheme = h.https ? "https" : "http";
  const port = h.http_port, rp = h.rtsp_port, user = encodeURIComponent(h.username);
  const base = `${scheme}://${h.host}${(h.https && port === 443) || (!h.https && port === 80) ? "" : `:${port}`}`;
  let rtsp: string | null, snap: string | null;
  if (h.brand === "hikvision") {
    rtsp = `rtsp://${user}:{password}@${h.host}:${rp}/Streaming/Channels/${ch}02`;       // sub stream: lighter for the AI
    snap = `${base}/ISAPI/Streaming/channels/${ch}01/picture`;
  } else if (h.brand === "dahua") {
    rtsp = `rtsp://${user}:{password}@${h.host}:${rp}/cam/realmonitor?channel=${ch}&subtype=1`;
    snap = `${base}/cgi-bin/snapshot.cgi?channel=${ch}`;
  } else {
    const v = { channel: ch, user, host: h.host, port, rtsp_port: rp, scheme };
    rtsp = h.rtsp_template ? fill(h.rtsp_template, v) : null;
    snap = h.snapshot_template ? fill(h.snapshot_template, v) : null;
  }
  return { rtsp_url: rtsp, snapshot_url: snap, username: h.username, password: decryptSecret(h.password_enc), webcam: null };
}

export function cameraSource(c: CameraRow, hub: Hub | undefined): Source {
  if (c.kind === "nvr" && hub && c.channel) return hubChannelSource(hub, c.channel);
  if (c.kind === "webcam") return { rtsp_url: null, snapshot_url: null, username: null, password: null, webcam: c.source.index ?? 0 };
  return { rtsp_url: c.source.rtsp_url || null, snapshot_url: c.source.snapshot_url || null,
    username: c.source.username || null, password: decryptSecret(c.secret_enc), webcam: null };
}

/** A company's cameras. `where` is extra SQL from this code only (never from input); its values are $2, $3... */
export function cameras(company: string, where = "", params: unknown[] = []): Promise<CameraRow[]> {
  return many<CameraRow>(
    `select id, company_id, pc_id, name, kind, hub_id, channel, connection as source, secret_enc, enabled, ai_on, sort, hint, settings,
            device_key, last_seen, created_at
     from devices where company_id = $1 and kind is not null ${where}
     order by sort, created_at, id`, [company, ...params]);
}

export function hubs(company: string): Promise<Hub[]> {
  return many<Hub>("select * from camera_hubs where company_id = $1 order by created_at", [company]);
}

const owner = singleton("cameraOwner", () => new Map<string, { company: string | null; at: number }>());

/** Which company a camera belongs to (cached a minute; the video relay asks on every request). */
export async function companyOfCamera(id: string): Promise<string | null> {
  const c = owner.get(id);
  if (c && Date.now() - c.at < 60_000) return c.company;
  const r = await one<{ company_id: string }>("select company_id from devices where id = $1", [id]);
  owner.set(id, { company: r?.company_id ?? null, at: Date.now() });
  return r?.company_id ?? null;
}
export const forgetCamera = (id: string) => owner.delete(id);
