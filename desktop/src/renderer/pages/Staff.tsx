import { useCallback, useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import Button from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import { Card, CardHeader } from "@/components/ui/Card";
import { EmptyState, Skeleton } from "@/components/ui/Feedback";
import { useToast } from "@/components/ui/Toast";
import { usePrefs } from "@/lib/prefs";
import { media } from "@/lib/data";

type Staff = { id: string; name: string; role?: string; photos: string[]; added: string };
type FaceGroup = { key: string; records: string[]; photos: { path: string; camera: string; at: string }[]; cameras: string[];
  first: string; last: string; guess: { name: string; score: number | null } | null };
const photoUrl = (p: string) => media(`/faces/${p}`);

/** A photo from the file picker / camera -> JPEG data URL, longest side at most 800 px (keeps uploads small). */
async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.88);
}

export default function StaffPage() {
  const { t, lang } = usePrefs();
  const toast = useToast();
  const [list, setList] = useState<Staff[] | null>(null);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [groups, setGroups] = useState<FaceGroup[] | null>(null);
  const [off, setOff] = useState<Record<string, boolean>>({});   // camera photos the user un-ticked
  const [camFaces, setCamFaces] = useState<string[]>([]);       // camera photos picked for the person being enrolled
  const [faceBusy, setFaceBusy] = useState("");
  const [editId, setEditId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/staff");
    if (r.ok) setList(((await r.json()) as { staff: Staff[] }).staff);
  }, []);
  const loadFaces = useCallback(async () => {
    const r = await fetch("/api/staff/faces");
    if (r.ok) setGroups(((await r.json()) as { groups: FaceGroup[] }).groups);
  }, []);
  useEffect(() => { load(); loadFaces(); }, [load, loadFaces]);

  /** A person seen by the cameras: give the ticked photos to a staff member, start a new person with them, or hide them. */
  const chosen = (g: FaceGroup) => g.photos.map((p) => p.path).filter((p) => !off[p]);
  const pickGroup = async (g: FaceGroup, to: string) => {
    const sel = chosen(g);
    if (to !== "hide" && !sel.length) { toast("info", t("fSelectSome")); return; }
    if (to === "new") {
      setCamFaces(sel.slice(0, 40));
      setPhotos([]);
      if (g.guess?.name && !name) setName("");
      toast("info", t("fUseNew"));
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setFaceBusy(g.key);
    const r = await fetch("/api/staff/faces", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(to === "hide" ? { records: g.records, photos: g.photos.map((p) => p.path), hide: true } : { photos: sel, staff: to }) });
    const j = await r.json().catch(() => ({}));
    setFaceBusy("");
    if (!r.ok) { toast("error", j.error ?? "Error"); return; }
    if (to !== "hide") {
      toast("success", t("fAdded").replace("{n}", String(j.added ?? sel.length)), list?.find((x) => x.id === to)?.name);
      if (j.skipped) toast("info", t("fSkipped").replace("{n}", String(j.skipped)));
      load();
    }
    loadFaces();
  };

  /** Deletes camera photos for good: whole sightings (records) and/or single photos. */
  const deleteFaces = async (records: string[], paths: string[], busyKey: string) => {
    setFaceBusy(busyKey);
    const r = await fetch("/api/staff/faces", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ records, photos: paths, delete: true }) });
    const j = await r.json().catch(() => ({}));
    setFaceBusy("");
    if (!r.ok) { toast("error", j.error ?? "Error"); return; }
    toast("success", t("fDeleted").replace("{n}", String(j.deleted ?? paths.length)));
    setCamFaces((c) => c.filter((p) => !paths.includes(p)));
    loadFaces();
  };
  /** The ticked photos of a group; when all are ticked, the whole sighting goes (including photos not shown). */
  const deleteGroup = (g: FaceGroup) => {
    const sel = chosen(g);
    if (!sel.length) { toast("info", t("fSelectSome")); return; }
    if (!window.confirm(t("fDeleteQ").replace("{n}", String(sel.length)))) return;
    deleteFaces(sel.length === g.photos.length ? g.records : [], sel, g.key);
  };
  const deleteAll = () => {
    if (!groups?.length || !window.confirm(t("fDeleteAllQ").replace("{n}", String(groups.length)))) return;
    deleteFaces(groups.flatMap((g) => g.records), groups.flatMap((g) => g.photos.map((p) => p.path)), "*");
  };

  const pick = async (files: FileList | null) => {
    if (!files) return;
    const add = [...files].filter((f) => f.type.startsWith("image/"));
    if (photos.length + add.length > 5) { toast("info", t("sTooMany")); return; }
    setPhotos([...photos, ...(await Promise.all(add.map(shrink)))]);
  };

  const save = async () => {
    if (!name.trim()) { toast("info", t("sNeedName")); return; }
    if (!photos.length && !camFaces.length) { toast("info", t("sNeedPhoto")); return; }
    if (!consent) { toast("info", t("sNeedConsent")); return; }
    setBusy(true);
    const r = await fetch("/api/staff", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, role, consent, photos, faces: camFaces }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { toast("error", j.error ?? "Error"); return; }
    toast("success", t("sSaved"), name);
    setName(""); setRole(""); setPhotos([]); setCamFaces([]); setConsent(false);
    load(); loadFaces();
  };

  const remove = async (s: Staff) => {
    if (!window.confirm(t("sDeleteQ").replace("{name}", s.name))) return;
    const r = await fetch(`/api/staff/${s.id}`, { method: "DELETE" });
    if (r.ok) { toast("success", t("sRemoved"), s.name); load(); } else toast("error", "Error");
  };

  const edit = (s: Staff) => {
    setEditId(s.id); setName(s.name); setRole(s.role ?? ""); setPhotos([]); setCamFaces([]);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const cancelEdit = () => { setEditId(null); setName(""); setRole(""); setPhotos([]); setCamFaces([]); };
  const saveEdit = async () => {
    if (!editId || !name.trim()) { toast("info", t("sNeedName")); return; }
    setBusy(true);
    const r = await fetch(`/api/staff/${editId}`, { method: "PATCH", body: JSON.stringify({ name, role }) });
    let ok = r.ok;
    if (ok && photos.length) ok = (await fetch(`/api/staff/${editId}/photos`, { method: "POST", body: JSON.stringify({ photos }) })).ok;
    setBusy(false);
    if (!ok) { toast("error", "Error"); return; }
    toast("success", t("sSaved"), name); cancelEdit(); load();
  };
  const delPhoto = async (s: Staff, f: string) => {
    const r = await fetch(`/api/staff/${s.id}/photos/${f}`, { method: "DELETE" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { toast("error", j.error ?? "Error"); return; }
    load();
  };

  const field = "field w-full";
  return (
    <div className="space-y-6">
      <PageHeader title={t("staff")} icon="userCheck" eyebrow={t("sEyebrow")} description={t("sDesc")} />

      <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
        <Card>
          <CardHeader title={editId ? t("sEditTitle") : t("sAdd")} icon="user" />
          <div className="space-y-4 px-5 pb-5">
            <label className="block space-y-1.5 text-sm font-medium">{t("sName")}
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className={field} autoComplete="off" />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">{t("sRole")}
              <input value={role} onChange={(e) => setRole(e.target.value)} maxLength={80} className={field} autoComplete="off" />
            </label>
            <div className="space-y-2">
              <p className="text-sm font-medium">{t("sPhotos")}</p>
              <div className="flex flex-wrap gap-2">
                {photos.map((p, i) => (
                  <span key={i} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p} alt="" className="h-16 w-16 rounded-lg object-cover ring-1 ring-line" />
                    <button type="button" onClick={() => setPhotos(photos.filter((_, j) => j !== i))} aria-label={t("sDelete")}
                      className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-fg text-panel"><Icon name="x" size={11} /></button>
                  </span>))}
                {camFaces.map((id) => (
                  <span key={id} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photoUrl(id)} alt="" className="h-16 w-16 rounded-lg object-cover ring-2 ring-[var(--accent)]" />
                    <button type="button" onClick={() => setCamFaces(camFaces.filter((x) => x !== id))} aria-label={t("sDelete")}
                      className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-fg text-panel"><Icon name="x" size={11} /></button>
                  </span>))}
                {photos.length < 5 && (
                  <label className="grid h-16 w-16 cursor-pointer place-items-center rounded-lg border border-dashed border-line-strong text-faint hover:text-fg">
                    <Icon name="camera" size={18} />
                    <input type="file" accept="image/*" capture="user" multiple className="sr-only" onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
                  </label>)}
              </div>
            </div>
            {editId && (() => { const cur = list?.find((x) => x.id === editId); return cur ? (
              <div className="space-y-1.5"><p className="text-sm font-medium">{t("sCurrentPhotos")}</p>
                <div className="flex flex-wrap gap-2">{cur.photos.map((f) => (
                  <span key={f} className="relative"><img src={media(`/staff/${f}`)} alt="" className="h-14 w-14 rounded-lg object-cover ring-1 ring-line" />
                    <button type="button" onClick={() => delPhoto(cur, f)} aria-label={t("sDelete")}
                      className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-fg text-panel"><Icon name="x" size={11} /></button></span>))}
                </div></div>) : null; })()}
            {!editId && <label className="flex items-start gap-2.5 text-[13px] text-muted">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
              {t("sConsent")}
            </label>}
            {editId ? <div className="flex gap-2"><Button variant="ghost" className="flex-1" onClick={cancelEdit}>{t("cancel")}</Button>
              <Button className="flex-1" icon="check" loading={busy} onClick={saveEdit}>{t("suSave")}</Button></div>
              : <Button className="w-full" icon="check" loading={busy} onClick={save}>{busy ? t("sSaving") : t("sSave")}</Button>}
            <p className="flex items-start gap-2 text-xs text-muted"><Icon name="shield" size={14} className="mt-px shrink-0" />{t("sPrivacy")}</p>
          </div>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader title={t("staff")} icon="users" count={list?.length || undefined} />
          {list === null ? <div className="space-y-2 px-5 pb-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
            : list.length === 0 ? <EmptyState icon="userCheck" title={t("sNone")} description={t("sNoneSub")} />
            : (
              <ul className={`grid gap-3 px-5 pb-5 sm:grid-cols-2 ${list.length > 10 ? "scroll-panel max-h-[65vh] overflow-y-auto" : ""}`}>
                {list.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 rounded-xl p-3 ring-1 ring-line">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={media(`/staff/${s.photos[0]}`)} alt={s.name} className="h-12 w-12 rounded-full object-cover ring-1 ring-line" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{s.name}</p>
                      <p className="truncate text-xs text-muted">{s.role ? `${s.role} · ` : ""}{s.photos.length} {t("sPhotosN")} · {t("sAdded")}{" "}
                        {new Date(s.added).toLocaleDateString(lang === "gu" ? "gu-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" })}</p>
                    </div>
                    <Button size="sm" variant="ghost" icon="edit" onClick={() => edit(s)} aria-label={`${t("suEdit")} ${s.name}`} />
                    <Button size="sm" variant="ghost" icon="x" onClick={() => remove(s)} aria-label={`${t("sDelete")} ${s.name}`} />
                  </li>))}
              </ul>)}
        </Card>
      </div>

      <Card className="overflow-hidden">
        <CardHeader title={t("fTitle")} icon="camera" count={groups?.length || undefined} description={t("fSub")}
          actions={groups?.length ? <Button variant="outline" size="sm" icon="trash" loading={faceBusy === "*"} disabled={!!faceBusy}
            onClick={deleteAll} className="hover:!border-bad/40 hover:!bg-bad/10 hover:!text-bad">{t("fDeleteAll")}</Button> : undefined} />
        {groups === null ? <div className="grid gap-3 px-5 pb-5 lg:grid-cols-2">{[0, 1].map((i) => <Skeleton key={i} className="h-48" />)}</div>
          : groups.length === 0 ? <EmptyState icon="camera" title={t("fNone")} description={t("fNoneSub")} />
          : (
            <ul className={`grid gap-4 px-5 pb-5 lg:grid-cols-2 ${groups.length > 6 ? "scroll-panel max-h-[80vh] overflow-y-auto" : ""}`}>
              {groups.map((g) => {
                const sel = chosen(g).length;
                const when = (iso: string) => new Date(iso).toLocaleString(lang === "gu" ? "gu-IN" : "en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
                return (
                  <li key={g.key} className="space-y-3 rounded-xl p-3.5 ring-1 ring-line">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <p className="text-sm font-semibold">{g.guess ? `${t("fLooksLike")} ${g.guess.name}` : t("fNoGuess")}</p>
                      <p className="text-[11px] text-muted">{g.cameras.join(", ")} · {when(g.first)}{g.last !== g.first ? ` – ${when(g.last)}` : ""}</p>
                    </div>
                    <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                      {g.photos.map((p) => {
                        const on = !off[p.path];
                        return (
                          <div key={p.path} className="group/ph relative">
                            <button type="button" onClick={() => setOff({ ...off, [p.path]: on })} aria-pressed={on}
                              title={`${p.camera} · ${when(p.at)}`} className="relative block w-full">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={photoUrl(p.path)} alt="" loading="lazy"
                                className={`aspect-square w-full rounded-lg object-cover ring-2 transition ${on ? "ring-[var(--accent)]" : "opacity-40 ring-line grayscale"}`} />
                              <span className={`absolute right-1 top-1 grid h-4 w-4 place-items-center rounded-full text-white ${on ? "bg-[var(--accent)]" : "bg-fg/40"}`}>
                                {on && <Icon name="check" size={10} />}
                              </span>
                            </button>
                            <button type="button" onClick={() => deleteFaces([], [p.path], g.key)} disabled={!!faceBusy}
                              title={t("fDeletePhoto")} aria-label={t("fDeletePhoto")}
                              className="absolute left-1 top-1 grid h-6 w-6 place-items-center rounded-md bg-black/60 text-white opacity-100 transition hover:bg-bad focus-visible:opacity-100 disabled:opacity-40 sm:opacity-0 sm:group-hover/ph:opacity-100">
                              <Icon name="trash" size={12} />
                            </button>
                          </div>);
                      })}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="shrink-0 text-xs text-muted">{t("fSelected").replace("{n}", String(sel)).replace("{t}", String(g.photos.length))}</span>
                      <select className="field min-w-0 flex-1 !py-1.5 text-sm" value="" disabled={faceBusy === g.key}
                        onChange={(e) => e.target.value && pickGroup(g, e.target.value)} aria-label={t("fThisIs")}>
                        <option value="">{t("fThisIs")}</option>
                        {(list ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}{g.guess?.name === s.name ? " ✓" : ""}</option>)}
                        <option value="new">{t("fNewPerson")}</option>
                        <option value="hide">{t("fHide")}</option>
                      </select>
                      <Button variant="outline" size="sm" icon="trash" onClick={() => deleteGroup(g)} disabled={!!faceBusy}
                        loading={faceBusy === g.key} title={t("fDeleteQ").replace("{n}", String(sel))}
                        className="shrink-0 hover:!border-bad/40 hover:!bg-bad/10 hover:!text-bad">{t("fDelete")}</Button>
                    </div>
                  </li>);
              })}
            </ul>)}
      </Card>
    </div>
  );
}
