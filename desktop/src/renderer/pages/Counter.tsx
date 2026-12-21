// People counter: how many people came in and went out, per hour of a day and per day of a month (calendar), staff vs
// visitors; and the boundary editor, where the user draws the counting line(s) on a camera picture and says which side
// is inside. The camera AI counts a person when their feet cross a line (engine/cabin_monitor.py, count_cross).
import { useEffect, useRef, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { api, go, media, send, usePath, usePoll } from "@/lib/data";
import PageHeader from "@/components/ui/PageHeader";
import Segmented from "@/components/ui/Segmented";
import Stat from "@/components/ui/Stat";
import Button from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Alert, EmptyState } from "@/components/ui/Feedback";
import { useToast } from "@/components/ui/Toast";

// ------------------------------------------------------------------ texts (English / Gujarati)
const TX = {
  en: {
    title: "People counter", eyebrow: "In and out", desc: "How many people came in and went out, by hour and by day. Staff are recognised by face; everyone else counts as a visitor.",
    tabCounts: "Counts", tabLines: "Draw boundaries", allCams: "All counting cameras", today: "Today", yesterday: "Yesterday", twoDays: "2 days ago",
    cameIn: "Came in", wentOut: "Went out", insideNow: "Inside now", net: "Net (in − out)", staffIn: "Staff in", visitorsIn: "Visitors in",
    staffVisitors: "{s} staff · {v} visitors", byHour: "By hour", byHourDesc: "People who came in and went out in each hour of {d}.",
    showTable: "Show as table", showChart: "Show as chart", hour: "Hour", calendar: "Calendar", calendarDesc: "Darker days had more people coming in. Pick a day to see it.",
    staffDay: "Staff on this day", staffDayDesc: "First time in and last time out, recognised by face.", firstIn: "First in", lastOut: "Last out",
    recent: "Crossings", recentDesc: "Every count on this day, newest first.", visitor: "Visitor", in: "In", out: "Out",
    noLines: "No counting line yet", noLinesDesc: "Draw a line across a door or passage on one camera; from then on everyone who crosses it is counted.",
    drawFirst: "Draw a boundary", nothing: "Nobody crossed a line on this day.", noStaff: "No staff recognised at a line on this day.",
    aiOffWarn: "{n} is not counting: its camera AI is off. Turn AI on for it on the All cameras page (or save its boundary again).",
    pickCam: "Camera", linesOf: "Boundaries of {n}", linesHelp: "Click two points to draw a line across the door or passage, where people's feet are visible. The arrow points to the inside: people walking that way are counted as coming in.",
    addLine: "Draw a line", cancelDraw: "Cancel", clickA: "Click the first end of the line on the picture.", clickB: "Now click the other end.",
    swap: "Swap inside / outside", del: "Remove", name: "Name", save: "Save boundaries", saved: "Saved. The camera AI restarts and counts with the new lines in about half a minute.",
    turnAi: "Also turn the camera AI on (needed for counting)", noPicture: "No picture from this camera yet.", lineN: "Line {n}",
    inside: "INSIDE", outside: "OUTSIDE", drag: "Drag the ends to adjust.", maxLines: "At most 8 lines per camera.", unsaved: "Unsaved changes",
    mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun", prev: "Previous month", next: "Next month", total: "Total",
    counting: "counting", aiOff: "AI off",
  },
  gu: {
    title: "લોકોની ગણતરી", eyebrow: "અંદર અને બહાર", desc: "કેટલા લોકો અંદર આવ્યા અને બહાર ગયા, કલાક અને દિવસ પ્રમાણે. સ્ટાફ ચહેરાથી ઓળખાય છે; બાકીના મુલાકાતી ગણાય છે.",
    tabCounts: "ગણતરી", tabLines: "સીમા દોરો", allCams: "બધા ગણતરી કેમેરા", today: "આજે", yesterday: "ગઈકાલે", twoDays: "2 દિવસ પહેલાં",
    cameIn: "અંદર આવ્યા", wentOut: "બહાર ગયા", insideNow: "હાલ અંદર", net: "ચોખ્ખું (અંદર − બહાર)", staffIn: "સ્ટાફ અંદર", visitorsIn: "મુલાકાતી અંદર",
    staffVisitors: "{s} સ્ટાફ · {v} મુલાકાતી", byHour: "કલાક પ્રમાણે", byHourDesc: "{d} ના દરેક કલાકમાં અંદર આવેલા અને બહાર ગયેલા લોકો.",
    showTable: "ટેબલ તરીકે બતાવો", showChart: "ચાર્ટ તરીકે બતાવો", hour: "કલાક", calendar: "કેલેન્ડર", calendarDesc: "ઘાટા દિવસે વધુ લોકો આવ્યા. જોવા માટે દિવસ પસંદ કરો.",
    staffDay: "આ દિવસે સ્ટાફ", staffDayDesc: "પહેલી વાર અંદર અને છેલ્લી વાર બહાર, ચહેરાથી ઓળખાયેલ.", firstIn: "પહેલી વાર અંદર", lastOut: "છેલ્લી વાર બહાર",
    recent: "પસાર થયેલા", recentDesc: "આ દિવસની દરેક ગણતરી, નવી પહેલાં.", visitor: "મુલાકાતી", in: "અંદર", out: "બહાર",
    noLines: "હજી કોઈ ગણતરી રેખા નથી", noLinesDesc: "એક કેમેરા પર દરવાજા કે રસ્તા પર રેખા દોરો; પછી જે તેને પાર કરે તે ગણાશે.",
    drawFirst: "સીમા દોરો", nothing: "આ દિવસે કોઈએ રેખા પાર કરી નથી.", noStaff: "આ દિવસે રેખા પર કોઈ સ્ટાફ ઓળખાયો નથી.",
    aiOffWarn: "{n} ગણતરી કરતો નથી: તેનું કેમેરા AI બંધ છે. બધા કેમેરા પેજ પર તેના માટે AI ચાલુ કરો (અથવા તેની સીમા ફરી સાચવો).",
    pickCam: "કેમેરા", linesOf: "{n} ની સીમાઓ", linesHelp: "દરવાજા કે રસ્તા પર, જ્યાં લોકોના પગ દેખાય ત્યાં, રેખા દોરવા બે બિંદુ પર ક્લિક કરો. તીર અંદરની બાજુ બતાવે છે: તે દિશામાં જનારા અંદર આવ્યા ગણાય.",
    addLine: "રેખા દોરો", cancelDraw: "રદ કરો", clickA: "ચિત્ર પર રેખાનો પહેલો છેડો ક્લિક કરો.", clickB: "હવે બીજો છેડો ક્લિક કરો.",
    swap: "અંદર / બહાર બદલો", del: "દૂર કરો", name: "નામ", save: "સીમાઓ સાચવો", saved: "સાચવ્યું. કેમેરા AI લગભગ અડધી મિનિટમાં નવી રેખાઓ સાથે ગણતરી શરૂ કરશે.",
    turnAi: "કેમેરા AI પણ ચાલુ કરો (ગણતરી માટે જરૂરી)", noPicture: "આ કેમેરાનું હજી ચિત્ર નથી.", lineN: "રેખા {n}",
    inside: "અંદર", outside: "બહાર", drag: "ગોઠવવા માટે છેડા ખેંચો.", maxLines: "એક કેમેરા પર વધુમાં વધુ 8 રેખા.", unsaved: "ન સાચવેલા ફેરફાર",
    mon: "સોમ", tue: "મંગળ", wed: "બુધ", thu: "ગુરુ", fri: "શુક્ર", sat: "શનિ", sun: "રવિ", prev: "પાછલો મહિનો", next: "આગલો મહિનો", total: "કુલ",
    counting: "ગણતરી ચાલુ", aiOff: "AI બંધ",
  },
};
type TxKey = keyof typeof TX.en;
function useTx() {
  const { lang } = usePrefs();
  const d = TX[lang === "gu" ? "gu" : "en"];
  return (k: TxKey, v: Record<string, string | number> = {}) => Object.entries(v).reduce((s, [a, b]) => s.replace(`{${a}}`, String(b)), d[k]);
}

