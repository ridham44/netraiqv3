// The forever-loops of the AI reports service (port of sampler / requests_loop / status_loop / dashboard_loop /
// schedule_loop / watch_loop and the hourly report in main() of the original ai_reports.py). Each loop catches and logs
// its own errors and never stops the process.
import * as fs from "node:fs";
import * as path from "node:path";
import { ENV } from "../common/paths";
import { errText } from "../common/log";
import { fmt, ist, isoIst, istDayStart, istTs, parseIstIso } from "../common/time";
import { answerQuestion, translateReport } from "./ai";
import { appendText, dumps, pyBool, pyDumps, pyIn, pyInt, pyOr, pyRepr, pyStr, readText, strSort, writeText } from "./py";
import { dayStartKeepUs, makeReport, previewReport } from "./report";
import { DAYS, MODEL, modelNow, OFFICE, PERIOD, SAMPLE_S, WATCH_EVERY_S, WATCH_KEEP_DAYS, dataFile, loadYaml, pcFile, rt } from "./runtime";
import { Dict, cameras, get, loadSamples, sampleFile, takeSample } from "./samples";
import { aiSelect as serverAiSelect } from "../common/server";
import { areaOf, planOf, tuningFor } from "../gateway/cameras";
import { aggregate, nextReportTime } from "./stats";

// ------------------------------------------------------------------ stopping (on shutdown)
let stop = new AbortController();
export const stopLoops = () => stop.abort();
export const resetLoops = () => { stop = new AbortController(); };
export const stopped = () => stop.signal.aborted;

/** time.sleep that ends early when the service stops. */
export function sleepS(s: number): Promise<void> {
  const sig = stop.signal;
  return new Promise((res) => {
    if (sig.aborted) return res();
    const t = setTimeout(done, Math.max(0, s) * 1000);
    function done() { clearTimeout(t); sig.removeEventListener("abort", done); res(); }
    sig.addEventListener("abort", done, { once: true });
  });
}

/** while True: try body() except: log.warning(f"{name}: {e}"); sleep(every) */
export async function forever(name: string, body: () => Promise<void>, everyS: number) {
  while (!stopped()) {
    try {
      await body();
    } catch (e) {
      rt.log.warn(`${name}: ${errText(e)}`);
    }
    await sleepS(everyS);
  }
}

const schedState = () => dataFile("schedule_state.json");
const today = (t: number) => fmt(t, "%Y-%m-%d");

// ------------------------------------------------------------------ sampler
export async function sampleOnce() {
  const rows = await takeSample();
  if (rows.length) appendText(sampleFile(today(rt.now())), rows.map((r) => dumps(r) + "\n").join(""));
}

// ------------------------------------------------------------------ dashboard: today.json + days.json
/** Every 2 minutes: today's numbers per room (10-minute steps) and one summary line per day, for the website charts. */
export async function dashboardOnce() {
  const now = rt.now();
  const day = rt.now();
  const day0 = istDayStart(day);
  const stats = aggregate(loadSamples(day0, now), day0, now);
  await rt.putJson("today.json", { date: today(day), at: isoIst(day), rooms: stats });
  const days = pyOr(await rt.getJson("days.json", {}), {}) as Dict;
  if (pyBool(stats))
    days[today(day)] = Object.fromEntries(Object.entries(stats)
      .map(([r, s]) => [r, Object.fromEntries(Object.entries(s).filter(([k]) => k !== "timeline_10min"))]));
  await rt.putJson("days.json", Object.fromEntries(strSort(Object.keys(days)).slice(-60).map((k) => [k, days[k]])));
}

// ------------------------------------------------------------------ requests from the website (Storage requests/)
export async function requestsOnce() {
  for (const o of await rt.listPrefix("requests/")) {
    const name = "requests/" + o.name;
    const req = pyOr(await rt.getJson(name, {}), {}) as Dict;
    await rt.deleteObjects([name]);
    const now = rt.now();
    if (req.type === "ask") {
      await answerQuestion(req);
      continue;
    }
    if (req.type === "preview") {                      // a prompt being edited on the website (AI & reports)
      await previewReport(req);
      continue;
    }
    if (req.type === "translate") {
      await translateReport(pyStr(pyOr(req.id, "")));
      continue;
    }
    if (req.window === "lunch") {
      const x = ist(rt.now());
      const t0 = istTs(x.year, x.month, x.day, 13, 0, 0);
      await makeReport(t0, Math.min(now, t0 + 3600), "lunch", "manual");
      continue;
    }
    if (req.window === "conference") {                // Conference room only, since its AI came on today
      const d = today(rt.now());
      const st = fs.existsSync(schedState()) ? JSON.parse(readText(schedState())) : {};
      const started = Object.entries(st as Record<string, Dict>)
        .filter(([k, v]) => k.startsWith(`${d}:`) && pyIn("ch07", pyOr(v.cams, ["ch07"])) && pyBool(v.started) && k.includes("conference"))
        .map(([, v]) => parseIstIso(v.started));
      const t0 = started.length ? Math.min(...started) : now - PERIOD;
      await makeReport(t0, now, "conference", "manual", ["ch07"]);
      continue;
    }
    if (req.window === "today") {
      const t0 = dayStartKeepUs(rt.now());
      await makeReport(t0, now, "today", "manual");
    } else {
      await makeReport(now - PERIOD, now, "last hour", "manual");
    }
  }
}

