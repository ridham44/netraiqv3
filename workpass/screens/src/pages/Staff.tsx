import { useState } from "react";
import { asJpeg, call, useData } from "../api.ts";
import { ago, hm, plus, t, today } from "../text.ts";
import type { FaceGroup, Person } from "../types.ts";
import { ask, Button, Choice, Dialog, Empty, Field, Icon, Pic, say, Top, Trouble } from "../ui.tsx";
import { PersonDialog } from "./Entry.tsx";

const CONSENT = "This person agrees that WorkPass recognises their face.";
const photosText = (n: number) => (n === 1 ? t("1 photo") : t("{n} photos", { n }));
export function StaffPage() {
  const [tab, setTab] = useState<"staff" | "seen">("staff"), staff = useData<Person[]>("/api/staff", "staff"), seen = useData<FaceGroup[]>("/api/faces", "faces", "staff"), [find, setFind] = useState(""), [open, setOpen] = useState<string | null>(null);
  const list = (staff.data ?? []).filter((s) => `${s.name} ${s.role ?? ""}`.toLowerCase().includes(find.trim().toLowerCase())), one = staff.data?.find((s) => s.id === open);
  return <>
    <Top title={t("Staff")}><Choice label={t("Staff")} value={tab} set={setTab} options={[["staff", `${t("Staff")} ${staff.data?.length ?? ""}`], ["seen", `${t("Seen by the cameras")} ${seen.data?.length ?? ""}`]]} />
      {tab === "staff" && <><div className="search"><Icon n="search" size={16} /><input type="search" placeholder={t("Find a name")} aria-label={t("Find a name")} value={find} onChange={(e) => setFind(e.target.value)} /></div><Button kind="main" icon="plus" onClick={() => setOpen("new")}>{t("Add person")}</Button></>}</Top>
    {tab === "seen" ? <Seen r={seen} staff={staff.data ?? []} /> : staff.error ? <Trouble text={staff.error} again={staff.reload} /> : staff.data && !staff.data.length ? <Empty icon="staff" title={t("No staff yet.")}><p>{t("Add people with a clear photo of their face, or choose them from the faces the cameras have seen.")}</p><Button onClick={() => setTab("seen")}>{t("Seen by the cameras")}</Button></Empty>
      : <div className="people">{list.map((s) => <button type="button" key={s.id} onClick={() => setOpen(s.id)}><Pic file={s.photos[0] ?? null} /><span><strong>{s.name}</strong><small>{s.role || "\u00a0"}</small><small className="dim">{photosText(s.photos.length)}</small></span></button>)}{staff.data && !list.length && <p className="dim">{t("Nobody with that name was found.")}</p>}</div>}
    {open === "new" && <NewPerson onClose={() => setOpen(null)} />}{one && <OnePerson s={one} onClose={() => setOpen(null)} />}
  </>;
}

function PhotoInput({ add }: { add: (jpegs: string[]) => unknown }) {
  return <label className="btn"><Icon n="plus" size={16} />{t("Add photos")}<input type="file" className="sr" accept="image/*" multiple onChange={async (e) => {
    const files = [...(e.target.files ?? [])].slice(0, 20), out: string[] = [];
    e.target.value = "";
    for (const f of files) try { out.push(await asJpeg(f)); } catch { say(t("{name} is not a photo that can be read.", { name: f.name }), true); }
    try { if (out.length) await add(out); } catch (x) { say((x as Error).message, true); }
  }} /></label>;
}
function NewPerson({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState(""), [role, setRole] = useState(""), [agree, setAgree] = useState(false), [photos, setPhotos] = useState<string[]>([]);
  return <Dialog title={t("Add person")} onClose={onClose} foot={<><Button onClick={onClose}>{t("Cancel")}</Button><Button kind="main" disabled={!name.trim() || !agree || !photos.length} onClick={async () => { await call("POST", "/api/staff", { name, role, consent: agree, photos }); say("Person added."); onClose(); }}>{t("Add person")}</Button></>}>
    <Field label={t("Full name")}><input value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} /></Field><Field label={t("Role or team (optional)")}><input value={role} maxLength={80} onChange={(e) => setRole(e.target.value)} /></Field>
    <section><h4>{t("Face photos")}</h4><p className="dim">{t("One to five clear photos from the front work best.")}</p><div className="thumbs">{photos.map((p, i) => <button type="button" key={i} aria-label={t("Remove this photo")} onClick={() => setPhotos(photos.filter((_, k) => k !== i))}><img className="pic" src={p} alt="" /><i className="x"><Icon n="close" size={14} /></i></button>)}</div><PhotoInput add={(p) => setPhotos((a) => [...a, ...p])} /></section>
    <label className="tick"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />{t(CONSENT)}</label>
  </Dialog>;
}
function OnePerson({ s, onClose }: { s: Person; onClose: () => void }) {
  const [name, setName] = useState(s.name), [role, setRole] = useState(s.role ?? ""), [visits, setVisits] = useState(false), changed = name.trim() !== s.name || role.trim() !== (s.role ?? "");
  const drop = (file: string) => async () => { if (await ask(t("Delete this photo?"), t("Delete"))) call("DELETE", `/api/staff/${s.id}/photos?file=${encodeURIComponent(file)}`).then(() => say("Photo deleted."), (e) => say(e.message, true)); };
  const remove = async () => { if (!await ask(t("Delete {name} and all their photos? Past entries keep the name.", { name: s.name }), t("Delete person"))) return; await call("DELETE", `/api/staff/${s.id}`); say("Person deleted."); onClose(); };
  const thumbs = (files: string[]) => <div className="thumbs">{files.map((f) => <button type="button" key={f} aria-label={t("Delete this photo")} onClick={drop(f)}><Pic file={f} /><i className="x"><Icon n="close" size={14} /></i></button>)}</div>;
  return <Dialog title={s.name} onClose={onClose} foot={<><Button kind="quiet" icon="trash" onClick={remove}>{t("Delete person")}</Button><span className="gap" /><Button icon="report" onClick={() => setVisits(true)}>{t("Visits, last 30 days")}</Button><Button kind="main" disabled={!changed || !name.trim()} onClick={async () => { await call("PATCH", `/api/staff/${s.id}`, { name, role }); say("Saved."); }}>{t("Save")}</Button></>}>
    <div className="two"><Field label={t("Full name")}><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field><Field label={t("Role or team (optional)")}><input value={role} maxLength={80} onChange={(e) => setRole(e.target.value)} /></Field></div>
    <section><h4>{t("Face photos")} <span className="count">{s.photos.length}</span></h4><p className="dim">{t("Remove photos that are blurred or show somebody else: they cause wrong names.")}</p>{thumbs(s.photos)}<PhotoInput add={async (p) => { await call("POST", `/api/staff/${s.id}/photos`, { photos: p }); say("Photos added."); }} /></section>
    {s.references.length > 0 && <section><h4>{t("Confirmed by you, not trained")} <span className="count">{s.references.length}</span></h4>{thumbs(s.references)}</section>}
    {visits && <PersonDialog who={s.id} name={s.name} from={plus(today(), -29)} to={today()} onClose={() => setVisits(false)} />}
  </Dialog>;
}

