import type { Context } from "./context.ts";
import { dayOf, fail, isDay, msOf, timeOf } from "./util.ts";

/** Pure report rules: entries in, visits and sums out. Same results as the first WorkPass, except that a visit without a seen exit no longer counts as 0 minutes in the averages. */
export interface Entry { at: string; day: string; dir: "in" | "out"; dept_id: string; who: string | null; name: string | null }
export interface Visit { dept_id: string; day: string; in: string | null; out: string | null; how: string; dept: string; minutes: number | null }
type Names = Record<string, string>;
const GONE = "(deleted department)", hour = (at: string) => Number(at.slice(11, 13));
const mean = (a: number[]) => (a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null);
const busiest = (h: number[]) => (h.some(Boolean) ? h.indexOf(Math.max(...h)) : null);
const earlier = (a: string | null, b: string | null) => (!a || (b && b < a) ? b : a), later = (a: string | null, b: string | null) => (!a || (b && b > a) ? b : a);

/** One person's entries, in order of time, as visits. A missing exit is never guessed as a time spent. */
export function visits(list: Entry[], depts: Names, now: Date): Visit[] {
  const out: Visit[] = [], today = dayOf(now);
  let open: { dept_id: string; day: string; in: string; last: string } | null = null;
  const put = (v: Omit<Visit, "dept" | "minutes">) => out.push({ ...v, dept: depts[v.dept_id] ?? GONE,
    minutes: v.in ? Math.round(((v.out ? msOf(v.out) : now.getTime()) - msOf(v.in)) / 60_000) : null });
  const close = (at: string | null, how: string) => { const o = open!; put({ dept_id: o.dept_id, day: o.day, in: o.in, out: at, how }); open = null; };
  const other = (id: string) => depts[id] ?? "another department";
  for (const e of list) {
    if (open && open.day !== e.day) close(open.last, "still inside at day end");
    if (e.dir === "in") {
      if (open && open.dept_id !== e.dept_id) close(e.at, `auto-exit: seen entering ${other(e.dept_id)}`);
      else if (open) {
        if (msOf(e.at) - msOf(open.last) < 120_000) { open.last = e.at; continue; }     // counted twice at the door
        close(open.last, "exit not seen");
      }
      open = { dept_id: e.dept_id, day: e.day, in: e.at, last: e.at };
    } else if (open && open.dept_id === e.dept_id) close(e.at, "left");
    else {
      if (open) close(e.at, `auto-exit: seen leaving ${other(e.dept_id)}`);
      put({ dept_id: e.dept_id, day: e.day, in: null, out: e.at, how: "entry not seen" });
    }
  }
  if (open) { if (open.day === today) close(null, "inside now"); else close(open.last, "still inside at day end"); }
  return out;
}