// ------------------------------------------------------------------ status.json
export async function statusOnce() {
  const t = rt.now();
  await rt.putJson("status.json", {
    at: isoIst(rt.now()), host: "pc", model: modelNow(),
    rooms_now: strSort(new Set((await takeSample()).map((r) => r.room as string))),
    next_report: fmt(nextReportTime(t), "%H:%M"),
  });
}

// ------------------------------------------------------------------ timed AI sessions (config/ai_schedule.yaml)
/** Same as the website's AI switches: the server runs the AI on exactly these cameras of this device (local keys,
 *  ids or names), and the device applies it at once. */
export async function aiSelect(cams: unknown[]) {
  const all = rt.gw?.cams ?? [];
  const ids = (cams as unknown[]).map((k) => all.find((c) => tuningFor({ [String(k)]: 1 }, c))?.id).filter((x): x is string => !!x);
  // none of the asked cameras exists here (wrong key, or the camera list is not loaded): change nothing rather than
  // switch every camera's AI off
  if (cams.length && !ids.length) throw new Error(`none of these cameras found: ${pyRepr(cams)}`);
  await serverAiSelect(ids);
  await rt.gw?.refresh();
  rt.log.info(`AI cameras -> ${pyRepr(cams)}`);
}

/** Local keys of the cameras whose AI is switched on (on the website or by a session). */
export async function aiCamsNow(): Promise<string[]> {
  return (rt.gw?.cams ?? []).filter((c) => c.ai_on).map((c) => c.key);
}

/** day.replace(hour=h, minute=m, second=0, microsecond=0) for "HH:MM". */
export function at(day: number, hhmm: unknown): number {
  if (typeof hhmm !== "string") throw new Error(`'${hhmm === null || hhmm === undefined ? "NoneType" : typeof hhmm}' object has no attribute 'split'`);
  const parts = hhmm.split(":");
  if (parts.length !== 2) throw new Error(`${parts.length < 2 ? "not enough" : "too many"} values to unpack (expected 2)`);
  const [h, m] = parts.map(pyInt);
  if (h < 0 || h > 23) throw new Error("hour must be in 0..23");
  if (m < 0 || m > 59) throw new Error("minute must be in 0..59");
  const x = ist(day);
  return istTs(x.year, x.month, x.day, h, m, 0);
}

const sessionToday = (s: Dict, now: number) =>
  pyIn(DAYS[ist(now).weekday], "days" in s ? s.days : DAYS) && !(pyBool(s.dates) && !pyIn(today(now), s.dates));

/** Switch to a session's cameras in its window, switch back after it, then write its report.
 *  State is kept in reports/schedule_state.json, so a restart in the middle of a session carries on correctly. */
/** Sessions from the website: every camera of the area type "Kitchen / lunch area" with lunch times, and every camera
 *  whose camera plan (made from its description) has meal / tea windows - e.g. desks where people eat 13:00-14:00 -
 *  runs its AI from 15 minutes before until 5 minutes after, on the window's days (Monday to Saturday unless the plan
 *  says otherwise). Lunch windows get a lunch report; cameras with the same times share one session. */
