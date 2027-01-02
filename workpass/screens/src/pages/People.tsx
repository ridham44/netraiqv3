import { useDeferredValue, useEffect, useState } from "react";
import { call, q, useData } from "../api.ts";
import { dayName, t, today } from "../text.ts";
import type { Dept, Pass, Setup } from "../types.ts";
import { ask, Button, Choice, DayNav, Empty, Icon, say, Top, Trouble } from "../ui.tsx";
import { EntryCard, EntryDialog } from "./Entry.tsx";

type Show = "" | "named" | "unknown" | "open";
/** Everybody who came in or went out: one day, or one person over all days. */
export function People() {
  const [day, setDay] = useState(today()), [text, setText] = useState(""), find = useDeferredValue(text.trim()), [dir, setDir] = useState(""), [dept, setDept] = useState(""), [cam, setCam] = useState(""), [show, setShow] = useState<Show>(""), [limit, setLimit] = useState(200), [open, setOpen] = useState<string | null>(null), [picked, setPicked] = useState<string[] | null>(null);
  const depts = useData<Dept[]>("/api/departments", "departments"), cams = useData<Setup>("/api/cameras", "cameras"), url = find ? `/api/search?${q({ text: find, limit })}` : `/api/passes?${q({ day, dept, camera: cam, dir, limit })}`, list = useData<Pass[]>(url, "passes", "staff");
  const all = list.data ?? [], rows = all.filter((p) => (show === "named" ? p.name : show === "unknown" ? !p.name : show === "open" ? !p.checked : true) && (!find || ((!dir || p.dir === dir) && (!dept || p.dept_id === dept) && (!cam || p.camera_id === cam)))), i = rows.findIndex((p) => p.id === open);
  useEffect(() => { setLimit(200); setPicked(null); }, [day, find, dir, dept, cam, show]);
  const remove = async () => {
    const ids = picked!;
    if (!await ask(t("Delete {n} entries? They will no longer be counted.", { n: ids.length }), t("Delete"))) return;
    for (let k = 0; k < ids.length; k += 1000) await call("POST", "/api/passes/remove", { ids: ids.slice(k, k + 1000) });
    say("Entries deleted."); setPicked(null);
  };
  const groups = [...Map.groupBy(rows, (p) => p.day)];
  return <>
    <Top title={t("People")}><div className="search"><Icon n="search" size={16} /><input type="search" placeholder={t("Find a person on all days")} aria-label={t("Find a person on all days")} value={text} onChange={(e) => setText(e.target.value)} /></div>{!find && <DayNav day={day} set={setDay} />}</Top>
    <div className="filters">
      <Choice label={t("Direction")} value={dir} set={setDir} options={[["", t("All")], ["in", t("Coming in")], ["out", t("Going out")], ...(find ? [] : [["seen", t("Only seen")] as [string, string]])]} />
      <select aria-label={t("Names")} value={show} onChange={(e) => setShow(e.target.value as Show)}><option value="">{t("With and without a name")}</option><option value="named">{t("With a name")}</option><option value="unknown">{t("Without a name")}</option><option value="open">{t("Not checked yet")}</option></select>
      {(depts.data?.length ?? 0) > 1 && <select aria-label={t("Department")} value={dept} onChange={(e) => setDept(e.target.value)}><option value="">{t("All departments")}</option>{depts.data!.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
      <select aria-label={t("Camera")} value={cam} onChange={(e) => setCam(e.target.value)}><option value="">{t("All cameras")}</option>{cams.data?.cameras.filter((c) => c.ai || c.door || c.id === cam).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <span className="gap" />
      {picked ? <><span>{t("{n} selected", { n: picked.length })}</span><Button onClick={() => setPicked(picked.length === rows.length ? [] : rows.map((p) => p.id))}>{picked.length === rows.length ? t("Select none") : t("Select all")}</Button><Button kind="bad" icon="trash" disabled={!picked.length} onClick={remove}>{t("Delete")}</Button><Button onClick={() => setPicked(null)}>{t("Cancel")}</Button></>
        : rows.length > 0 && <Button icon="check" onClick={() => setPicked([])}>{t("Select")}</Button>}
    </div>
    {list.error ? <Trouble text={list.error} again={list.reload} /> : !rows.length ? (list.fresh ? <Empty icon="people" title={find ? t("Nobody with that name was found.") : t("Nobody on this day.")}>{(show || dir || dept || cam) && <p>{t("Try again without the filters.")}</p>}</Empty> : <p className="dim">{t("Loading…")}</p>)
      : groups.map(([d, l]) => <section key={d}>{find && <h2>{dayName(d)} <span className="count">{l.length}</span></h2>}<div className="entries big">{l.map((p) => <EntryCard key={p.id} p={p} onOpen={() => setOpen(p.id)} picked={picked?.includes(p.id)} onPick={picked ? () => setPicked(picked.includes(p.id) ? picked.filter((x) => x !== p.id) : [...picked, p.id]) : undefined} />)}</div></section>)}
    {all.length >= limit && (limit < 1000 ? <Button onClick={() => setLimit(Math.min(1000, limit * 2))}>{t("Show more")}</Button> : <p className="dim">{t("The newest 1000 are shown. Use the filters to see others.")}</p>)}
    {open && i >= 0 && <EntryDialog list={rows} index={i} go={(n) => setOpen(rows[n].id)} onClose={() => setOpen(null)} />}
  </>;
}