// ------------------------------------------------------------------ data
type HourRow = { h: number; in: number; out: number; staff_in: number; visitors_in: number; staff_out: number; visitors_out: number };
type CamLite = { id: string; name: string; lines: number; ai_on: boolean; can_ai?: boolean; ai?: boolean };
type DayData = {
  day: string; today: string; hours: HourRow[]; inside_now: number | null; counting: CamLite[]; cameras: CamLite[];
  totals: { in: number; out: number; staff_in: number; visitors_in: number; staff_out: number; visitors_out: number };
  events: { at: string; dir: "in" | "out"; name: string | null; line_name: string | null; camera: string }[];
  staff: { name: string; first_in: string | null; last_out: string | null; ins: number; outs: number }[];
};
type MonthData = { month: string; today: string; days: { day: string; in: number; out: number; staff_in: number }[] };
export type Line = { id: string; name: string; a: [number, number]; b: [number, number]; in: 1 | -1 };

const ymd = (d: Date) => d.toLocaleDateString("en-CA");
const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return ymd(d); };
const hhmm = (at: string | null) => (at ? at.slice(11, 16) : "—");
const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

// chart colours: categorical slots 1 (blue) and 2 (orange) of the validated default palette, light / dark steps
const CHART_CSS = `
.viz { --series-in: #257de0; --series-out: #f47230; }
:root[data-theme="dark"] .viz { --series-in: #338ced; --series-out: #e76624; }`;

