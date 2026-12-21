// IoT sensors: set up on the Setup page (owners and admins), readings sent by the sensor itself with its own token,
// and the dashboard's view. A reading is any set of numbers ({"temperature": 24.5, "co2": 820, ...}): known metrics
// (lib/iot.ts) are range-checked, any other numeric field is stored too. Routes: app/api/manage/sensors/...,
// app/api/sensors/...
import "server-only";
import { exec, many, one } from "../db";
import { fail, param, route, slow, type UserCtx } from "../http";
import { newToken, tokenHash } from "../secrets";
import { METRICS, METRIC_ALIASES } from "@/lib/iot";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const MAX_METRICS = 16;
const str = (v: unknown, max = 80) => String(v ?? "").trim().slice(0, max);
const manage = (fn: (c: UserCtx) => unknown) => route({ roles: ["owner", "admin"] }, fn);
/** A sensor token: "nqs_" + 32 random bytes (edge devices use "nqe_"). */
const sensorToken = () => newToken().replace(/^nqe_/, "nqs_");
/** At most one stored reading per sensor this often (a faster sensor only refreshes the newest values). */
const STORE_EVERY_MS = 10_000;
const KEEP_DAYS = 90;
/** A sensor counts as online when its last reading is at most this old. */
export const SENSOR_ONLINE_MS = 10 * 60_000;

type Values = Record<string, number>;
type SensorRow = { id: string; name: string; device_type: string; model: string | null; metrics: string[]; room: string | null;
  notes: string | null; last_seen: string | null; last_values: Values; created_at: string };
const COLS = "id, name, device_type, model, metrics, room, notes, last_seen, last_values, created_at";
const DEVICE_TYPES = ["esp32", "arduino", "raspberry_pi", "smart_meter", "other"];

/** Which device, what it measures and where it is: the fields the Setup page sends (only those present). */
function deviceFields(b: Record<string, unknown>, creating: boolean) {
  const f: Record<string, unknown> = {};
  const has = (k: string) => creating || b[k] !== undefined;
  if (has("name")) { f.name = str(b.name); if (!f.name) fail("Name is required.", 400); }
  if (has("device_type")) {
    const t = String(b.device_type ?? "esp32");
    if (!DEVICE_TYPES.includes(t)) fail("Device type: esp32, arduino, raspberry_pi, smart_meter or other.", 400);
    f.device_type = t;
  }
  if (has("model")) f.model = str(b.model) || null;
  if (has("room")) f.room = str(b.room) || null;
  if (has("notes")) f.notes = str(b.notes, 300) || null;
  if (has("metrics")) {
    const raw = Array.isArray(b.metrics) ? b.metrics : String(b.metrics ?? "").split(",");
    const list = [...new Set(raw.map((x) => String(x).trim().toLowerCase()).filter(Boolean).map((k) => METRIC_ALIASES[k] ?? k))];
    for (const k of list) if (!KEY.test(k)) fail(`"${k}": metric names may use a-z, 0-9 and _ (max 40 characters).`, 400);
    if (list.length > MAX_METRICS) fail(`At most ${MAX_METRICS} metrics.`, 400);
    f.metrics = list;
  }
  return f;
}

/** The company's sensors (for the Setup page). */
export const listSensors = (co: string) =>
  many<SensorRow>(`select ${COLS} from iot_sensors where company_id = $1 order by created_at`, [co]);

// ------------------------------------------------------------------ setup (owners and admins)
// POST /api/manage/sensors {name, device_type, model?, metrics: [...], room?, notes?} -> {sensor, token}.
//   The token is shown once.
export const addSensor = manage(async ({ co, body: b }) => {
  const f = deviceFields(b, true);
  const token = sensorToken();
  const cols = Object.keys(f);
  const sensor = await one<SensorRow>(
    `insert into iot_sensors (company_id, token_hash, ${cols.join(", ")}) values ($1, $2, ${cols.map((_, i) => `$${i + 3}`).join(", ")})
     returning ${COLS}`, [co, tokenHash(token), ...cols.map((k) => f[k])]);
  return { ok: true, sensor, token };
});

// PATCH /api/manage/sensors/<id> {name?, device_type?, model?, metrics?, room?, notes?}
export const editSensor = manage(async (c) => {
  const id = param(c, "id");
  if (!UUID.test(id)) fail("bad id", 400);
  const f = deviceFields(c.body, false);
  const cols = Object.keys(f);                                       // column names come from deviceFields only
  if (!cols.length) return { ok: true };
  const n = await exec(`update iot_sensors set ${cols.map((k, i) => `${k} = $${i + 3}`).join(", ")} where id = $1 and company_id = $2`,
    [id, c.co, ...cols.map((k) => f[k])]);
  if (!n) fail("not found", 404);
  return { ok: true };
});

// DELETE /api/manage/sensors/<id> -> removes the sensor and all its readings
export const removeSensor = manage(async (c) => {
  const id = param(c, "id");
  if (!UUID.test(id)) fail("bad id", 400);
  if (!(await exec("delete from iot_sensors where id = $1 and company_id = $2", [id, c.co]))) fail("not found", 404);
  return { ok: true };
});

