// Push notifications to the NetraIQ mobile app (Firebase Cloud Messaging): one per new alert, to the phones of the
// alert's company whose user is still an active owner or admin. Off while FIREBASE_SERVICE_ACCOUNT is empty.
import "server-only";
import type { Message, Messaging } from "firebase-admin/messaging";
import { singleton } from "./config";
import { exec, many } from "./db";

/** The Firebase service account key file in base64. Empty = no push; "console" = only log (development). */
const FIREBASE = process.env.FIREBASE_SERVICE_ACCOUNT || "";

type Alert = { id: string; kind: string; camera?: string; title?: string; detail?: string; at?: string; ts?: number; image?: string };

const ALERT_PATH = /^alerts\/\d{4}-\d{2}-\d{2}\/\d{8}-\d{6}-[a-z_]+-[0-9a-f]{4}\.json$/;
const MAX_AGE_MS = 15 * 60_000;                           // an office that was offline uploads old alerts: no push for those
const BATCH = 500;                                        // Firebase's limit per call
const KIND: Record<string, string> = { fire: "Fire", fall: "Fall", smoking: "Smoking", unknown_person: "Unknown person" };
const DEAD = new Set(["messaging/installation-id-not-registered", "messaging/registration-token-not-registered"]);

const state = singleton("push", () => ({ client: null as Promise<Messaging> | null, sent: new Map<string, number>() }));
function client(): Promise<Messaging> {
  state.client ??= (async () => {
    const { cert, initializeApp } = await import("firebase-admin/app");
    const { getMessaging } = await import("firebase-admin/messaging");
    const account = JSON.parse(Buffer.from(FIREBASE, "base64").toString("utf-8"));
    console.log(`[push] Firebase ready (project ${account.project_id})`);
    return getMessaging(initializeApp({ credential: cert(account) }, "netraiq"));
  })().catch((e) => { state.client = null; throw e; });
  return state.client;
}

/** The whole alert travels along, so the app can open it before the alert list is updated. Values must be text. */
function message(a: Alert, fid: string): Message {
  const label = KIND[a.kind] ?? a.kind;
  const data: Record<string, string> = { type: "alert" };
  for (const k of ["id", "kind", "camera", "title", "detail", "at", "ts", "image"] as const)
    if (a[k] !== undefined && a[k] !== null) data[k] = String(a[k]).slice(0, 300);
  return {
    fid,
    notification: { title: (a.camera ? `${label}: ${a.camera}` : label).slice(0, 100), body: (a.title || a.detail || "New alert").slice(0, 200) },
    data,
    android: { priority: "high", ttl: 3600_000, notification: { channelId: "alerts", sound: "default" } },
    apns: { headers: { "apns-priority": "10" }, payload: { aps: { sound: "default" } } },
  };
}

/** Phones of a company whose user is still an active owner or admin. */
async function phones(company: string): Promise<string[]> {
  return (await many<{ fid: string }>(
    `select p.fid from push_devices p left join app_users u on u.id = p.user_id
     where p.company_id = $1
       and (p.user_id is null or (not u.disabled and u.role in ('owner', 'admin') and u.company_id = p.company_id))`,
    [company])).map((r) => r.fid);
}

/** Sends to these phones (in batches), forgets phones Firebase says are gone, returns how many were sent. */
async function send(fids: string[], build: (fid: string) => Message, what: string): Promise<number> {
  const fcm = await client();
  const dead: string[] = [];
  let sent = 0;
  for (let i = 0; i < fids.length; i += BATCH) {
    const part = fids.slice(i, i + BATCH);
    const r = await fcm.sendEach(part.map(build));
    sent += r.successCount;
    r.responses.forEach((x, n) => {
      if (x.success) return;
      if (DEAD.has(x.error?.code ?? "")) dead.push(part[n]);
      else console.warn(`[push] ${what}: ${x.error?.code}`);
    });
  }
  if (dead.length) await exec("delete from push_devices where fid = any($1::text[])", [dead]);
  return sent;
}

/** The first time this alert is seen? (The edge device may upload it again after an error.) */
function first(key: string): boolean {
  const now = Date.now();
  for (const [k, t] of state.sent) if (now - t > 2 * MAX_AGE_MS) state.sent.delete(k);
  if (state.sent.has(key)) return false;
  state.sent.set(key, now);
  return true;
}

/** Called for every file an edge device uploads: a new alert's record goes to the company's phones, anything else is
 *  ignored. Never throws and is not awaited: an upload must not wait for or fail because of a push. */
export async function pushAlert(company: string, path: string, file: Buffer): Promise<void> {
  try {
    if (!FIREBASE || !ALERT_PATH.test(path)) return;
    const a = JSON.parse(file.toString("utf-8")) as Alert;
    const at = Date.parse(a?.at ?? "");
    if (!a?.id || !a.kind || Number.isNaN(at) || Date.now() - at > MAX_AGE_MS || !first(`${company}/${path}`)) return;
    const fids = await phones(company);
    if (!fids.length) return;
    if (FIREBASE === "console") {                     // development: show what would be sent
      console.log(`[push] ${a.id} -> ${fids.length} phone(s): ${JSON.stringify(message(a, "-").notification)}`);
      return;
    }
    const sent = await send(fids, (f) => message(a, f), a.id);
    console.log(`[push] ${a.id}: sent to ${sent} of ${fids.length} phone(s)`);
  } catch (e) {
    console.error(`[push] ${(e as Error).message}`);
  }
}

export type TestResult = { configured: boolean; phones: number; sent: number; error?: string };

/** A test notification to the company's phones (the app's "Send test notification"): shows whether push works end to
 *  end. It carries no alert, so the app does not open anything when it is tapped. */
export async function pushTest(company: string): Promise<TestResult> {
  const fids = await phones(company);
  if (!FIREBASE) return { configured: false, phones: fids.length, sent: 0 };
  if (FIREBASE === "console") {
    console.log(`[push] test -> ${fids.length} phone(s)`);
    return { configured: true, phones: fids.length, sent: fids.length };
  }
  try {
    const sent = await send(fids, (fid) => ({
      fid,
      notification: { title: "NetraIQ test", body: "Push notifications are working." },
      data: { type: "test" },
      android: { priority: "high", notification: { channelId: "alerts", sound: "default" } },
      apns: { payload: { aps: { sound: "default" } } },
    }), "test");
    return { configured: true, phones: fids.length, sent };
  } catch (e) {
    console.error(`[push] test: ${(e as Error).message}`);
    return { configured: true, phones: fids.length, sent: 0, error: "Firebase refused the message. Check the server's Firebase key." };
  }
}