export function lunchSessions(): Dict[] {
  const shift = (hhmm: string, min: number) => {
    const [h, m] = hhmm.split(":").map(Number), t = Math.min(23 * 60 + 59, Math.max(0, h * 60 + m + min));
    return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
  };
  const WORK_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat"];
  // key "name|from|to|days" -> cameras; lunch areas and desks with the same lunch times share one session (one report)
  const groups = new Map<string, string[]>();
  const add = (name: string, from: string, to: string, days: string[], key: string) => {
    const k = `${name}|${from}|${to}|${days.join(",")}`;
    groups.set(k, [...new Set([...(groups.get(k) ?? []), key])]);
  };
  for (const c of rt.gw?.cams ?? []) {
    const l = c.settings?.lunch as { from?: string; to?: string } | undefined;
    if (areaOf(c) === "lunch" && /^\d\d:\d\d$/.test(l?.from ?? "") && /^\d\d:\d\d$/.test(l?.to ?? "") && l!.from! < l!.to!)
      add("lunch", l!.from!, l!.to!, WORK_DAYS, c.key);
    // camera plans (from the camera's description): desks where people eat at lunch, tea breaks, ...
    if (areaOf(c) !== "lunch") for (const w of planOf(c)?.windows ?? []) add(w.name === "lunch" ? "lunch" : w.name, w.from, w.to, w.days, c.key);
  }
  const lunches = [...groups.keys()].filter((k) => k.startsWith("lunch|")).length;
  return [...groups].map(([k, cams]) => {
    const [name, from, to, days] = k.split("|");
    return { name: name === "lunch" && lunches === 1 ? "lunch" : `${name} ${from}`, days: days.split(","),
      from: shift(from, -15), to: shift(to, 5), cams,
      report: name === "lunch" ? { from, to, kind: "lunch" } : null,          // tea / snack breaks: AI on, no report
      watch: false, auto: true };
  });
}

export async function scheduleOnce() {
  const cfg = pyOr(loadYaml(pcFile("ai_schedule.yaml")), {}) as Dict;
  cfg.sessions = [...(pyOr(cfg.sessions, []) as Dict[]), ...lunchSessions()];      // file + lunch areas from the website
  const state: Dict = fs.existsSync(schedState()) ? JSON.parse(readText(schedState())) : {};
  const now = rt.now();
  if (!rt.gw?.cfg) return;                            // camera list not loaded yet: the AI selection is unknown
  for (const s of (pyOr(cfg.sessions, []) as Dict[])) {
    const key = `${today(now)}:${pyStr(s.name)}`;
    const st: Dict = key in state ? state[key] : {};
    if (!sessionToday(s, now)) continue;              // 'dates': one-off sessions (e.g. ["2026-12-09"])
    const tFrom = at(now, s.from), tTo = at(now, s.to);
    if (tFrom <= now && now < tTo && !pyBool(st.started)) {
      const before = await aiCamsNow();
      await aiSelect(s.cams);
      // restore exactly what ran before (if a restart finds the session's own cameras on, keep those)
      Object.assign(st, { started: isoIst(now), before });
      rt.log.info(`session ${pyStr(s.name)} started (before: ${pyRepr(st.before)})`);
    } else if (now >= tTo && pyBool(st.started) && !pyBool(st.ended)) {
      const rp = s.report;
      if (pyBool(rp)) {                               // report first, while the session's cameras are still running
        try {
          await makeReport(at(now, rp.from), at(now, rp.to), "kind" in rp ? rp.kind : s.name, "schedule", rp.cams ?? null);
        } catch (e) {
          rt.log.warn(`session ${pyStr(s.name)} report failed: ${errText(e)}`);
        }
      }
      await aiSelect(pyOr(st.before, []) as unknown[]);
      st.ended = isoIst(now);
      rt.log.info(`session ${pyStr(s.name)} ended, AI back on ${pyRepr(st.before ?? null)}`);
    }
    state[key] = st;
  }
  const keep = today(now - 7 * 86400);
  writeText(schedState(), pyDumps(Object.fromEntries(Object.entries(state).filter(([k]) => k.slice(0, 10) >= keep)), { indent: 1 }));
}