// ------------------------------------------------------------------ page
export default function CounterPage() {
  const tx = useTx();
  const path = usePath();
  const tab = path.startsWith("/counter/lines") ? "lines" : "counts";
  return (
    <div className="viz space-y-6">
      <style>{CHART_CSS}</style>
      <PageHeader eyebrow={tx("eyebrow")} icon="door" title={tx("title")} description={tx("desc")}
        actions={<Segmented value={tab} onChange={(v) => go(v === "lines" ? "/counter/lines" : "/counter")} label={tx("title")}
          options={[{ value: "counts", label: tx("tabCounts") }, { value: "lines", label: tx("tabLines") }]} />} />
      {tab === "lines" ? <Boundaries /> : <Counts />}
    </div>
  );
}

// ------------------------------------------------------------------ counts: day picker, figures, hourly chart, calendar
function Counts() {
  const tx = useTx();
  const [day, setDay] = useState(ymd(new Date()));
  const [cam, setCam] = useState("all");
  const [month, setMonth] = useState(day.slice(0, 7));
  const [data] = usePoll<DayData>(`/api/counter?day=${day}&cam=${cam}`, 15_000);
  const [mon] = usePoll<MonthData>(`/api/counter/month?month=${month}&cam=${cam}`, 60_000);
  const today = data?.today ?? ymd(new Date());
  const pick = (d: string) => { setDay(d); setMonth(d.slice(0, 7)); };

  if (data && !data.counting.length) {
    return (
      <Card><CardBody>
        <EmptyState icon="door" title={tx("noLines")} description={tx("noLinesDesc")}
          action={<Button icon="edit" onClick={() => go("/counter/lines")}>{tx("drawFirst")}</Button>} />
      </CardBody></Card>
    );
  }
  const t = data?.totals;
  const off = (data?.counting ?? []).filter((c) => !c.ai_on && (cam === "all" || c.id === cam));
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <select className="field h-9 w-auto" value={cam} onChange={(e) => setCam(e.target.value)} aria-label={tx("pickCam")}>
          <option value="all">{tx("allCams")}</option>
          {(data?.counting ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {off.map((c) => <Alert key={c.id} tone="warn" icon="alert">{tx("aiOffWarn", { n: c.name })}</Alert>)}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label={tx("cameIn")} icon="arrowRight" tone="var(--series-in)" loading={!t} value={t?.in ?? 0}
          hint={t ? tx("staffVisitors", { s: t.staff_in, v: t.visitors_in }) : undefined} />
        <Stat label={tx("wentOut")} icon="logout" tone="var(--series-out)" loading={!t} value={t?.out ?? 0}
          hint={t ? tx("staffVisitors", { s: t.staff_out, v: t.visitors_out }) : undefined} />
        {data?.inside_now !== null && data?.inside_now !== undefined
          ? <Stat label={tx("insideNow")} icon="users" value={data.inside_now} />
          : <Stat label={tx("net")} icon="users" loading={!t} value={t ? t.in - t.out : 0} />}
        <Stat label={tx("visitorsIn")} icon="user" loading={!t} value={t?.visitors_in ?? 0} hint={t ? `${tx("staffIn")}: ${t.staff_in}` : undefined} />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <HourChart hours={data?.hours ?? null} day={day} />
        <Calendar month={month} setMonth={setMonth} data={mon} day={day} today={today} onPick={pick} />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader icon="userCheck" title={tx("staffDay")} description={tx("staffDayDesc")} count={data?.staff.length} />
          <CardBody>
            {!data?.staff.length ? <p className="text-sm text-muted">{tx("noStaff")}</p> : (
              <table className="data-table w-full text-sm">
                <thead><tr><th className="text-left">{tx("name")}</th><th className="text-left">{tx("firstIn")}</th><th className="text-left">{tx("lastOut")}</th></tr></thead>
                <tbody>{data.staff.map((s) => (
                  <tr key={s.name}><td className="font-medium">{s.name}</td><td className="num">{hhmm(s.first_in)}</td><td className="num">{hhmm(s.last_out)}</td></tr>
                ))}</tbody>
              </table>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader icon="clock" title={tx("recent")} description={tx("recentDesc")} count={data?.events.length} />
          <CardBody>
            {!data?.events.length ? <p className="text-sm text-muted">{tx("nothing")}</p> : (
              <ul className="max-h-[360px] divide-y divide-line overflow-auto">
                {data.events.map((e, i) => (
                  <li key={i} className="flex items-center gap-3 py-2 text-sm">
                    <span className="num w-12 shrink-0 text-muted">{hhmm(e.at)}</span>
                    <span className="inline-flex w-[4.5rem] shrink-0 items-center gap-1.5 font-semibold">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: e.dir === "in" ? "var(--series-in)" : "var(--series-out)" }} />
                      {e.dir === "in" ? tx("in") : tx("out")}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{e.name ?? <span className="text-muted">{tx("visitor")}</span>}</span>
                    <span className="truncate text-xs text-muted">{e.camera}{e.line_name ? ` · ${e.line_name}` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}

/** Grouped bars per hour: came in (slot 1) and went out (slot 2); hover a hour for its numbers; table view. */
function HourChart({ hours, day }: { hours: HourRow[] | null; day: string }) {
  const tx = useTx();
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const W = 960, H = 240, L = 36, B = 22, T = 10, slot = (W - L) / 24, bw = Math.min(14, slot / 2 - 3);
  const max = Math.max(4, ...(hours ?? []).flatMap((h) => [h.in, h.out]));
  const step = Math.max(1, Math.ceil(max / 4)), top = step * 4;
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const bar = (x: number, v: number) => {                       // rounded top, square base on the baseline
    if (!v) return "";
    const y0 = H - B, y1 = y(v), r = Math.min(4, (y0 - y1) / 2, bw / 2);
    return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + bw - r}Q${x + bw},${y1} ${x + bw},${y1 + r}V${y0}Z`;
  };
  const hv = hover !== null && hours ? hours[hover] : null;
  return (
    <Card>
      <CardHeader icon="chart" title={tx("byHour")} description={tx("byHourDesc", { d: day })}
        actions={<Button size="sm" variant="ghost" icon={table ? "chart" : "table"} onClick={() => setTable(!table)}>{table ? tx("showChart") : tx("showTable")}</Button>} />
      <CardBody>
        <div className="mb-3 flex items-center gap-4 text-xs text-muted" aria-hidden>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: "var(--series-in)" }} />{tx("cameIn")}</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: "var(--series-out)" }} />{tx("wentOut")}</span>
        </div>
        {table ? (
          <table className="data-table w-full text-sm">
            <thead><tr><th className="text-left">{tx("hour")}</th><th className="text-right">{tx("cameIn")}</th><th className="text-right">{tx("wentOut")}</th>
              <th className="text-right">{tx("staffIn")}</th><th className="text-right">{tx("visitorsIn")}</th></tr></thead>
            <tbody>{(hours ?? []).filter((h) => h.in || h.out).map((h) => (
              <tr key={h.h} className="num"><td>{hourLabel(h.h)}–{hourLabel((h.h + 1) % 24)}</td><td className="text-right">{h.in}</td><td className="text-right">{h.out}</td>
                <td className="text-right">{h.staff_in}</td><td className="text-right">{h.visitors_in}</td></tr>
            ))}</tbody>
          </table>
        ) : (
          <div className="relative">
            <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={tx("byHourDesc", { d: day })} onMouseLeave={() => setHover(null)}>
              {[0, 1, 2, 3, 4].map((i) => (
                <g key={i}>
                  <line x1={L} x2={W} y1={y(step * i)} y2={y(step * i)} stroke="var(--line)" strokeWidth={1} />
                  <text x={L - 6} y={y(step * i) + 4} textAnchor="end" fontSize={11} fill="var(--muted)">{step * i}</text>
                </g>
              ))}
              {(hours ?? []).map((h) => {
                const x = L + h.h * slot, c = x + slot / 2;
                return (
                  <g key={h.h}>
                    {hover === h.h && <rect x={x + 1} y={T} width={slot - 2} height={H - T - B} rx={6} fill="var(--tint)" />}
                    <path d={bar(c - bw - 1, h.in)} fill="var(--series-in)" />
                    <path d={bar(c + 1, h.out)} fill="var(--series-out)" />
                    {h.h % 3 === 0 && <text x={c} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--muted)">{hourLabel(h.h)}</text>}
                    <rect x={x} y={0} width={slot} height={H} fill="transparent" onMouseEnter={() => setHover(h.h)} />
                  </g>
                );
              })}
            </svg>
            {hv && (
              <div className="pointer-events-none absolute top-0 z-10 min-w-[150px] rounded-lg border border-line bg-panel px-3 py-2 text-xs shadow-lg"
                style={{ left: `clamp(0px, calc(${((L + (hv.h + 0.5) * slot) / W) * 100}% - 75px), calc(100% - 150px))` }}>
                <p className="mb-1 font-semibold">{hourLabel(hv.h)}–{hourLabel((hv.h + 1) % 24)}</p>
                <p className="flex justify-between gap-3"><span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: "var(--series-in)" }} />{tx("cameIn")}</span><span className="num font-semibold">{hv.in}</span></p>
                <p className="flex justify-between gap-3"><span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: "var(--series-out)" }} />{tx("wentOut")}</span><span className="num font-semibold">{hv.out}</span></p>
                <p className="mt-1 text-muted">{tx("in")}: {tx("staffVisitors", { s: hv.staff_in, v: hv.visitors_in })}</p>
                <p className="text-muted">{tx("out")}: {tx("staffVisitors", { s: hv.staff_out, v: hv.visitors_out })}</p>
              </div>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** Month calendar: each day shaded by how many people came in (one hue, light to dark); click a day to open it. */
function Calendar({ month, setMonth, data, day, today, onPick }: {
  month: string; setMonth: (m: string) => void; data: MonthData | null; day: string; today: string; onPick: (d: string) => void;
}) {
  const tx = useTx();
  const { lang } = usePrefs();
  const first = new Date(`${month}-01T12:00:00`);
  const daysIn = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7;                                  // weeks start on Monday
  const by = new Map((data?.month === month ? data.days : []).map((d) => [d.day, d]));
  const max = Math.max(1, ...[...by.values()].map((d) => d.in));
  const total = [...by.values()].reduce((a, d) => a + d.in, 0);
  const shift = (n: number) => { const d = new Date(first); d.setMonth(d.getMonth() + n); setMonth(ymd(d).slice(0, 7)); };
  const title = first.toLocaleDateString(lang === "gu" ? "gu-IN" : "en-IN", { month: "long", year: "numeric" });
  return (
    <Card>
      <CardHeader icon="calendar" title={tx("calendar")} description={tx("calendarDesc")} />
      <CardBody>
        <div className="mb-3 flex items-center justify-between">
          <Button size="sm" variant="ghost" onClick={() => shift(-1)} aria-label={tx("prev")}>‹</Button>
          <div className="text-center"><p className="font-semibold">{title}</p><p className="text-xs text-muted">{tx("total")}: <span className="num">{total}</span> {tx("cameIn").toLowerCase()}</p></div>
          <Button size="sm" variant="ghost" onClick={() => shift(1)} disabled={month >= today.slice(0, 7)} aria-label={tx("next")}>›</Button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-muted">
          {(["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const).map((k) => <div key={k} className="py-1">{tx(k)}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: lead }, (_, i) => <div key={`e${i}`} />)}
          {Array.from({ length: daysIn }, (_, i) => {
            const d = `${month}-${String(i + 1).padStart(2, "0")}`, r = by.get(d), n = r?.in ?? 0, future = d > today;
            const bg = n ? `color-mix(in srgb, var(--series-in) ${Math.round(12 + 48 * (n / max))}%, var(--panel))` : "var(--subtle)";
            return (
              <button key={d} type="button" disabled={future} onClick={() => onPick(d)} title={r ? `${d}: ${r.in} ${tx("in")} · ${r.out} ${tx("out")}` : d}
                className={`flex aspect-square flex-col items-center justify-center rounded-lg text-xs transition-shadow disabled:opacity-35 ${d === day ? "ring-2 ring-accent" : "hover:ring-1 hover:ring-line-strong"} ${d === today ? "font-bold" : ""}`}
                style={{ background: bg }}>
                <span>{i + 1}</span>
                <span className="num text-[10px] leading-none text-muted">{n || ""}</span>
              </button>
            );
          })}
        </div>
      </CardBody>
    </Card>
  );
}

// ------------------------------------------------------------------ boundaries: draw counting lines on a camera picture
function Boundaries() {
  const tx = useTx();
  const toast = useToast();
  const [data] = usePoll<DayData>("/api/counter", 30_000);
  const cams = (data?.cameras ?? []).filter((c) => c.can_ai);
  const [camId, setCamId] = useState<string | null>(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("cam"));
  const id = camId ?? cams[0]?.id ?? null;
  const [info, setInfo] = useState<{ name: string; ai_on: boolean; ai: boolean } | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [dirty, setDirty] = useState(false);
  const [draw, setDraw] = useState<null | { a?: [number, number] }>(null);
  const [turnAi, setTurnAi] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef<{ i: number; end: "a" | "b" } | null>(null);

  useEffect(() => {
    if (!id) return;
    setSize(null); setDraw(null); setDirty(false);
    api<{ name: string; lines: Line[]; ai_on: boolean; ai: boolean }>(`/api/counter/lines/${id}`).then((r) => {
      if (r) { setLines(r.lines); setInfo({ name: r.name, ai_on: r.ai_on, ai: r.ai }); }
    });
  }, [id]);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 4000); return () => clearInterval(t); }, []);

  const src = id && info ? (info.ai ? media(`/ai/${id}/frame.jpg?t=${tick}`) : media(`/snap/${id}.jpg?t=${tick}`)) : null;
  const W = size?.w ?? 16, H = size?.h ?? 9;
  const at = (e: React.PointerEvent): [number, number] => {
    const r = svg.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const change = (l: Line[]) => { setLines(l); setDirty(true); };
  const onDown = (e: React.PointerEvent) => {
    if (!draw) return;
    const p = at(e);
    if (!draw.a) { setDraw({ a: p }); return; }
    if (Math.hypot((p[0] - draw.a[0]) * W, (p[1] - draw.a[1]) * H) < 12) return;    // too short
    const n = lines.length + 1;
    change([...lines, { id: `l${Date.now().toString(36)}`, name: tx("lineN", { n }), a: draw.a, b: p, in: 1 }]);
    setDraw(null);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = dragging.current;
    if (!d) return;
    const p = at(e);
    change(lines.map((l, i) => (i === d.i ? { ...l, [d.end]: p } : l)));
  };
  const save = async () => {
    if (!id) return;
    setBusy(true);
    const r = await send("PUT", `/api/counter/lines/${id}`, { lines, ai: turnAi && !info?.ai_on });
    setBusy(false);
    if (r.ok) { setDirty(false); toast("success", tx("saved")); if (turnAi) setInfo((x) => (x ? { ...x, ai_on: true } : x)); }
    else toast("error", r.data.error ?? "Error");
  };

  if (data && !cams.length) return <Card><CardBody><EmptyState icon="camera" title={tx("noPicture")} /></CardBody></Card>;
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[260px_minmax(0,1fr)]">
      <Card className="self-start">
        <CardHeader icon="camera" title={tx("pickCam")} />
        <div className="max-h-[560px] overflow-auto p-2">
          {cams.map((c) => (
            <button key={c.id} type="button" onClick={() => { if (!dirty || confirm(tx("unsaved"))) setCamId(c.id); }}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm ${c.id === id ? "bg-tint text-accent" : "hover:bg-subtle"}`}>
              <span className="truncate font-medium">{c.name}</span>
              {c.lines > 0 && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${c.ai_on ? "bg-good/10 text-good" : "bg-warn/10 text-warn"}`}>
                {c.lines} · {c.ai_on ? tx("counting") : tx("aiOff")}</span>}
            </button>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader icon="door" title={tx("linesOf", { n: info?.name ?? "" })} description={tx("linesHelp")}
          actions={draw
            ? <Button size="sm" variant="outline" icon="x" onClick={() => setDraw(null)}>{tx("cancelDraw")}</Button>
            : <Button size="sm" variant="secondary" icon="plus" disabled={lines.length >= 8} onClick={() => setDraw({})}>{tx("addLine")}</Button>} />
        <CardBody className="space-y-4">
          {draw && <Alert tone="info" icon="info">{draw.a ? tx("clickB") : tx("clickA")}</Alert>}
          <div className="relative overflow-hidden rounded-xl bg-black ring-1 ring-line">
            {src ? <img src={src} alt={info?.name ?? ""} className="block h-auto w-full select-none" draggable={false}
              onLoad={(e) => { const i = e.currentTarget; if (!size || size.w !== i.naturalWidth) setSize({ w: i.naturalWidth, h: i.naturalHeight }); }} /> : null}
            {!size && <div className="grid aspect-video place-items-center text-sm text-white/70">{tx("noPicture")}</div>}
            {size && (
              <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className={`absolute inset-0 h-full w-full touch-none ${draw ? "cursor-crosshair" : ""}`}
                onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => { dragging.current = null; }} onPointerLeave={() => { dragging.current = null; }}>
                {lines.map((l, i) => <LineMark key={l.id} l={l} W={W} H={H} n={i + 1} tx={tx}
                  onGrab={(end) => (e) => { if (draw) return; e.stopPropagation(); dragging.current = { i, end }; (e.target as Element).setPointerCapture?.(e.pointerId); }} />)}
                {draw?.a && <circle cx={draw.a[0] * W} cy={draw.a[1] * H} r={Math.max(W, H) / 120} fill="#facc15" stroke="#000" strokeWidth={Math.max(W, H) / 600} />}
              </svg>
            )}
          </div>
          {lines.length > 0 && <p className="text-xs text-muted">{tx("drag")}</p>}

          <div className="space-y-2">
            {lines.map((l, i) => (
              <div key={l.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-subtle/60 px-3 py-2 ring-1 ring-line">
                <span className="grid h-6 w-6 place-items-center rounded-full bg-[#facc15] text-xs font-bold text-black">{i + 1}</span>
                <input className="field h-9 w-48" value={l.name} aria-label={tx("name")} maxLength={40}
                  onChange={(e) => change(lines.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <Button size="sm" variant="outline" icon="refresh" onClick={() => change(lines.map((x, j) => (j === i ? { ...x, in: (x.in === 1 ? -1 : 1) as 1 | -1 } : x)))}>{tx("swap")}</Button>
                <Button size="sm" variant="ghost" icon="trash" onClick={() => change(lines.filter((_, j) => j !== i))}>{tx("del")}</Button>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            {info && !info.ai_on ? (
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={turnAi} onChange={(e) => setTurnAi(e.target.checked)} />{tx("turnAi")}</label>
            ) : <span className="text-xs text-muted">{dirty ? tx("unsaved") : ""}</span>}
            <Button icon="check" loading={busy} disabled={!id || (!dirty && !(info && !info.ai_on && turnAi))} onClick={save}>{tx("save")}</Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

/** One counting line on the picture: the line, its number, draggable ends, and an arrow + INSIDE / OUTSIDE labels. */
export function LineMark({ l, W, H, n, tx, onGrab }: {
  l: Line; W: number; H: number; n: number; tx: (k: "inside" | "outside") => string;
  onGrab?: (end: "a" | "b") => (e: React.PointerEvent) => void;           // absent: view only (Camera selection page)
}) {
  const u = Math.max(W, H) / 100;                                      // drawing unit, ~1% of the picture
  const ax = l.a[0] * W, ay = l.a[1] * H, bx = l.b[0] * W, by = l.b[1] * H;
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
  // side +1 is (-dy, dx) (same sign test as the engine's line_side); l.in says which side is inside
  const nx = (-dy / len) * l.in, ny = (dx / len) * l.in, mx = (ax + bx) / 2, my = (ay + by) / 2;
  const tip = [mx + nx * 6 * u, my + ny * 6 * u], back = [mx - nx * 1.5 * u, my - ny * 1.5 * u];
  const head = (s: number) => `${tip[0] - nx * 2 * u + s * ny * 1.4 * u},${tip[1] - ny * 2 * u - s * nx * 1.4 * u}`;
  const label = (x: number, y: number, t: string, fill: string) => (
    <g>
      <rect x={x - t.length * 0.55 * u - 0.8 * u} y={y - 1.5 * u} width={t.length * 1.1 * u + 1.6 * u} height={3 * u} rx={0.8 * u} fill="rgba(0,0,0,.65)" />
      <text x={x} y={y + 0.75 * u} textAnchor="middle" fontSize={2 * u} fontWeight={700} fill={fill}>{t}</text>
    </g>
  );
  return (
    <g>
      <line x1={ax} y1={ay} x2={bx} y2={by} stroke="#000" strokeOpacity={0.5} strokeWidth={1.1 * u} strokeLinecap="round" />
      <line x1={ax} y1={ay} x2={bx} y2={by} stroke="#facc15" strokeWidth={0.6 * u} strokeLinecap="round" />
      <line x1={back[0]} y1={back[1]} x2={tip[0]} y2={tip[1]} stroke="#22c55e" strokeWidth={0.6 * u} strokeLinecap="round" />
      <polygon points={`${tip[0]},${tip[1]} ${head(1)} ${head(-1)}`} fill="#22c55e" />
      {label(mx + nx * 10 * u, my + ny * 10 * u, tx("inside"), "#4ade80")}
      {label(mx - nx * 6 * u, my - ny * 6 * u, tx("outside"), "#fca5a5")}
      <circle cx={ax} cy={ay} r={1.6 * u} fill="#facc15" stroke="#000" strokeWidth={0.3 * u} className={onGrab ? "cursor-grab" : ""} onPointerDown={onGrab?.("a")} />
      <circle cx={bx} cy={by} r={1.6 * u} fill="#facc15" stroke="#000" strokeWidth={0.3 * u} className={onGrab ? "cursor-grab" : ""} onPointerDown={onGrab?.("b")} />
      <circle cx={ax + dx * 0.15} cy={ay + dy * 0.15} r={1.5 * u} fill="#000" />
      <text x={ax + dx * 0.15} y={ay + dy * 0.15 + 0.7 * u} textAnchor="middle" fontSize={2 * u} fontWeight={700} fill="#facc15">{n}</text>
    </g>
  );
}
