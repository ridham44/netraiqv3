import { useState } from "react";
import { q, useData } from "../api.ts";
import { hourRows, InOut } from "../chart.tsx";
import { ago, clock, length, t, today } from "../text.ts";
import type { Camera, Dept, DeptReport, Health, Pass, Setup, Settings } from "../types.ts";
import { Button, Choice, DayNav, Empty, Icon, Pic, Top, Trouble } from "../ui.tsx";
import { CameraDialog, Lines, Picture } from "../view.tsx";
import { EntryCard, EntryDialog, PersonDialog } from "./Entry.tsx";

/** The camera grid: every department with its doors, who came and went, and who is inside. */
export function Doors({ settings, go }: { settings: Settings; go: (page: string) => void }) {
  const [day, setDay] = useState(today()), [dept, setDept] = useState(""), depts = useData<Dept[]>("/api/departments", "departments"), setup = useData<Setup>("/api/cameras", "cameras", "settings");
  const doors = (id: string) => (setup.data?.cameras ?? []).filter((c) => c.enabled && c.door && c.dept_id === id).sort((a, b) => (a.door! < b.door! ? -1 : 1)), list = (depts.data ?? []).filter((d) => doors(d.id).length || day !== today()), one = list.find((d) => d.id === dept) ?? list.find((d) => doors(d.id).length) ?? list[0];
  const extra = (setup.data?.cameras ?? []).filter((c) => c.enabled && !(c.door && c.dept_id));
  if (depts.error || setup.error) return <Trouble text={depts.error ?? setup.error!} again={() => { depts.reload(); setup.reload(); }} />;
  if (!depts.data || !setup.data) return <Top title={t("Doors")} />;
  return <>
    <Top title={t("Doors")}>{list.length > 1 && <Choice label={t("Department")} value={one.id} set={setDept} options={list.map((d) => [d.id, d.name])} />}<DayNav day={day} set={setDay} /></Top>
    {one ? <Department key={one.id} d={one} day={day} cams={doors(one.id)} settings={settings} live={doors(one.id).length <= 3} />
      : <Empty icon="doors" title={t("No door is set up yet.")}><p>{t("Choose which camera looks at the way in and which one at the way out.")}</p><Button kind="main" onClick={() => go("cameras")}>{t("Set up cameras")}</Button></Empty>}
    {day === today() && extra.length > 0 && <Others cams={extra} />}
  </>;
}

