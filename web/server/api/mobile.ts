// The NetraIQ mobile app (owners and admins): its phones for push notifications, and cameras on/off.
// Login: server/api/auth.ts. Push: server/push.ts. Routes: app/api/mobile/{device,test-push,cameras}.
import "server-only";
import { CAM_ID } from "../cameras";
import { exec, many, one, tx } from "../db";
import { type UserCtx, fail, route } from "../http";
import { pushTest } from "../push";

const mobile = (fn: (c: UserCtx) => unknown) => route({ roles: ["owner", "admin"] }, fn);

// ------------------------------------------------------------------ phones
/** The app's Firebase installation ID. */
const fid = (v: unknown) => {
  const t = String(v ?? "");
  if (!/^[\w-]{20,64}$/.test(t)) fail("bad fid", 400);
  return t;
};

// PUT /api/mobile/device {fid, platform: "android" | "ios"} -> this phone gets the company's alerts
export const saveDevice = mobile(async ({ s, co, body }) => {
  await exec(
    `insert into push_devices (fid, company_id, user_id, platform, updated_at) values ($1, $2, $3, $4, now())
     on conflict (fid) do update set company_id = excluded.company_id, user_id = excluded.user_id,
       platform = excluded.platform, updated_at = now()`,
    [fid(body.fid), co, s.userId, body.platform === "ios" ? "ios" : "android"]);
  return { ok: true };
});

// DELETE /api/mobile/device {fid} -> no more alerts on this phone (logout)
export const removeDevice = mobile(async ({ co, body }) => {
  await exec("delete from push_devices where fid = $1 and company_id = $2", [fid(body.fid), co]);
  return { ok: true };
});

// POST /api/mobile/test-push -> {configured, phones, sent, error?}: sends a test notification to the company's phones.
// configured = the server has its Firebase key; phones = registered phones; sent = accepted by Firebase.
export const testPush = mobile(({ co }) => pushTest(co));

// ------------------------------------------------------------------ cameras
const ONLINE_MS = 90_000;                                  // as on the website (server/api/cameras.ts)

// GET /api/mobile/cameras -> {cameras: [{id, name, on, ai, paused}], online}. paused = switched off in the app;
// online = an edge device of the company is connected
export const listCameras = mobile(async ({ co }) => {
  const [cameras, seen] = await Promise.all([
    many(`select d.id, d.name, d.enabled as on, d.enabled and d.ai_on as ai, p.device_id is not null as paused
          from devices d left join mobile_paused_cameras p on p.device_id = d.id
          where d.company_id = $1 and d.kind is not null order by d.sort, d.created_at, d.id`, [co]),
    one<{ last: Date | null }>("select max(last_seen) as last from company_pcs where company_id = $1 and revoked_at is null", [co]),
  ]);
  return { cameras, online: !!seen?.last && Date.now() - new Date(seen.last).getTime() < ONLINE_MS };
});

// POST /api/mobile/cameras {on: true | false, id?} -> {ok, changed, ai_over}. One camera, or (no id) all of them.
// Off remembers whether the camera's AI was running, on restores it. "All on" only switches on what was switched off in
// the app, never cameras or NVR channels that were switched off on the website's setup page.
// ai_over: an edge device now has more AI cameras than it can run (the AI choice was changed in between).
export const powerCameras = mobile(async ({ co, body: b }) => {
  if (typeof b.on !== "boolean") fail("on must be true or false", 400);
  const id = b.id === undefined ? null : String(b.id);
  if (id !== null) {
    if (!CAM_ID.test(id)) fail("bad id", 400);
    if (!(await one("select 1 from devices where id = $1 and company_id = $2 and kind is not null", [id, co]))) fail("not found", 404);
  }
  const changed = await tx(async (c) => {
    if (!b.on) {
      await exec(
        `insert into mobile_paused_cameras (device_id, ai_on)
         select id, ai_on from devices where company_id = $1 and kind is not null and enabled and ($2::text is null or id = $2)`, [co, id], c);
      return exec(
        `update devices set enabled = false, ai_on = false
         where company_id = $1 and kind is not null and enabled and ($2::text is null or id = $2)`, [co, id], c);
    }
    const n = await exec(
      `update devices d set enabled = true, ai_on = d.pc_id is not null and coalesce((select p.ai_on from mobile_paused_cameras p where p.device_id = d.id), false)
       where d.company_id = $1 and d.kind is not null and not d.enabled
         and (d.id = $2 or ($2::text is null and exists (select 1 from mobile_paused_cameras p where p.device_id = d.id)))`, [co, id], c);
    return n;
  });
  const over = b.on && await one(
    `select 1 from devices d join company_pcs p on p.id = d.pc_id
     where d.company_id = $1 and d.enabled and d.ai_on group by p.id, p.max_ai having count(*) > p.max_ai limit 1`, [co]);
  return { ok: true, changed, ai_over: !!over };
});
