// The camera plan: a camera's description (AI & reports page) turned into a fixed form the system follows.
//   description -> AI fills the form (draftPlan) -> checked here (cleanPlan) -> the person confirms -> devices.settings.plan
//   -> edge app: cabin.yaml `plan:` (engine/camera_plan.py) and lunch / tea sessions (edge/src/reports/loops.ts)
//   -> Lunch page: desk cameras with a lunch window (server/cameras.ts lunchOf)
// The AI may only fill fields the cameras can act on. Everything it returns is checked: a time that does not appear in
// the person's own text is dropped and becomes a question, so a misread description never changes a camera by itself.
import "server-only";
import { createHash } from "node:crypto";
import { fail } from "./http";

export const AREAS = ["work", "meeting", "lunch", "general"] as const;
export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const MODES = ["auto", "windows", "always", "never"] as const;
export const WINDOW_NAMES = ["lunch", "tea", "snacks", "break"] as const;
export const ALERT_KINDS = ["fall", "unknown_person", "fire"] as const;
const WORK_DAYS: Day[] = ["mon", "tue", "wed", "thu", "fri", "sat"];

type Area = (typeof AREAS)[number];
type Day = (typeof DAYS)[number];
type Mode = (typeof MODES)[number];
export type PlanWindow = { name: (typeof WINDOW_NAMES)[number]; from: string; to: string; days: Day[] };
/** Things the server noticed itself (shown translated on the page): {code, name?} */
export type PlanCheck = { code: "time_not_in_text" | "no_window_for_windows"; name?: string };
export type CameraPlan = {
  v: 1;
  area: Area;
  windows: PlanWindow[];                    // meal / tea times (office-local), Mon-Sat unless the text says otherwise
  eating: Mode;                             // auto = the area type decides, as before
  drinking: Mode;
  alerts: Partial<Record<(typeof ALERT_KINDS)[number], boolean>>;   // only what the text switches on / off
  focus: string[];                          // what the reports should pay attention to here
  cannot: string[];                         // asked for, but the cameras cannot do it
  questions: string[];                      // unclear in the text: left out of the plan until the person says
  checks: PlanCheck[];
  source: string;                           // which description it was made from (notesHash)
  made: string;
  model: string;
};

/** Which description a plan was made from: a plan whose source differs is out of date. */
export const notesHash = (description: string, lookOut: string) =>
  createHash("sha256").update(`${description.trim()}\n---\n${lookOut.trim()}`).digest("hex").slice(0, 16);

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** The clock times a text mentions, as (hour mod 12, minute) pairs: "1-2 pm" -> 1:00, 2:00; "13:30" -> 1:30;
 *  "noon" -> 12:00. Gujarati digits count too. Used to check that every time in a plan comes from the text. */
