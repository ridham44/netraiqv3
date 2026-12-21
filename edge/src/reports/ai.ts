// The AI calls (OpenRouter): the report, "Ask the AI" questions from the website, and the Gujarati version.
// Port of ask_ai / chat / answer_question / to_gujarati / translate_report in the original ai_reports.py.
import { ENV } from "../common/paths";
import { errText } from "../common/log";
import { fmt, isoIst, istDayStart } from "../common/time";
import { ASK_GU, ASK_SYSTEM, CONFERENCE_SYSTEM, GU_SYSTEM, LUNCH_SYSTEM, RULE_PERSON, RULE_TEAM, SYSTEM } from "./prompts";
import { cmp, dumps, pyBool, pyDumps, pyOr, pyRstrip, pyStr, pyStrip } from "./py";
import { httpJson, modelNow, rt, translateModelNow } from "./runtime";
import { aiViaServer, postUsage } from "../common/server";
import { areaOf } from "../gateway/cameras";
import { Dict, loadSamples } from "./samples";
import { aggregate, officeMap, personTable } from "./stats";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

/** An AI call, the JSON answer. Normally through the website (it holds the OpenRouter key and logs the cost); only a
 *  device with its own OPENROUTER_API_KEY in edge/.env, and a website without one, calls OpenRouter itself (180 s) and
 *  sends the usage and cost to the cost log (kind = report, lunch, conference, ask, translate). */
async function openrouter(body: Dict, kind = "other"): Promise<Dict> {
  if (rt.gw?.cfg?.company?.ai?.via_server || !ENV.OPENROUTER_API_KEY) return aiViaServer(kind, body);
  const res = await httpJson(OPENROUTER_URL, 180_000, {
    method: "POST", body: JSON.stringify(body),
    headers: { Authorization: "Bearer " + ENV.OPENROUTER_API_KEY, "Content-Type": "application/json", "X-Title": "Team behaviour reports" },
  });
  const u = (pyOr(res.usage, {}) as Dict);
  postUsage({ kind, model: String(res.model ?? body.model ?? ""), tokens_in: u.prompt_tokens ?? null, tokens_out: u.completion_tokens ?? null,
    cost_usd: typeof u.cost === "number" ? u.cost : null }).catch((e) => rt.log.warn(`AI cost log not sent: ${errText(e, 80)}`));
  return res;
}

/** The finished system prompt for a kind from the website (the company's own or the default, with the platform
 *  rules), or the built-in one when the server sends none. */
function systemFor(kind: "report" | "lunch" | "conference" | "ask", builtin: string): string {
  return rt.gw?.cfg?.company?.ai?.system?.[kind] || builtin;
}

/** The cap on an answer's length: large, the prompt decides the length (only tokens written are billed). */
const BIG = 16_000;

/** The cap for a kind as the server sends it, or the built-in one. */
function maxTokensFor(kind: "report" | "lunch" | "conference" | "ask", builtin: number): number {
  const n = rt.gw?.cfg?.company?.ai?.max_tokens?.[kind];
  return typeof n === "number" && n > 0 ? n : builtin;
}

/** Room for the Gujarati version of a report: Gujarati takes about 3 times the tokens of the English text. */
function translateTokens(): number {
  const longest = Math.max(maxTokensFor("report", BIG), maxTokensFor("lunch", BIG), maxTokensFor("conference", BIG));
  return Math.min(32_000, Math.max(8000, longest * 2));
}

/** What the AI is told about the organisation: its description, goals, look-out notes and what each camera sees
 *  (AI & reports page on the website); the site's office_map.yaml when none of that is filled in. */
export function orgContext(): string {
  const cfg = rt.gw?.cfg, ai = cfg?.company?.ai, cams = rt.gw?.cams ?? [];
  const noted = cams.filter((c) => c.settings?.description || c.settings?.look_out_for);
  if (!ai?.description && !ai?.goals && !ai?.look_out_for && !noted.length) return officeMap();
  return dumps({
    organisation: cfg?.company?.name, description: ai?.description || undefined,
    behaviour_goals: ai?.goals || undefined, look_out_for: ai?.look_out_for || undefined,
    cameras: cams.map((c) => ({ key: c.key, name: c.name, area: areaOf(c), sees: c.settings?.description || undefined,
      look_out_for: c.settings?.look_out_for || undefined })),
    ai_cameras_now: cams.filter((c) => c.ai_on).map((c) => c.key),
  }, { indent: 1 });
}

