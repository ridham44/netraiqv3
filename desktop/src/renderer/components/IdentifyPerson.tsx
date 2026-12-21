// "Who is this?" for an unknown-person notification: pick an enrolled staff member or add a new person.
// The face is cropped from the alert's snapshot here in the browser (the user can drag a box around it) and sent to
// POST /api/notifications/<id>, which adds it to that person's face photos and marks the notification as identified.
import { useEffect, useMemo, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import Segmented from "@/components/ui/Segmented";
import { usePrefs } from "@/lib/prefs";
import { useToast } from "@/components/ui/Toast";
import { media } from "@/lib/data";

export type Identified = { staff_id: string; name: string };

type Staff = { id: string; name: string; role?: string; photos: string[] };
type Box = { x: number; y: number; w: number; h: number };    // fractions of the picture, 0..1
const MAX_PHOTOS = 40;                                   // per person, as on the server
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** The head area of the person's box (the camera AI draws the whole body), as fractions of the picture. */
function headOf(box: number[] | undefined, nw: number, nh: number): Box | null {
  if (!box || box.length !== 4 || !nw || !nh) return null;
  const [x1, y1, x2, y2] = box, bw = x2 - x1, bh = y2 - y1;
  if (bw <= 0 || bh <= 0) return null;
  const l = clamp((x1 - bw * 0.15) / nw), r = clamp((x2 + bw * 0.15) / nw);
  const t = clamp((y1 - bh * 0.1) / nh), b = clamp((y1 + bh * 0.5) / nh);
  return r - l > 0.01 && b - t > 0.01 ? { x: l, y: t, w: r - l, h: b - t } : null;
}

/** Crops the picture to the box (or keeps it whole) and returns a JPEG data URL, enlarged so small faces can be found. */
export async function cropJpeg(src: string, sel: Box | null): Promise<string> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const nw = img.naturalWidth, nh = img.naturalHeight;
  const s = sel ?? { x: 0, y: 0, w: 1, h: 1 };
  const sx = Math.round(s.x * nw), sy = Math.round(s.y * nh);
  const sw = Math.max(1, Math.round(s.w * nw)), sh = Math.max(1, Math.round(s.h * nh));
  const k = Math.min(Math.max(1, 480 / Math.max(sw, sh)), 1600 / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.round(sw * k);
  c.height = Math.round(sh * k);
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.92);
}