export function mentionedTimes(text: string): Set<string> {
  const t = text.toLowerCase().replace(/[૦-૯]/g, (d) => String(d.charCodeAt(0) - 0x0ae6));
  const out = new Set<string>();
  const add = (h: number, m = 0) => { if (h >= 0 && h <= 24 && m >= 0 && m < 60) out.add(`${h % 12}:${m}`); };
  for (const m of t.matchAll(/(\d{1,2})\s*[:.]\s*(\d{2})/g)) add(Number(m[1]), Number(m[2]));
  for (const m of t.matchAll(/\b(\d{1,2})\s*(?:am|pm|a\.m\.|p\.m\.|o'?clock|hrs?|વાગ)/g)) add(Number(m[1]));
  for (const m of t.matchAll(/\b(\d{1,2})(?:\s*[:.]\s*\d{2})?\s*(?:-|–|—|to|till|until|થી|સુધી)\s*(\d{1,2})\b/g)) {
    add(Number(m[1])); add(Number(m[2]));
  }
  if (/\b(noon|midday)\b|બપોરે\s*12/.test(t)) add(12);
  return out;
}

/** Lengths a text mentions, in minutes: "for 15 minutes" -> 15, "1 hour" -> 60, "half an hour" -> 30. */
export function mentionedDurations(text: string): Set<number> {
  const t = text.toLowerCase().replace(/[૦-૯]/g, (d) => String(d.charCodeAt(0) - 0x0ae6));
  const out = new Set<number>();
  for (const m of t.matchAll(/(\d{1,3})\s*(?:min|mins|minutes|મિનિટ)/g)) out.add(Number(m[1]));
  for (const m of t.matchAll(/(\d{1,2})(?:\.(5))?\s*(?:hour|hours|hr|hrs|કલાક)/g)) out.add(Number(m[1]) * 60 + (m[2] ? 30 : 0));
  if (/half an hour|half hour|અડધો કલાક/.test(t)) out.add(30);
  if (/\b(an|one) hour\b|એક કલાક/.test(t)) out.add(60);
  return out;
}

const strList = (v: unknown, max = 5, len = 160) =>
  (Array.isArray(v) ? v : []).map((x) => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, len)).filter(Boolean).slice(0, max);

/** Checks a plan (from the AI, or sent back by the page) against the rules and the person's own text. */
export function cleanPlan(raw: unknown, text: string, currentArea: string, meta: { source: string; model: string }): CameraPlan {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const said = mentionedTimes(text), lengths = mentionedDurations(text);
  const inText = (hhmm: string) => said.has(`${Number(hhmm.slice(0, 2)) % 12}:${Number(hhmm.slice(3))}`);
  const checks: PlanCheck[] = [];
  const windows: PlanWindow[] = [];
  for (const w of (Array.isArray(r.windows) ? r.windows : []).slice(0, 4) as Record<string, unknown>[]) {
    const from = String(w?.from ?? ""), to = String(w?.to ?? "");
    const name = (WINDOW_NAMES as readonly string[]).includes(String(w?.name)) ? (w.name as PlanWindow["name"]) : "break";
    if (!HHMM.test(from) || !HHMM.test(to) || toMin(from) >= toMin(to) || toMin(to) - toMin(from) > 240) continue;
    // both times must be written in the text, or the start plus a length the text gives ("tea at 4:30 for 15 minutes")
    if (!inText(from) || !(inText(to) || lengths.has(toMin(to) - toMin(from)))) { checks.push({ code: "time_not_in_text", name }); continue; }
    const days = [...new Set((Array.isArray(w.days) ? w.days : []).map(String))]
      .filter((d): d is Day => (DAYS as readonly string[]).includes(d));
    const win = { name, from, to, days: days.length ? DAYS.filter((d) => days.includes(d)) : WORK_DAYS };
    if (!windows.some((x) => x.name === win.name && x.from === win.from && x.to === win.to)) windows.push(win);
  }
  const mode = (v: unknown): Mode => ((MODES as readonly string[]).includes(String(v)) ? (v as Mode) : "auto");
  let eating = mode(r.eating), drinking = mode(r.drinking);
  if (!windows.length && (eating === "windows" || drinking === "windows")) {
    checks.push({ code: "no_window_for_windows" });
    if (eating === "windows") eating = "auto";
    if (drinking === "windows") drinking = "auto";
  }
  const alerts: CameraPlan["alerts"] = {};
  const a = (r.alerts && typeof r.alerts === "object" ? r.alerts : {}) as Record<string, unknown>;
  for (const k of ALERT_KINDS) if (typeof a[k] === "boolean") alerts[k] = a[k] as boolean;
  const area = (AREAS as readonly string[]).includes(String(r.area)) ? (r.area as Area)
    : (AREAS as readonly string[]).includes(currentArea) ? (currentArea as Area) : "work";
  return { v: 1, area, windows, eating, drinking, alerts, focus: strList(r.focus), cannot: strList(r.cannot),
    questions: strList(r.questions), checks, source: meta.source, made: new Date().toISOString(), model: meta.model };
}

export const PLAN_SYSTEM = `You turn the description of one CCTV camera, written by an office manager, into a camera plan for an
office video-analytics system. Answer with ONE JSON object and nothing else:

{"area": "work" | "meeting" | "lunch" | "general",
 "windows": [{"name": "lunch" | "tea" | "snacks" | "break", "from": "HH:MM", "to": "HH:MM", "days": ["mon", ...]}],
 "eating": "auto" | "windows" | "always" | "never",
 "drinking": "auto" | "windows" | "always" | "never",
 "alerts": {"fall": true|false, "unknown_person": true|false, "fire": true|false},
 "focus": ["..."], "cannot": ["..."], "questions": ["..."]}

What the cameras can do: count people; sitting / standing / walking / lying; working at a laptop or computer; using a
phone; eating and drinking; conversations and groups; kitchen tasks (microwave, sink, fridge); falls; fire and smoke;
people who are not enrolled staff (unknown person); entry / exit visits. Anything else (emotions, stress, sound,
productivity scores, who did what, after-hours presence alerts, counting things other than these) goes into "cannot".

Rules - accuracy matters more than filling fields:
1. Use only what the text says. Never invent times, days, alerts or an area type. Leave a field out when the text
   says nothing about it ("eating": "auto", no "alerts" key, the current area).
2. area: "lunch" = a canteen, kitchen or dining area; "meeting" = meeting / conference room; "work" = desks;
   "general" = corridor, entrance, stairs, reception. Keep the current area unless the text clearly says otherwise.
3. windows: only times written in the text, as 24-hour office-local time. "lunch 1-2" or "1 to 2 pm" = 13:00-14:00;
   "tea at 4:30 for 15 minutes" = 16:30-16:45. days only if the text names them, else leave "days" out.
4. eating / drinking: "windows" when people eat (drink) here only at the times in "windows" (e.g. lunch at their desks);
   "always" for a canteen / kitchen; "never" when the text says nobody eats (drinks) here; otherwise "auto".
   Water or tea at a desk during the day is normal: do not set drinking to "windows" unless the text says so.
5. alerts: add a key only when the text asks to switch that alert on or off.
6. focus: up to 5 short points the reports should pay attention to, from the text.
7. If something important is unclear (e.g. "lunch around 1", "sometimes"), do NOT guess: ask one short question in
   "questions" and leave it out of the plan.
8. Write focus, cannot and questions in the language of the text (English or Gujarati), short and plain.`;

/** The AI's answer text -> its JSON object. */
export function parsePlanJson(content: string): unknown {
  const s = content.indexOf("{"), e = content.lastIndexOf("}");
  if (s < 0 || e <= s) fail("The AI did not return a plan. Try again.", 502);
  try { return JSON.parse(content.slice(s, e + 1)); } catch { fail("The AI's plan could not be read. Try again.", 502); }
}