// POST /api/manage/sensors/<id>/token -> a new token; the old one stops working at once
export const newSensorToken = manage(async (c) => {
  const id = param(c, "id");
  if (!UUID.test(id)) fail("bad id", 400);
  const token = sensorToken();
  if (!(await exec("update iot_sensors set token_hash = $3 where id = $1 and company_id = $2", [id, c.co, tokenHash(token)]))) fail("not found", 404);
  return { ok: true, token };
});

// ------------------------------------------------------------------ readings (sent by the sensor)
/** The numbers in a reading: {"temperature": 24.5, ...} or {"values": {...}}; booleans count as 1 / 0. */
function parseValues(b: Record<string, unknown>): Values {
  const src = b.values && typeof b.values === "object" && !Array.isArray(b.values) ? (b.values as Record<string, unknown>) : b;
  const out: Values = {};
  for (const [raw, v] of Object.entries(src)) {
    const key = METRIC_ALIASES[raw.toLowerCase()] ?? raw.toLowerCase();
    if (key === "values" || key === "sensor" || key === "id" || key === "time" || key === "ts") continue;
    if (!KEY.test(key)) fail(`"${raw}": names may use a-z, 0-9 and _ (max 40 characters).`, 400);
    const n = typeof v === "boolean" ? Number(v) : typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN;
    if (!Number.isFinite(n)) fail(`"${raw}" must be a number.`, 400);
    const m = METRICS[key];
    const [lo, hi] = m ? m.range : [-1e9, 1e9];
    if (n < lo || n > hi) fail(`"${raw}" must be from ${lo} to ${hi}${m ? ` ${m.unit}` : ""}.`, 400);
    out[key] = Math.round(n * 100) / 100;
  }
  const n = Object.keys(out).length;
  if (!n) fail("Send at least one number, e.g. {\"temperature\": 24.5, \"humidity\": 55}.", 400);
  if (n > MAX_METRICS) fail(`At most ${MAX_METRICS} values per reading.`, 400);
  return out;
}

// POST /api/sensors/readings  Authorization: Bearer nqs_...  {"temperature": 24.5, "humidity": 55, "co2": 820, ...}
export const postReading = route({ public: true }, async ({ req, body }) => {
  const m = /^Bearer\s+(nqs_[\w-]{20,100})$/.exec(req.headers.get("authorization") ?? "");
  if (!m) fail("sensor token required (Authorization: Bearer nqs_...)", 401);
  const s = await one<{ id: string; last_stored: string | null }>(
    `select s.id, (select max(at) from iot_readings r where r.sensor_id = s.id) as last_stored
     from iot_sensors s join companies c on c.id = s.company_id where s.token_hash = $1 and c.status = 'active'`, [tokenHash(m[1])]);
  if (!s) { await slow(); fail("unknown sensor token", 401); }
  const values = parseValues(body);
  await exec("update iot_sensors set last_seen = now(), last_values = last_values || $2::jsonb where id = $1", [s.id, JSON.stringify(values)]);
  const stored = !s.last_stored || Date.now() - new Date(s.last_stored).getTime() >= STORE_EVERY_MS;
  if (stored) {
    await exec(`insert into iot_readings (sensor_id, "values") values ($1, $2)`, [s.id, JSON.stringify(values)]);
    if (Math.random() < 0.01) await exec(`delete from iot_readings where at < now() - interval '${KEEP_DAYS} days'`);
  }
  return { ok: true, stored, metrics: Object.keys(values) };
});

// ------------------------------------------------------------------ dashboard
// GET /api/sensors -> {sensors: [...]}: only sensors that have sent at least one reading, with their newest values,
//   the last 24 h min / max of each metric, and the last 24 h in 15-minute averages. Empty list = show nothing.
export const dashboardSensors = route({}, async ({ co }) => {
  const sensors = await many<SensorRow>(
    `select ${COLS} from iot_sensors where company_id = $1 and last_seen is not null order by name`, [co]);
  if (!sensors.length) return { sensors: [] };
  const ids = sensors.map((s) => s.id);
  const rows = await many<{ sensor_id: string; t: string; metric: string; avg: string; min: string; max: string }>(
    `select r.sensor_id, to_timestamp(floor(extract(epoch from r.at) / 900) * 900) as t, kv.key as metric,
            round(avg(kv.value::text::numeric), 2) as avg, min(kv.value::text::numeric) as min, max(kv.value::text::numeric) as max
     from iot_readings r cross join lateral jsonb_each(r."values") kv
     where r.sensor_id = any($1) and r.at > now() - interval '24 hours' and jsonb_typeof(kv.value) = 'number'
     group by r.sensor_id, t, kv.key order by t`, [ids]);
  const now = Date.now();
  return {
    sensors: sensors.map((s) => {
      const mine = rows.filter((r) => r.sensor_id === s.id);
      const series: Record<string, { t: string; v: number }[]> = {};
      const range: Record<string, { min: number; max: number }> = {};
      for (const r of mine) {
        (series[r.metric] ??= []).push({ t: r.t, v: Number(r.avg) });
        const g = (range[r.metric] ??= { min: Infinity, max: -Infinity });
        g.min = Math.min(g.min, Number(r.min)); g.max = Math.max(g.max, Number(r.max));
      }
      return { ...s, online: !!s.last_seen && now - new Date(s.last_seen).getTime() < SENSOR_ONLINE_MS, range, series };
    }),
  };
});
