import { useEffect, useState } from "react";
import { call, useData } from "../api.ts";
import { clock, dayName, hm, length, t } from "../text.ts";
import type { Dir, Pass, Person, PersonReport } from "../types.ts";
import { ask, Button, Choice, Dialog, Empty, Field, Pic, say, Trouble, Way } from "../ui.tsx";

export const shownName = (p: Pass) => p.name ?? t("Unknown");
export function EntryCard({ p, onOpen, picked, onPick, small }: { p: Pass; onOpen: () => void; picked?: boolean; onPick?: () => void; small?: boolean }) {
  return <button type="button" className={`entry ${small ? "small" : ""} ${picked ? "picked" : ""}`} aria-pressed={onPick ? !!picked : undefined} onClick={onPick ?? onOpen}>
    <Pic file={p.photo} /><span className="who"><strong className={p.name ? "" : "dim"}>{shownName(p)}</strong><span><Way dir={p.dir} /><time>{clock(p.at)}</time></span>{!small && <small>{p.camera}</small>}</span>
    {p.checked && p.checked !== "wrong" && <i className="ok" title={t("Checked")}>✓</i>}
  </button>;
}

const CONSENT = "This person agrees that WorkPass recognises their face.";
/** One entry: the whole picture, and everything that can be corrected. */
export function EntryDialog({ list, index, go, onClose }: { list: Pass[]; index: number; go: (i: number) => void; onClose: () => void }) {
  const p = list[index], staff = useData<Person[]>("/api/staff", "staff"), faces = useData<{ photos: string[]; guess: string | null }>(`/api/passes/${p.id}/faces`), past = useData<{ at: string; what: string; before: string | null; after: string | null }[]>(`/api/passes/${p.id}/history`, "passes");
  const [off, setOff] = useState<string[]>([]), [other, setOther] = useState(false), [who, setWho] = useState(""), [name, setName] = useState(""), [role, setRole] = useState(""), [agree, setAgree] = useState(false), [find, setFind] = useState("");
  const clear = () => { setOff([]); setOther(false); setWho(""); setName(""); setRole(""); setAgree(false); setFind(""); };
  useEffect(clear, [p.id]);
  const all = faces.fresh ? faces.data?.photos ?? [] : [], use = all.filter((f) => !off.includes(f)), guess = faces.fresh ? faces.data?.guess : null, open = !p.name && p.checked !== "wrong" || other;
  const post = (what: string, b: object) => call("POST", `/api/passes/${p.id}/${what}`, b), train = (id: string) => (use.length ? call("POST", `/api/staff/${id}/photos`, { faces: use }) : null);
  const people = (staff.data ?? []).filter((s) => s.name.toLowerCase().includes(find.trim().toLowerCase())).sort((a, b) => Number(b.name === guess) - Number(a.name === guess));
  const save = async (learn: boolean) => {
    if (who === "new") {
      const s = await call<Person>("POST", "/api/staff", { name, role, consent: agree, faces: use });
      await post("check", { verdict: "named", staff_id: s.id });
    } else { await post("check", { verdict: "named", staff_id: who }); if (learn) await train(who); }
    say(learn || who === "new" ? "Name saved, and the face photos are learned." : "Name saved."); clear();
  };
  const remove = async () => {
    if (!await ask(t("Delete this entry? It will no longer be counted."), t("Delete entry"))) return;
    await call("POST", "/api/passes/remove", { ids: [p.id] }); say("Entry deleted."); onClose();
  };
  const step = (n: number) => { if (list[index + n]) go(index + n); };
  return <Dialog wide title={shownName(p)} sub={<><Way dir={p.dir} /> {dayName(p.day)}, {p.at.slice(11)} · {p.camera}</>} onClose={onClose} onKey={(k) => step(k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0)}
    foot={<><Button kind="quiet" icon="trash" onClick={remove}>{t("Delete entry")}</Button><span className="gap" /><Button icon="left" disabled={!index} onClick={() => step(-1)}>{t("Newer")}</Button><Button disabled={index >= list.length - 1} onClick={() => step(1)}>{t("Older")}</Button></>}>
    <div className="detail">
      <Pic file={p.scene ?? p.photo} className="scene" alt={t("The whole picture at that moment")} />
      <aside>
        {all.length > 0 && <section><h4>{t("Face photos")}</h4><p className="dim">{t("Click a photo of somebody else to leave it out.")}</p>
          <div className="thumbs">{all.map((f) => <button type="button" key={f} aria-pressed={!off.includes(f)} onClick={() => setOff(off.includes(f) ? off.filter((x) => x !== f) : [...off, f])}><Pic file={f} /></button>)}</div></section>}
        {p.name && !other && <section><h4>{p.checked === "ok" || p.checked === "named" ? t("{name} is confirmed", { name: p.name }) : t("Is this {name}?", { name: p.name })}</h4>
          <div className="stack">
            {!p.checked && p.staff_id && <><Button kind="main" icon="check" onClick={async () => { await post("check", { verdict: "ok" }); await train(p.staff_id!); say(use.length ? "Confirmed, and the face photos are learned." : "Confirmed."); }}>{t("Yes, correct")}</Button>
              <Button icon="check" onClick={async () => { await post("confirm", { staff_id: p.staff_id, faces: use }); say("Confirmed, without training."); }}>{t("Yes, correct (don't train)")}</Button></>}
            <Button onClick={() => setOther(true)}>{t("No, somebody else")}</Button>
          </div></section>}
        {open && <section><h4>{t("Who is this?")}</h4>
          {guess && guess !== p.name && <p className="dim">{t("Looks a little like {name}.", { name: guess })}</p>}
          <input type="search" placeholder={t("Find a name")} aria-label={t("Find a name")} value={find} onChange={(e) => setFind(e.target.value)} />
          <div className="picklist" role="group" aria-label={t("Who is this?")}>
            <button type="button" aria-pressed={who === "new"} onClick={() => { setWho("new"); if (!name) setName(find); }}><span className="pic none">+</span>{t("New person")}</button>{people.map((s) => <button type="button" key={s.id} aria-pressed={who === s.id} onClick={() => setWho(s.id)}><Pic file={s.photos[0] ?? null} />{s.name}</button>)}</div>
          {who === "new" && <><Field label={t("Full name")}><input value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} /></Field><Field label={t("Role or team (optional)")}><input value={role} maxLength={80} onChange={(e) => setRole(e.target.value)} /></Field>
            <label className="tick"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />{t(CONSENT)}</label>{!use.length && <p className="warn">{t("There is no face photo with this entry. Add the person in Staff with a photo first.")}</p>}</>}
          <div className="stack">{who === "new" ? <Button kind="main" disabled={!name.trim() || !agree || !use.length} onClick={() => save(true)}>{t("Add person")}</Button>
            : who && <>{use.length > 0 && <Button kind="main" onClick={() => save(true)}>{t("Save and learn the face photos")}</Button>}<Button kind={use.length ? "" : "main"} onClick={() => save(false)}>{t("Save only the name")}</Button></>}
            {p.name && <Button kind="quiet" onClick={async () => { await post("check", { verdict: "wrong" }); say("Name removed."); clear(); }}>{t("Wrong name, I don't know who it is")}</Button>}
            {other && <Button kind="quiet" onClick={clear}>{t("Cancel")}</Button>}</div></section>}
        {p.checked === "wrong" && !other && !p.name && <section><Button onClick={() => setOther(true)}>{t("Give a name")}</Button></section>}
        {p.dir !== "seen" && <section><h4>{t("Direction")}</h4><Choice<Dir> label={t("Direction")} value={p.dir} set={(d) => post("direction", { dir: d }).then(() => say("Direction changed."), (e) => say(e.message, true))} options={[["in", t("Coming in")], ["out", t("Going out")]]} /></section>}
        {!!past.data?.length && past.fresh && <section><h4>{t("Changes")}</h4><ul className="plain">{past.data.map((x, i) => <li key={i}><time>{dayName(x.at.slice(0, 10), false)} {hm(x.at)}</time> {x.what === "direction" ? t("Direction") : t("Name")}: {x.what === "direction" ? t(x.before === "in" ? "In" : "Out") : x.before ?? "–"} → {x.what === "direction" ? t(x.after === "in" ? "In" : "Out") : x.after ?? "–"}</li>)}</ul></section>}
      </aside>
    </div>
  </Dialog>;
}