function Department({ d, day, cams, settings, live }: { d: Dept; day: string; cams: Camera[]; settings: Settings; live: boolean }) {
  const r = useData<DeptReport>(`/api/reports/department?${q({ dept: d.id, from: day, to: day })}`, "passes", "staff", "departments"), list = useData<Pass[]>(`/api/passes?${q({ day, dept: d.id, limit: 400 })}`, "passes", "staff");
  const per = useData<Record<string, { in: number; out: number; last: string }>>(`/api/counts/cameras?day=${day}`, "passes"), health = useData<Health>("/api/health", "health"), [open, setOpen] = useState<string | null>(null), [who, setWho] = useState<{ who: string; name: string } | null>(null);
  const now = day === today(), rows = list.data ?? [], ins = rows.filter((p) => p.dir === "in"), outs = rows.filter((p) => p.dir === "out"), x = r.data, sum = (a?: number[]) => a?.reduce((s, n) => s + n, 0) ?? "–", i = rows.findIndex((p) => p.id === open);
  if (r.error) return <Trouble text={r.error} again={r.reload} />;
  return <div className="doors">
    <section className="numbers">
      <div className="num in"><b>{sum(x?.hours)}</b><span>{t("came in")}</span></div><div className="num out"><b>{sum(x?.hours_out)}</b><span>{t("went out")}</span></div>
      <div className="num"><b>{x?.people_count ?? "–"}</b><span>{t("staff came")}</span></div><div className="num"><b>{x?.unknown ?? "–"}</b><span>{t("without a name")}</span></div>
      {x && <InOut label={t("Per hour")} rows={hourRows(x.hours, x.hours_out, settings.office)} />}
    </section>
    <div className="cams">{cams.map((c) => <DoorCamera key={c.id} c={c} now={now} live={live} counts={per.data?.[c.id]} state={health.data?.cameras.find((h) => h.id === c.id)} watching={settings.watching} last={rows.find((p) => p.camera_id === c.id) ?? null} onLast={(p) => setOpen(p.id)} />)}</div>
    {now && <section className="inside"><h2>{t("Inside now")} <span className="count">{x?.inside.length ?? 0}</span></h2>
      {x && !x.inside.length ? <p className="dim">{t("Nobody we know is inside.")}</p> : <ul>{x?.inside.map((p) => <li key={p.who}><button type="button" onClick={() => setWho(p)}><strong>{p.name}</strong><span>{clock(p.in)}</span><span className="dim">{length(p.minutes)}</span></button></li>)}</ul>}</section>}
    <Strip title={t("Came in")} dir="in" list={ins} open={setOpen} loading={!list.fresh} /><Strip title={t("Went out")} dir="out" list={outs} open={setOpen} loading={!list.fresh} />
    {open && i >= 0 && <EntryDialog list={rows} index={i} go={(n) => setOpen(rows[n].id)} onClose={() => setOpen(null)} />}
    {who && <PersonDialog {...who} from={day} to={day} onClose={() => setWho(null)} />}
  </div>;
}
function Strip({ title, dir, list, open, loading }: { title: string; dir: string; list: Pass[]; open: (id: string) => void; loading: boolean }) {
  const [n, set] = useState(24);
  return <section className={`strip ${dir}`}><h2>{title} <span className="count">{list.length}</span></h2>
    {list.length ? <div className="entries">{list.slice(0, n).map((p) => <EntryCard key={p.id} p={p} small onOpen={() => open(p.id)} />)}{list.length > n && <Button onClick={() => set(n + 48)}>{t("Show more")}</Button>}</div> : <p className="dim">{loading ? t("Loading…") : t("Nobody yet on this day.")}</p>}</section>;
}
function DoorCamera({ c, now, live, counts, state, last, onLast, watching }: { c: Camera; now: boolean; live: boolean; counts?: { in: number; out: number }; state?: { error: string | null; alert: boolean; last_picture: string | null; stream: string | null }; last: Pass | null; onLast: (p: Pass) => void; watching: boolean }) {
  const [view, setView] = useState<"" | "see" | "edit">(""), [dim, setDim] = useState({ w: 16, h: 9 }), out = c.door === "out";
  return <article className="cam">
    <header><h3>{c.name}</h3><span className={`way ${c.door}`}>{out ? t("Going out") : t("Coming in")}</span><b className="tally">{counts?.[c.door!] ?? 0}</b></header>
    {now ? <button type="button" className="stage" style={{ aspectRatio: "16 / 9" }} aria-label={t("Open {name}", { name: c.name })} onClick={() => setView("see")}>
      {watching ? <Picture id={c.id} live={live && !view} size={(w, h) => setDim({ w, h })} /> : <div className="picture"><p className="nopic"><Icon n="pause" />{t("Cameras are paused.")}</p></div>}
      {dim.w > 16 && watching && <div className="fit" style={{ aspectRatio: `${dim.w} / ${dim.h}` }}><Lines lines={c.lines} w={dim.w} h={dim.h} out={out} /></div>}
      {state?.alert && <span className="lost"><Icon n="warn" size={14} />{t("No picture since {time}", { time: state.last_picture ? clock(state.last_picture) : "–" })}</span>}
    </button> : <button type="button" className="stage still" style={{ aspectRatio: "16 / 9" }} disabled={!last} onClick={() => last && onLast(last)}><Pic file={last?.scene ?? null} /></button>}
    <footer>{!c.ai && now ? <span className="warn"><Icon n="warn" size={14} />{t("Counting is off")}</span> : !c.lines.length && now ? <span className="warn"><Icon n="warn" size={14} />{t("No counting line")}</span> : <span className="dim">{last ? now ? t("Last person {when}", { when: ago(last.at) }) : t("Last person {when}", { when: clock(last.at) }) : t("Nobody yet")}</span>}
      {now && <Button kind="quiet" icon="line" onClick={() => setView("edit")}>{t("Edit lines")}</Button>}</footer>
    {view && <CameraDialog cam={c} edit={view === "edit"} onClose={() => setView("")} />}
  </article>;
}
/** Cameras that do not count for a department: only opened when somebody looks. */
function Others({ cams }: { cams: Camera[] }) {
  const [c, set] = useState<Camera | null>(null);
  return <section className="others"><h2>{t("Other cameras")}</h2><div className="chips">{cams.map((x) => <Button key={x.id} icon="camera" onClick={() => set(x)}>{x.name}</Button>)}</div>{c && <CameraDialog cam={c} onClose={() => set(null)} />}</section>;
}
