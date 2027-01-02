import { useState } from "react";
import { q, useData } from "../api.ts";
import { dayRows, hourRows, InOut } from "../chart.tsx";
import { dayName, hm, length, plus, t, today } from "../text.ts";
import type { Dept, DeptReport, Overview, Settings } from "../types.ts";
import { Button, Choice, Empty, Top, Trouble } from "../ui.tsx";
import { PersonDialog } from "./Entry.tsx";

type Period = "today" | "yesterday" | "week" | "month" | "own";
export function Reports({ settings }: { settings: Settings }) {
  const now = today(), [period, setPeriod] = useState<Period>("today"), [own, setOwn] = useState({ from: plus(now, -6), to: now }), [dept, setDept] = useState("");
  const range = { today: { from: now, to: now }, yesterday: { from: plus(now, -1), to: plus(now, -1) }, week: { from: plus(now, -6), to: now }, month: { from: `${now.slice(0, 8)}01`, to: now }, own }[period], depts = useData<Dept[]>("/api/departments", "departments"), list = depts.data ?? [], one = list.length === 1 ? list[0].id : list.some((d) => d.id === dept) ? dept : "";
  return <>
    <Top title={t("Reports")}><Choice<Period> label={t("Period")} value={period} set={setPeriod} options={[["today", t("Today")], ["yesterday", t("Yesterday")], ["week", t("7 days")], ["month", t("This month")], ["own", t("Choose dates")]]} />
      {period === "own" && <span className="range"><input type="date" aria-label={t("From")} max={now} value={own.from} onChange={(e) => e.target.value && setOwn({ from: e.target.value, to: own.to < e.target.value ? e.target.value : own.to })} /> – <input type="date" aria-label={t("To")} max={now} value={own.to} onChange={(e) => e.target.value && setOwn({ to: e.target.value, from: own.from > e.target.value ? e.target.value : own.from })} /></span>}</Top>
    {depts.data && !list.length ? <Empty icon="report" title={t("Reports need a department.")}><p>{t("Add one in Cameras, and choose its In and Out cameras.")}</p></Empty> : <>
      {list.length > 1 && <Choice label={t("Department")} value={one} set={setDept} options={[["", t("All departments")], ...list.map((d) => [d.id, d.name] as [string, string])]} />}
      {depts.data && (one ? <One key={one} dept={one} {...range} settings={settings} /> : <All {...range} open={setDept} />)}
    </>}
  </>;
}
function All({ from, to, open }: { from: string; to: string; open: (id: string) => void }) {
  const r = useData<Overview>(`/api/reports/overview?${q({ from, to })}`, "passes", "staff", "departments"), x = r.data;
  if (r.error) return <Trouble text={r.error} again={r.reload} />;
  if (!x) return <p className="dim">{t("Loading…")}</p>;
  return <><div className="numbers flat"><div className="num"><b>{x.totals.visits}</b><span>{t("visits")}</span></div><div className="num"><b>{x.totals.people}</b><span>{t("staff came")}</span></div><div className="num"><b>{x.totals.unknown}</b><span>{t("without a name")}</span></div></div>
    <div className="scroll"><table className="data"><thead><tr><th>{t("Department")}</th><th>{t("Visits")}</th><th>{t("Staff")}</th><th>{t("Without a name")}</th><th>{t("Average time")}</th><th>{t("Busiest hour")}</th><th>{t("Inside now")}</th><th /></tr></thead>
      <tbody>{x.departments.map((d) => <tr key={d.dept_id}><th>{d.dept}</th><td>{d.visits}</td><td>{d.people}</td><td>{d.unknown}</td><td>{length(d.avg)}</td><td>{d.busiest === null ? "–" : `${d.busiest}:00`}</td><td>{d.inside}</td><td><Button kind="quiet" onClick={() => open(d.dept_id)}>{t("Open report")}</Button></td></tr>)}</tbody></table></div></>;
}
function One({ dept, from, to, settings }: { dept: string; from: string; to: string; settings: Settings }) {
  const r = useData<DeptReport>(`/api/reports/department?${q({ dept, from, to })}`, "passes", "staff", "departments"), x = r.data, [who, setWho] = useState<{ who: string; name: string } | null>(null), one = from === to, [find, setFind] = useState("");
  if (r.error) return <Trouble text={r.error} again={r.reload} />;
  if (!x) return <p className="dim">{t("Loading…")}</p>;
  const people = x.people.filter((p) => p.name.toLowerCase().includes(find.trim().toLowerCase())), inside = new Set(x.inside.map((p) => p.who));
  return <div className={`report ${r.fresh ? "" : "stale"}`}>
    <div className="numbers flat"><div className="num"><b>{x.visits}</b><span>{t("visits")}</span></div><div className="num"><b>{x.people_count}</b><span>{t("staff came")}</span></div><div className="num"><b>{x.unknown}</b><span>{t("without a name")}</span></div><div className="num"><b>{length(x.avg)}</b><span>{t("average visit")}</span></div><div className="num"><b>{x.busiest === null ? "–" : `${x.busiest}:00`}</b><span>{t("busiest hour")}</span></div></div>
    {x.by_day && x.by_day.length > 1 && <section className="card"><h2>{t("Per day")}</h2><InOut tall label={t("Per day")} rows={dayRows(x.by_day)} /></section>}
    <section className="card"><h2>{one ? t("Per hour") : t("Per hour, all days together")}</h2><InOut tall label={t("Per hour")} rows={hourRows(x.hours, x.hours_out, settings.office)} /></section>
    <section className="card"><div className="head"><h2>{t("Staff")} <span className="count">{x.people.length}</span></h2>{x.people.length > 8 && <input type="search" placeholder={t("Find a name")} aria-label={t("Find a name")} value={find} onChange={(e) => setFind(e.target.value)} />}</div>
      {!x.people.length ? <p className="dim">{t("No staff member was recognised in this period.")}</p> : <div className="scroll tall"><table className="data"><thead><tr><th>{t("Name")}</th>{one ? <><th>{t("First in")}</th><th>{t("Last out")}</th><th>{t("Visits")}</th><th>{t("Time inside")}</th></> : <><th>{t("Days")}</th><th>{t("Usually in")}</th><th>{t("Usually out")}</th><th>{t("Time a day")}</th><th>{t("Visits")}</th></>}<th /></tr></thead>
        <tbody>{people.map((p) => <tr key={p.who}><th>{p.name}{inside.has(p.who) && to === today() && <span className="tag">{t("Inside now")}</span>}</th>{one ? <><td>{hm(p.first_in)}</td><td>{hm(p.last_out)}</td><td>{p.visits}</td><td>{length(p.minutes)}</td></> : <><td>{p.avg?.days ?? "–"}</td><td>{hm(p.avg?.in ?? null)}</td><td>{hm(p.avg?.out ?? null)}</td><td>{length(p.avg?.min ?? null)}</td><td>{p.visits}</td></>}<td><Button kind="quiet" onClick={() => setWho(p)}>{t("All visits")}</Button></td></tr>)}</tbody></table></div>}</section>
    <p className="dim">{one ? dayName(from) : `${dayName(from)} – ${dayName(to)}`}</p>
    {who && <PersonDialog who={who.who} name={who.name} from={from} to={to} dept={dept} onClose={() => setWho(null)} />}
  </div>;
}