const HOW: [string, string][] = [["inside now", "Inside now"], ["left", ""], ["auto-exit", "Seen at another department"], ["exit not seen", "Exit not seen"], ["entry not seen", "Entry not seen"], ["still inside at day end", "Exit not seen that day"]];
const seen = (s: string) => s === "left" || s === "inside now" || s === "entry not seen" || s.startsWith("auto");
export const how = (s: string) => t(HOW.find(([k]) => s.startsWith(k))?.[1] ?? s);
/** All visits of one person in a period, for one department or all. */
export function PersonDialog({ who, name, from, to, dept, onClose }: { who: string; name: string; from: string; to: string; dept?: string; onClose: () => void }) {
  const r = useData<PersonReport>(`/api/reports/person?${new URLSearchParams({ who, from, to, ...(dept ? { dept } : {}) })}`, "passes"), v = r.data?.visits, days = v && Map.groupBy(v.slice().reverse(), (x) => x.day);
  return <Dialog title={name} sub={from === to ? dayName(from) : `${dayName(from, false)} – ${dayName(to, false)}`} onClose={onClose}>
    {r.error ? <Trouble text={r.error} again={r.reload} /> : !days ? <p className="dim">{t("Loading…")}</p> : !days.size ? <Empty icon="report" title={t("No visits in this period.")} /> :
      <table className="data"><thead><tr><th>{t("Day")}</th><th>{t("In")}</th><th>{t("Out")}</th><th>{t("Time inside")}</th><th /></tr></thead>
        <tbody>{[...days].map(([d, l]) => l.map((x, i) => <tr key={d + i}><td>{i ? "" : dayName(d, false)}</td><td>{hm(x.in)}</td><td>{seen(x.how) ? hm(x.out) : "–"}</td><td>{seen(x.how) && x.in ? length(x.minutes) : "–"}</td><td className="dim">{[!dept && x.dept, how(x.how)].filter(Boolean).join(" · ")}</td></tr>))}</tbody></table>}
  </Dialog>;
}