// ------------------------------------------------------------------ lunch watcher (frames + numbers, this PC only)
/** One annotated frame (what the AI sees and draws) from a camera monitor's /video stream. */
export async function grabAiFrame(port: number): Promise<Buffer | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  try {
    const r = await rt.fetch(`http://127.0.0.1:${port}/video`, { signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP Error ${r.status}: ${r.statusText}`);
    const reader = r.body!.getReader();
    let buf = Buffer.alloc(0);
    while (buf.length < 3_000_000) {
      const { done, value } = await reader.read();
      if (done) break;
      buf = Buffer.concat([buf, Buffer.from(value)]);
      const a = buf.indexOf(Buffer.from([0xff, 0xd8]));          // JPEG start / end markers
      const b = a >= 0 ? buf.indexOf(Buffer.from([0xff, 0xd9]), a + 2) : -1;
      if (a >= 0 && b > 0) return Buffer.from(buf.subarray(a, b + 2));
    }
    return null;
  } finally {
    clearTimeout(timer);
    ctl.abort();
  }
}

/** During a schedule session with 'watch: true' (lunch): every 2 minutes save each session camera's AI frame and
 *  what the AI says (people, postures, talking, seated, eating, food seen) to reports/watch/<day>/, so a person (or
 *  Claude) can check afterwards what the AI got right and wrong. Frames stay on this PC and are deleted after
 *  WATCH_KEEP_DAYS days; nothing here is uploaded or given to the report AI. */
export async function watchOnce() {
  const now = rt.now();
  const watch = dataFile("watch");
  if (fs.existsSync(watch))                            // clean up old days
    for (const name of fs.readdirSync(watch)) {
      const old = path.join(watch, name);
      if (name.startsWith("20") && fs.statSync(old).isDirectory() && name < today(now - WATCH_KEEP_DAYS * 86400)) {
        for (const f of fs.readdirSync(old)) fs.unlinkSync(path.join(old, f));
        fs.rmdirSync(old);
      }
    }
  const cfg = pyOr(loadYaml(pcFile("ai_schedule.yaml")), {}) as Dict;
  const { cams } = cameras();
  for (const sess of (pyOr(cfg.sessions, []) as Dict[])) {
    if (!pyBool(sess.watch) || !sessionToday(sess, now)) continue;
    if (!(at(now, sess.from) <= now && now < at(now, sess.to))) continue;
    const day = path.join(watch, today(now));
    fs.mkdirSync(day, { recursive: true });
    for (const key of sess.cams as string[]) {
      const port = (cams[key] ?? {}).port;
      if (!pyBool(port)) continue;
      let c: Dict, tb: Dict, jpg: Buffer | null;
      try {
        c = await get(`http://127.0.0.1:${port}/api/cabin`);
        tb = await get(`http://127.0.0.1:${port}/api/tables`);
        jpg = await grabAiFrame(port);
      } catch {
        continue;                                      // debug only in the Python version
      }
      const stamp = `${fmt(now, "%H%M%S")}_${key}`;
      if (jpg) fs.writeFileSync(path.join(day, `${stamp}.jpg`), jpg);
      const row = {
        t: fmt(now, "%H:%M:%S"), cam: key, fps: c.fps ?? null, in_view: c.in_cabin ?? null,
        camera_error: c.camera_error ?? null,
        people: (pyOr(c.people, []) as Dict[]).map((p) => ({
          id: p.id ?? null, no: p.person_no ?? null, post: p.posture ?? null,
          talking: p.talking ?? null, doing: p.doing ?? null, near: p.near ?? null,
        })),
        objects: (pyOr(c.objects, {}) as Dict).current ?? null,
        tables: (pyOr(tb.tables, []) as Dict[]).map((t) => ({
          id: t.table_id ?? null, state: t.state ?? null,
          seated: (pyOr(t.seated, []) as Dict[]).filter((x) => pyBool(x.seated_now)).length,
          eating: t.eating_count ?? null, food: t.food_items ?? null, related: t.food_related ?? null,
          near: (pyOr(t.people_near, []) as Dict[]).map((q) => [q.id ?? null, q.relation ?? null, q.posture ?? null, q.at_table ?? null]),
        })),
        frame: jpg ? `${stamp}.jpg` : null,
      };
      appendText(path.join(day, "watch.jsonl"), dumps(row, { ensureAscii: false }) + "\n");
    }
  }
}

// ------------------------------------------------------------------ hourly reports (main() of the Python version)
export async function hourlyLoop() {
  while (!stopped()) {
    const due = nextReportTime(rt.now());
    await sleepS(Math.max(1, due + 10 - rt.now()));
    if (stopped()) return;
    try {
      await makeReport(due - PERIOD, due, "last hour", "schedule");
    } catch (e) {
      rt.log.warn(`scheduled report: ${errText(e)}`);
    }
  }
}

/** All loops main() started, with their Python thread names. */
export const LOOPS: [string, string, () => Promise<void>, number][] = [
  ["sampler", "sample", sampleOnce, SAMPLE_S],
  ["requests_loop", "requests", requestsOnce, 8],
  ["status_loop", "status", statusOnce, 60],
  ["dashboard_loop", "dashboard", dashboardOnce, 120],
  ["schedule_loop", "schedule", scheduleOnce, 20],
  ["watch_loop", "watch", watchOnce, WATCH_EVERY_S],
];

export const RUNNING_MSG = () =>
  `AI reports running: model ${MODEL}, sample every ${SAMPLE_S}s, hourly reports ${OFFICE[0]}:00-${OFFICE[1]}:00`;