/** Faces of the last 3 days, photos of one person together. */
function Seen({ r, staff }: { r: ReturnType<typeof useData<FaceGroup[]>>; staff: Person[] }) {
  const [open, setOpen] = useState<FaceGroup | null>(null);
  if (r.error) return <Trouble text={r.error} again={r.reload} />;
  if (!r.data) return <p className="dim">{t("Loading…")}</p>;
  if (!r.data.length) return <Empty icon="staff" title={t("No new faces in the last 3 days.")}><p>{t("Faces show up here when people walk past a counting camera.")}</p></Empty>;
  const gone = async (g: FaceGroup) => { if (!await ask(t("Delete all these photos of this person?"), t("Delete"))) return; await call("POST", "/api/faces/remove", { ids: g.records }); say("Photos deleted."); };
  return <><p className="dim">{t("The last 3 days. Add a face to a staff member to have it recognised.")}</p><div className="seen">{r.data.map((g) => <article key={g.key}>
    <div className="thumbs">{g.photos.slice(0, 4).map((p) => <Pic key={p.file} file={p.file} />)}</div>
    <div><strong>{g.guess ? t("Looks like {name}", { name: g.guess.name }) : t("Not recognised")}</strong><small className="dim">{g.cameras.join(", ")} · {ago(g.last)} · {photosText(g.photos.length)}</small></div>
    <div className="row"><Button kind="main" icon="plus" onClick={() => setOpen(g)}>{t("Add to staff")}</Button><Button kind="quiet" icon="hide" aria-label={t("Hide")} title={t("Not staff: hide")} onClick={async () => { await call("POST", "/api/faces/hide", { ids: g.records }); say("Hidden."); }} /><Button kind="quiet" icon="trash" aria-label={t("Delete")} title={t("Delete")} onClick={() => gone(g)} /></div>
  </article>)}</div>{open && <AddFaces g={open} staff={staff} onClose={() => setOpen(null)} />}</>;
}
function AddFaces({ g, staff, onClose }: { g: FaceGroup; staff: Person[]; onClose: () => void }) {
  const [use, setUse] = useState(() => g.photos.slice(0, 6).map((p) => p.file)), [who, setWho] = useState(staff.find((s) => s.name === g.guess?.name)?.id ?? (staff.length ? "" : "new")), [name, setName] = useState(""), [role, setRole] = useState(""), [agree, setAgree] = useState(false), fresh = who === "new";
  const save = async () => {
    if (fresh) await call("POST", "/api/staff", { name, role, consent: agree, faces: use }); else await call("POST", `/api/staff/${who}/photos`, { faces: use });
    say(fresh ? "Person added." : "Photos added."); onClose();
  };
  return <Dialog title={t("Add to staff")} onClose={onClose} foot={<><Button onClick={onClose}>{t("Cancel")}</Button><Button kind="main" disabled={!use.length || !who || (fresh && (!name.trim() || !agree))} onClick={save}>{fresh ? t("Add person") : use.length === 1 ? t("Add 1 photo") : t("Add {n} photos", { n: use.length })}</Button></>}>
    <section><p className="dim">{t("Keep only clear photos of this one person.")}</p><div className="thumbs large">{g.photos.map((p) => <button type="button" key={p.file} title={`${p.camera}, ${hm(p.at)}`} aria-pressed={use.includes(p.file)} onClick={() => setUse(use.includes(p.file) ? use.filter((x) => x !== p.file) : [...use, p.file])}><Pic file={p.file} /></button>)}</div></section>
    <Field label={t("Who is this?")}><select value={who} onChange={(e) => setWho(e.target.value)}><option value="">{t("Choose…")}</option><option value="new">{t("+ New person")}</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
    {fresh && <><Field label={t("Full name")}><input value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} /></Field><Field label={t("Role or team (optional)")}><input value={role} maxLength={80} onChange={(e) => setRole(e.target.value)} /></Field><label className="tick"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />{t(CONSENT)}</label></>}
  </Dialog>;
}