/** The request ask_ai sends (system prompt by kind, the user prompt with the numbers), without sending it. */
export function askAiRequest(stats: Dict, t0: number, t1: number, kind: string, dayStats: Dict | null,
  override?: { system: string; max_tokens: number }): Dict {
  const window = `${fmt(t0, "%d %b %Y %H:%M")} to ${fmt(t1, "%H:%M")} IST`;
  const user = (`Report period: ${window} (${kind}).\n`
    + "Activity categories come from pose + objects near each person: 'computer work' = at a laptop/keyboard, "
    + "'no task detected' = present but no recognisable activity. A room listed with several 'cameras' is ONE "
    + "room seen from several angles: its people counts already take the larger view, never the sum.\n"
    + (orgContext() ? "Organisation context (what the organisation is, its behaviour goals, what to look out for and what "
      + `each camera faces; use it to interpret the numbers):\n${orgContext()}\n` : "") + "\n"
    + `Numbers per room for this period:\n${dumps(stats, { indent: 1 })}\n\n`
    + (pyBool(dayStats) ? `For context, the day so far (same format, without timeline):\n${dumps(dayStats, { indent: 1 })}\n` : ""));
  return {
    model: modelNow(), temperature: 0.3,
    max_tokens: kind === "lunch" ? maxTokensFor("lunch", BIG) : kind === "conference" ? maxTokensFor("conference", BIG) : maxTokensFor("report", BIG),
    usage: { include: true },
    ...(override ? { max_tokens: override.max_tokens } : {}),
    messages: [{ role: "system", content: override ? override.system : kind === "lunch" ? systemFor("lunch", LUNCH_SYSTEM)
      : kind === "conference" ? systemFor("conference", CONFERENCE_SYSTEM) : systemFor("report", SYSTEM) },
      { role: "user", content: user }],
  };
}

/** Title / summary / markdown out of the AI's answer ("TITLE: ...", "SUMMARY: ..." lines, then the report). */
export function parseReport(res: Dict): Dict {
  const text = pyStrip(res.choices[0].message.content);
  // Python re.M: ^ after "\n" only, $ before "\n" only, . anything but "\n"
  const title = /(?<![^\n])TITLE:\s*([^\n]+)(?![^\n])/.exec(text);
  const summ = /(?<![^\n])SUMMARY:\s*([^\n]+)(?![^\n])/.exec(text);
  const bodyMd = pyStrip(text.replace(/(?<![^\n])(TITLE|SUMMARY):[^\n]*\n?/g, ""));
  const u = pyOr(res.usage, {}) as Dict;
  return {
    title: title ? pyStrip(title[1]) : "Team behaviour report",
    summary: summ ? pyStrip(summ[1]) : "", markdown: bodyMd, model: "model" in res ? res.model : modelNow(),
    tokens_in: u.prompt_tokens ?? null, tokens_out: u.completion_tokens ?? null, cost_usd: u.cost ?? null,
  };
}

/** A preview of a prompt being edited on the website: the same request as a report, with that prompt and length. */
export async function previewAi(stats: Dict, t0: number, t1: number, kind: string, system: string, maxTokens: number): Promise<Dict> {
  return parseReport(await openrouter(askAiRequest(stats, t0, t1, kind, null, { system, max_tokens: maxTokens }), "other"));
}

/** A preview of an edited "Ask the AI" prompt: answers one sample question with today's data. */
export async function previewAsk(system: string, maxTokens: number, question: string): Promise<[string, unknown]> {
  const now = rt.now(), day0 = istDayStart(now), samples = loadSamples(day0, now);
  const ctx: Dict = { now: fmt(now, "%d %b %Y %H:%M IST"), organisation: orgContext() || "not available",
    today_by_room: samples.length ? aggregate(samples, day0, now) : "no camera data today" };
  return chat(system.replace("{person_rule}", RULE_TEAM), `Data:\n${dumps(ctx)}\n\nQuestion: ${question}`, maxTokens, 0.2, "other");
}

export async function askAi(stats: Dict, t0: number, t1: number, kind: string, dayStats: Dict | null): Promise<Dict> {
  return parseReport(await openrouter(askAiRequest(stats, t0, t1, kind, dayStats), kind === "lunch" || kind === "conference" ? kind : "report"));
}

export async function chat(system: string, user: string, maxTokens = 1600, temperature = 0.2, kind = "other",
  model = modelNow()): Promise<[string, unknown]> {
  const res = await openrouter({
    model, temperature, max_tokens: maxTokens, usage: { include: true },
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
  }, kind);
  return [pyStrip(res.choices[0].message.content), (pyOr(res.usage, {}) as Dict).cost ?? null];
}