/** src: the picture to crop the face from (a live crop of the person, frozen as a data URL); box: the person's box in it. */
export default function IdentifyPerson({ src, box, onClose, onDone, preselect, exclude }: {
  src: string | null; box?: number[]; onClose: () => void; onDone: (who: Identified) => void;
  preselect?: string | null;      // a staff member's name to start with (e.g. "yes, this is Ridham: train")
  exclude?: string | null;        // a staff member it is NOT (e.g. "no, this is a different person")
}) {
  const { t } = usePrefs();
  const toast = useToast();
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [q, setQ] = useState("");
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<Box | null>(null);
  const [auto, setAuto] = useState<Box | null>(null);       // the box the camera AI gave, as the starting selection
  const wrap = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/staff").then((r) => r.ok ? r.json() : { staff: [] })
      .then((d: { staff?: Staff[] }) => {
        if (!live) return;
        const list = (d.staff ?? []).filter((p) => !exclude || p.name !== exclude).sort((a, b) => a.name.localeCompare(b.name));
        setStaff(list);
        if (!list.length) setMode("new");
        const pre = preselect ? list.find((p) => p.name === preselect) : undefined;
        if (pre) setPick(pre.id);
      }).catch(() => live && setStaff([]));
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [busy, onClose]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (staff ?? []).filter((p) => !s || p.name.toLowerCase().includes(s) || (p.role ?? "").toLowerCase().includes(s));
  }, [staff, q]);

  // drag on the picture to select the face
  const at = (e: React.PointerEvent) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    wrap.current!.setPointerCapture(e.pointerId);
    drag.current = at(e);
  };
  const move = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const p = at(e), o = drag.current;
    setSel({ x: Math.min(o.x, p.x), y: Math.min(o.y, p.y), w: Math.abs(p.x - o.x), h: Math.abs(p.y - o.y) });
  };
  const up = () => {
    drag.current = null;
    setSel((s) => s && (s.w < 0.02 || s.h < 0.02) ? auto : s);   // a click, not a drag: keep the previous box
  };

  const save = async () => {
    if (!src) return;
    if (mode === "existing" && !pick) { toast("info", t("nIdPick")); return; }
    if (mode === "new" && !name.trim()) { toast("info", t("sNeedName")); return; }
    if (mode === "new" && !consent) { toast("info", t("sNeedConsent")); return; }
    setBusy(true);
    try {
      const photo = await cropJpeg(src, sel);
      const body = mode === "existing" ? { photo, staff_id: pick } : { photo, name: name.trim(), role: role.trim(), consent: true };
      const r = await fetch("/api/identify", { method: "POST", body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { toast("error", d.error ?? "Error"); return; }
      toast("success", t("nIdDone").replace("{name}", d.identified.name));
      onDone(d.identified);
    } catch {
      toast("error", "Error");
    } finally {
      setBusy(false);
    }
  };

  const field = "field w-full";
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true"
      aria-label={t("nIdTitle")} onClick={() => !busy && onClose()}>
      <div className="card flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-line px-5 py-3">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-accent/10 text-accent"><Icon name="user" size={16} /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-bold">{t("nIdTitle")}</h2>
            <p className="text-xs text-muted">{t("nIdSub")}</p>
          </div>
          <Button size="sm" variant="ghost" icon="x" onClick={onClose} disabled={busy} aria-label={t("close")} />
        </div>

        <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto p-5 md:grid-cols-[1.25fr_1fr]">
          <div className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">{t("nIdFace")}</p>
              {sel && <button type="button" onClick={() => setSel(null)} className="text-xs font-medium text-accent hover:underline">{t("nIdReset")}</button>}
            </div>
            {src ? (
              <div className="rounded-lg bg-black">
                <div ref={wrap} className="relative mx-auto w-fit cursor-crosshair touch-none select-none"
                  onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src} alt={t("nSnapshot")} draggable={false} className="block max-h-[50vh] w-auto max-w-full"
                    onLoad={(e) => {
                      const b = headOf(box, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
                      setAuto(b);
                      setSel((s) => s ?? b);
                    }} />
                  {sel && (
                    <div className="pointer-events-none absolute rounded-sm ring-2 ring-accent shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
                      style={{ left: `${sel.x * 100}%`, top: `${sel.y * 100}%`, width: `${sel.w * 100}%`, height: `${sel.h * 100}%` }} />)}
                </div>
              </div>
            ) : <div className="grid aspect-video place-items-center rounded-lg bg-subtle text-faint"><Icon name="user" size={32} /></div>}
            <p className="flex items-start gap-1.5 text-xs text-muted"><Icon name="info" size={13} className="mt-px shrink-0" />{t("nIdFaceHint")}</p>
          </div>

          <div className="min-w-0 space-y-4">
            <Segmented value={mode} onChange={setMode} label={t("nIdTitle")}
              options={[{ value: "existing", label: t("nIdExisting") }, { value: "new", label: t("nIdNew") }]} />

            {mode === "existing" ? (
              <div className="space-y-2">
                <label className="relative block">
                  <span className="sr-only">{t("nIdSearch")}</span>
                  <Icon name="search" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("nIdSearch")} className={`${field} pl-9`} autoComplete="off" />
                </label>
                <div role="radiogroup" aria-label={t("nIdPick")} className="scroll-panel max-h-[38vh] space-y-1 overflow-y-auto pr-1">
                  {staff === null ? <p className="py-6 text-center text-sm text-muted">…</p>
                    : !staff.length ? <p className="py-6 text-center text-sm text-muted">{t("nIdNoStaff")}</p>
                    : !shown.length ? <p className="py-6 text-center text-sm text-muted">{t("nIdNoMatch")}</p>
                    : shown.map((p) => {
                      const on = pick === p.id, full = p.photos.length >= MAX_PHOTOS;
                      return (
                        <button key={p.id} type="button" role="radio" aria-checked={on} disabled={full} onClick={() => setPick(p.id)}
                          className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left ring-1 transition-colors disabled:opacity-50 ${
                            on ? "bg-accent/10 ring-accent" : "ring-transparent hover:bg-subtle"}`}>
                          {p.photos[0]
                            // eslint-disable-next-line @next/next/no-img-element
                            ? <img src={media(`/staff/${encodeURIComponent(p.photos[0])}`)} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-line" />
                            : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-subtle text-faint"><Icon name="user" size={15} /></span>}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{p.name}</span>
                            <span className="block truncate text-xs text-muted">{[p.role, t("nIdPhotos").replace("{n}", String(p.photos.length))].filter(Boolean).join(" · ")}</span>
                          </span>
                          {on && <Icon name="checkCircle" size={17} className="shrink-0 text-accent" />}
                        </button>);
                    })}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <label className="block space-y-1.5 text-sm font-medium">{t("sName")}
                  <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className={field} autoComplete="off" autoFocus />
                </label>
                <label className="block space-y-1.5 text-sm font-medium">{t("sRole")}
                  <input value={role} onChange={(e) => setRole(e.target.value)} maxLength={80} className={field} autoComplete="off" />
                </label>
                <label className="flex items-start gap-2.5 text-[13px] text-muted">
                  <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
                  {t("sConsent")}
                </label>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="ghost" onClick={onClose} disabled={busy}>{t("cancel")}</Button>
          <Button icon="check" loading={busy} onClick={save} disabled={!src}>{t("nIdSave")}</Button>
        </div>
      </div>
    </div>
  );
}