/** Left, or seen at another department: only then is the time spent known. */
const timedVisit = (v: Visit) => !!(v.in && v.out && (v.how === "left" || v.how.startsWith("auto-exit")));
const sawExit = (v: Visit) => v.out && (v.how === "left" || v.how === "entry not seen");
/** Averages over the days a person came. */
export function dayStats(vs: Visit[]) {
  const days = [...Map.groupBy(vs, (v) => v.day).values()].map((d) => {
    const timed = d.filter(timedVisit);
    return { in: d.reduce<string | null>((a, v) => earlier(a, v.in), null), out: d.some((v) => v.how === "inside now") ? null : d.reduce<string | null>((a, v) => (sawExit(v) ? later(a, v.out) : a), null),
      min: timed.length ? timed.reduce((a, v) => a + v.minutes!, 0) : null };
  });
  const minute = (at: string) => hour(at) * 60 + Number(at.slice(14, 16)), clock = (m: number | null) => (m === null ? null : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  const ins = days.flatMap((d) => d.in ?? []), outs = days.flatMap((d) => d.out ?? []), mins = days.flatMap((d) => d.min ?? []);
  return { days: days.length, in: clock(mean(ins.map(minute))), in_days: ins.length, out: clock(mean(outs.map(minute))), out_days: outs.length, min: mean(mins), min_days: mins.length };
}
function byDay(ev: Entry[], from: string, to: string) {
  const m = new Map<string, { in: number; out: number }>(), D = 86_400_000, list = [];
  for (const e of ev) { const d = m.get(e.day) ?? { in: 0, out: 0 }; d[e.dir]++; m.set(e.day, d); }
  let a = from, z = to;
  if ((Date.parse(to) - Date.parse(from)) / D > 31) { const k = [...m.keys()].sort(); if (!k.length) return []; a = k[0]; z = k.at(-1)!; }
  for (let t = Date.parse(a); t <= Date.parse(z); t += D) { const day = new Date(t).toISOString().slice(0, 10); list.push({ day, ...(m.get(day) ?? { in: 0, out: 0 }) }); }
  return list;
}
const people = (ev: Entry[]) => Map.groupBy(ev.filter((e) => e.who), (e) => e.who!);

export function overview(ev: Entry[], depts: Names, now: Date) {
  const rows = new Map<string, { dept_id: string; dept: string; visits: number; people: Set<string>; unknown: number; minutes: number; timed: number; hours: number[]; inside: number }>();
  const row = (id: string) => { let r = rows.get(id); if (!r) rows.set(id, (r = { dept_id: id, dept: depts[id] ?? GONE, visits: 0, people: new Set(), unknown: 0, minutes: 0, timed: 0, hours: Array(24).fill(0), inside: 0 })); return r; };
  Object.keys(depts).forEach(row);
  for (const e of ev) if (e.dir === "in") { const r = row(e.dept_id); r.hours[hour(e.at)]++; if (!e.who) { r.unknown++; r.visits++; } }
  const known = people(ev);
  for (const [who, list] of known) for (const v of visits(list, depts, now)) {
    const r = row(v.dept_id);
    r.visits++; r.people.add(who);
    if (timedVisit(v)) { r.minutes += v.minutes!; r.timed++; }
    if (v.how === "inside now") r.inside++;
  }
  const departments = [...rows.values()].map(({ timed, people: p, ...r }) => ({ ...r, people: p.size, avg: timed ? Math.round(r.minutes / timed) : null, busiest: busiest(r.hours) })).sort((a, b) => b.visits - a.visits);
  const sum = (k: "visits" | "unknown") => departments.reduce((a, d) => a + d[k], 0);
  return { departments, totals: { visits: sum("visits"), people: known.size, unknown: sum("unknown") } };
}

export function department(all: Entry[], depts: Names, dept: string, from: string, to: string, now: Date) {
  const ev = all.filter((e) => e.dept_id === dept), hours = Array(24).fill(0) as number[], hours_out = Array(24).fill(0) as number[];
  for (const e of ev) (e.dir === "in" ? hours : hours_out)[hour(e.at)]++;
  const unknown = ev.filter((e) => e.dir === "in" && !e.who).length, rows = [], inside: { who: string; name: string; in: string; minutes: number }[] = [];
  let count = unknown, minutes = 0, timed = 0;
  for (const [who, list] of people(all)) {                // all departments: being seen elsewhere ends a visit here
    const vs = visits(list, depts, now).filter((v) => v.dept_id === dept), name = list.at(-1)!.name!;
    if (!vs.length) continue;
    const done = vs.filter(timedVisit), min = done.reduce((a, v) => a + v.minutes!, 0);
    count += vs.length; minutes += min; timed += done.length;
    for (const v of vs) if (v.how === "inside now") inside.push({ who, name, in: v.in!, minutes: v.minutes! });
    rows.push({ who, name, visits: vs.length, minutes: min, first_in: vs.reduce<string | null>((a, v) => earlier(a, v.in), null),
      last_out: vs.reduce<string | null>((a, v) => (sawExit(v) ? later(a, v.out) : a), null), avg: from === to ? null : dayStats(vs) });
  }
  return { dept_id: dept, dept: depts[dept], visits: count, unknown, minutes, avg: timed ? Math.round(minutes / timed) : null, busiest: busiest(hours), hours, hours_out,
    by_day: from === to ? null : byDay(ev, from, to), people_count: rows.length, people: rows.sort((a, b) => b.visits - a.visits || b.minutes - a.minutes), inside: inside.sort((a, b) => (a.in < b.in ? 1 : -1)) };
}

export function person(ev: Entry[], depts: Names, who: string, dept: string | null, now: Date) {
  const mine = ev.filter((e) => e.who === who), vs = visits(mine, depts, now).filter((v) => !dept || v.dept_id === dept);
  const summary = [...Map.groupBy(vs, (v) => v.dept_id).values()].map((l) => ({ dept_id: l[0].dept_id, dept: l[0].dept, visits: l.length, minutes: l.reduce((a, v) => a + (v.minutes ?? 0), 0),
    first_in: l.reduce<string | null>((a, v) => earlier(a, v.in), null), last_out: l.reduce<string | null>((a, v) => later(a, v.out), null), avg: dayStats(l) }));
  return { who, name: mine.at(-1)?.name ?? null, visits: vs, summary };
}

/** Reads what the rules above need from the database. */
export class Reports {
  #c: Context;
  constructor(c: Context) { this.#c = c; }
  #range(q: { from?: string; to?: string }) {
    const from = isDay(q.from) ? q.from : dayOf(this.#c.now()), to = isDay(q.to) ? q.to : from;
    return from <= to ? { from, to } : { from: to, to: from };
  }
  #load(from: string, to: string) {
    return {
      depts: Object.fromEntries(this.#c.db.all("select id, name from departments").map((d) => [d.id, d.name])) as Names,
      ev: this.#c.db.all<Entry>(`select p.at, p.day, p.dir, p.dept_id, coalesce(p.staff_id, 'name:' || p.name) who, coalesce(s.name, p.name) name from passes p left join staff s on s.id = p.staff_id
        where p.dept_id is not null and p.dir <> 'seen' and p.day between ? and ? order by p.at, p.id`, from, to),
    };
  }
  overview(q: { from?: string; to?: string }) { const r = this.#range(q), { ev, depts } = this.#load(r.from, r.to); return { ...r, made: timeOf(this.#c.now()), ...overview(ev, depts, this.#c.now()) }; }
  department(q: { dept?: string; from?: string; to?: string }) {
    const r = this.#range(q), { ev, depts } = this.#load(r.from, r.to);
    if (!depts[q.dept ?? ""]) fail("Choose a department.");
    return { ...r, made: timeOf(this.#c.now()), ...department(ev, depts, q.dept!, r.from, r.to, this.#c.now()) };
  }
  person(q: { who?: string; dept?: string; from?: string; to?: string }) {
    const r = this.#range(q), { ev, depts } = this.#load(r.from, r.to);
    return { ...r, made: timeOf(this.#c.now()), ...person(ev, depts, q.who || fail("Choose a person."), q.dept || null, this.#c.now()) };
  }
}