// ------------------------------------------------------------------ "Ask the AI" (questions from the website)
// Per-person-number answers (Person 77 in Development: minutes on phone, laptop...) are OFF unless
// ASK_PER_PERSON=1 in .env: the study's privacy rules say no individual scores or rankings, and the person
// numbers are pseudonymous, reset daily, and not always reliable (one real person can get several numbers).
export async function answerQuestion(req: Dict): Promise<void> {
  const q = [...pyStrip(pyStr(pyOr(req.question, "")))].slice(0, 500).join("");
  const qid = pyStr(pyOr(req.id, Math.trunc(rt.now() * 1000)));
  if (!/^[\p{L}\p{N}_-]{6,40}$/u.test(qid) || !q) return;
  const now = rt.now();
  const day0 = istDayStart(rt.now());
  const samples = loadSamples(day0, now);
  const ctx: Dict = {
    now: fmt(rt.now(), "%d %b %Y %H:%M IST"),
    organisation: orgContext() || "not available",
    today_by_room: samples.length ? aggregate(samples, day0, now) : "no camera data today",
    previous_days: Object.fromEntries(Object.entries(pyOr(await rt.getJson("days.json", {}), {}) as Dict)
      .sort((a, b) => cmp(a[0], b[0])).slice(-7)),
    recent_reports: (pyOr(await rt.getJson("index.json", []), []) as Dict[]).slice(0, 6)
      .map((m) => Object.fromEntries(["from", "to", "title", "summary"].map((k) => [k, m[k] ?? null]))),
  };
  if (rt.perPerson && samples.length) ctx.per_person_today = personTable(samples);
  let system = systemFor("ask", ASK_SYSTEM).replace("{person_rule}", rt.perPerson ? RULE_PERSON : RULE_TEAM);
  const rec: Dict = { id: qid, question: q, asked_at: isoIst(rt.now()), per_person: rt.perPerson };
  try {
    if (req.lang === "gu") system += ASK_GU;
    const [answer, cost] = await chat(system, `Data:\n${dumps(ctx)}\n\nQuestion: ${q}`, maxTokensFor("ask", BIG), 0.2, "ask");
    Object.assign(rec, { status: "ok", answer, model: modelNow(), cost_usd: cost, lang: pyOr(req.lang, "en") });
  } catch (e) {
    Object.assign(rec, { status: "failed", answer: `The AI service did not answer (${errText(e, 120)}). Please try again.` });
  }
  rec.answered_at = isoIst(rt.now());
  const qa = (pyOr(await rt.getJson("qa.json", []), []) as Dict[]).filter((x) => x.id !== qid);
  await rt.putJson("qa.json", [rec, ...qa].slice(0, 100));
  rt.log.info(`answered question ${qid} (${rec.status})`);
}

// ------------------------------------------------------------------ Gujarati version of a report
const DATA_SECTION = "## Data: people, food and timeline";

/** Gujarati version of a report (title, summary, markdown), or null. */
export async function toGujarati(rep: Dict): Promise<Dict | null> {
  const src: Dict = {};
  for (const k of ["title", "summary", "markdown"]) src[k] = pyOr(rep[k], "");
  // the long data tables (numbers / times) do not fit in one translated answer: they stay as they are
  const md = src.markdown as string;
  const i = md.indexOf(DATA_SECTION);
  const sep = i >= 0 ? DATA_SECTION : "", data = i >= 0 ? md.slice(i + DATA_SECTION.length) : "";
  if (i >= 0) src.markdown = md.slice(0, i);
  const [text, cost] = await chat(GU_SYSTEM, pyDumps(src, { ensureAscii: false }), translateTokens(), 0.2, "translate", translateModelNow());
  const m = /\{[\s\S]*\}/.exec(text);
  const out = m ? JSON.parse(m[0]) : null;
  if (pyBool(out) && typeof out === "object" && !Array.isArray(out) && Object.keys(src).every((k) => k in out)) {
    out.markdown = pyRstrip(out.markdown) + (sep ? "\n\n" + sep + data : "");
    return { title: out.title, summary: out.summary, markdown: out.markdown, cost_usd: cost };
  }
  return null;
}

export async function translateReport(rid: string): Promise<void> {
  if (rt.gw?.cfg?.company?.ai?.gujarati === "off") return;      // turned off in the super-admin panel
  const rep = await rt.getJson(`reports/${rid}.json`);
  if (!pyBool(rep) || pyBool(rep.gu) || rep.status !== "ok") return;
  rep.gu = await toGujarati(rep);
  await rt.putJson(`reports/${rid}.json`, rep);
  const idx = pyOr(await rt.getJson("index.json", []), []) as Dict[];
  for (const x of idx)
    if (x.id === rid && pyBool(rep.gu)) { x.title_gu = rep.gu.title; x.summary_gu = rep.gu.summary; }
  await rt.putJson("index.json", idx);
  rt.log.info(`report ${rid} translated to Gujarati`);
}
