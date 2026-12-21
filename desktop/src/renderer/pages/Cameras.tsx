// All cameras (from web/app/cameras/page.tsx): live pictures, AI on/off per camera, a viewer. Pictures come from this PC.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { api, media, send } from "@/lib/data";
import PageHeader from "@/components/ui/PageHeader";
import { MetaChip } from "@/components/StatusPill";
import Button, { ButtonLink } from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import LiveImg from "@/components/LiveImg";
import { Spinner } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import Switch from "@/components/ui/Switch";
import Segmented from "@/components/ui/Segmented";

export type CamInfo = { key: string; id: string; name: string; hint: string; kind: string; ai_on: boolean; can_ai: boolean; ai: boolean;
  has_snap: boolean; snap_age: number | null; snap_err: string | null; can_live: boolean; area: string };
type Gw = { cameras: CamInfo[]; max_ai: number };
type Live = { in_cabin: number; objects: number };

/** Snapshot that swaps only when the next picture has loaded (no flicker). */
function Snap({ src, alt }: { src: string | null; alt: string }) {
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (!src) return;
    const im = new Image();
    im.onload = () => setShown(src);
    im.src = src;
  }, [src]);
  return shown ? <img src={shown} alt={alt} className="absolute inset-0 h-full w-full object-cover" />
    : <div className="absolute inset-0 grid place-items-center text-white/60"><Spinner size={18} /></div>;
}

export default function CamerasPage() {
  const { t: tr } = usePrefs();
  const toast = useToast();
  const [gw, setGw] = useState<Gw | null>(null);
  const [live, setLive] = useState<Record<string, Live>>({});
  const [tick, setTick] = useState(0);
  const [sel, setSel] = useState<string[] | null>(null);
  const [applying, setApplying] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const poll = useCallback(async () => {
    const g = await api<Gw>("/api/cameras");
    if (g) setGw(g);
    const l = await api<{ cameras: { id: string; live: { in_cabin: number; objects: Record<string, number> } | null }[] }>("/api/live");
    if (l) setLive(Object.fromEntries(l.cameras.filter((c) => c.live).map((c) => [c.id,
      { in_cabin: c.live!.in_cabin, objects: Object.values(c.live!.objects).reduce((a, b) => a + b, 0) }])));
  }, []);
  useEffect(() => {
    poll();
    const p = setInterval(poll, 3000), s = setInterval(() => setTick((k) => k + 1), 5000);
    return () => { clearInterval(p); clearInterval(s); };
  }, [poll]);

  const CAMERAS = gw?.cameras ?? [];
  const aiNow = useMemo(() => CAMERAS.filter((c) => c.ai_on).map((c) => c.key), [CAMERAS]);
  const chosen = sel ?? aiNow;
  const dirty = sel !== null && (sel.length !== aiNow.length || sel.some((k) => !aiNow.includes(k)));
  const maxAi = gw?.max_ai ? gw.max_ai : Infinity;       // 0 = no limit
  const running = CAMERAS.filter((c) => c.ai).length;

  const toggle = (key: string) => {
    const cur = chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key];
    if (cur.length > maxAi) { toast("info", tr("atMost").replace("{n}", String(maxAi))); return; }
    setSel(cur);
  };
  const apply = async () => {
    setApplying(true);
    const r = await send("POST", "/api/ai-cameras", { cams: chosen });
    setApplying(false);
    if (!r.ok) { toast("error", r.data.error ?? tr("sendFailed")); return; }
    setSel(null);
    toast("success", tr("aiUpdated"), tr("switching"));
    poll();
  };
  const openCam = CAMERAS.find((c) => c.key === open);

  return (
    <div className="space-y-6">
      <PageHeader title={tr("cameras")} icon="grid" eyebrow={`${CAMERAS.length} ${tr("camsEyebrow")}`}
        description={maxAi === Infinity ? tr("camsDescAll") : tr("camsDesc").replace("{n}", String(maxAi))}
        meta={<>
          <MetaChip><Icon name="camera" size={13} />{CAMERAS.filter((c) => c.ai || (c.snap_age != null && c.snap_age < 30)).length} {tr("camsLive")}</MetaChip>
          <MetaChip><Icon name="spark" size={13} />{maxAi === Infinity ? tr("aiOnCount").replace("{a}", String(running)) : tr("aiOnOf").replace("{a}", String(running)).replace("{n}", String(maxAi))}</MetaChip>
        </>} />

      {dirty && (
        <div className="card fade-up flex flex-wrap items-center gap-3 border-accent/30 bg-accent/[0.04] px-5 py-3.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-tint text-accent"><Icon name="spark" size={16} /></span>
          <p className="flex-1 text-sm">{tr("aiWillRun")} <b>{chosen.length ? chosen.map((k) => CAMERAS.find((c) => c.key === k)?.name).join(", ") : tr("noCams")}</b>.</p>
          <Button variant="ghost" size="sm" onClick={() => setSel(null)}>{tr("cancel")}</Button>
          <Button size="sm" icon="check" loading={applying} onClick={apply}>{tr("apply")}</Button>
        </div>
      )}

      {gw && !CAMERAS.length && (
        <div className="card flex flex-wrap items-center gap-3 px-5 py-8 text-sm text-muted">
          <Icon name="camera" size={16} />
          <span className="flex-1">{tr("noCamerasYet")}</span>
          <ButtonLink href="#/setup" size="sm" icon="plus">{tr("setupCameras")}</ButtonLink>
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {CAMERAS.map((c) => {
          const on = chosen.includes(c.key), lv = live[c.id];
          const stale = c.snap_age == null || c.snap_age > 30;
          const src = c.ai ? media(`/ai/${c.key}/video`) : c.has_snap ? media(`/snap/${c.key}.jpg?t=${tick}`) : null;
          return (
            <div key={c.key} className={`card group overflow-hidden transition-shadow duration-200 hover:shadow-md ${on ? "ring-2 ring-accent/60" : ""}`}>
              <button type="button" onClick={() => setOpen(c.key)} className="relative block aspect-video w-full overflow-hidden bg-black" aria-label={`${tr("open")} ${c.name}`}>
                {src ? (!c.ai ? <Snap src={src} alt={c.name} /> : <LiveImg src={src} alt={c.name} className="absolute inset-0 h-full w-full object-cover" />)
                  : <div className="absolute inset-0 grid place-items-center px-4 text-center text-xs text-white/60">{c.snap_err ?? tr("noPicture")}</div>}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/60 to-transparent" />
                {c.ai && <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-brand-grad px-2.5 py-0.5 text-[11px] font-bold text-white shadow-brand"><Icon name="spark" size={11} />{tr("aiLive")}</span>}
                {!c.ai && c.has_snap && stale && <span className="absolute right-2.5 top-2.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white/85 backdrop-blur">{c.snap_err ? tr("camOffline") : tr("camWaiting")}</span>}
                {c.ai && lv && (
                  <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur">
                    <Icon name="users" size={11} />{Math.round(lv.in_cabin)} {tr("people")} · {lv.objects} {tr("objects")}</span>)}
              </button>
              <div className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{c.name}</p>
                  <p className="truncate text-xs text-muted">{c.ai_on && !c.ai ? tr("aiStarting") : c.hint}</p>
                </div>
                <span className="text-xs font-medium text-muted">AI</span>
                <Switch checked={on} disabled={applying || !c.can_ai} onChange={() => toggle(c.key)} label={`AI ${c.name}`} />
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted">{tr("camsFoot")}</p>
      {openCam && <Viewer cam={openCam} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Viewer({ cam, onClose }: { cam: CamInfo; onClose: () => void }) {
  const { t: tr } = usePrefs();
  type Mode = "ai" | "live" | "snap";
  const [picked, setMode] = useState<Mode | null>(null);
  const modes: Mode[] = [...(cam.ai ? ["ai" as const] : []), ...(cam.can_live && !cam.ai ? ["live" as const] : []), ...(cam.has_snap ? ["snap" as const] : [])];
  const mode: Mode = picked && modes.includes(picked) ? picked : modes[0] ?? "snap";
  const label: Record<Mode, string> = { ai: tr("aiView"), live: tr("liveView"), snap: tr("snapshot") };
  const [t, setT] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const i = setInterval(() => setT((x) => x + 1), 2000);
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => { clearInterval(i); window.removeEventListener("keydown", k); };
  }, [onClose]);
  const src = mode === "ai" ? media(`/ai/${cam.key}/video`) : mode === "live" ? media(`/live/${cam.key}`) : cam.has_snap ? media(`/snap/${cam.key}.jpg?t=${t}`) : null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={cam.name} onClick={onClose}>
      <div className="card w-full max-w-5xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
          <h2 className="flex-1 text-[15px] font-bold">{cam.name} <span className="font-normal text-muted">· {cam.hint}</span></h2>
          {modes.length > 1 && <Segmented label={tr("view")} value={mode} onChange={setMode} options={modes.map((m) => ({ value: m, label: label[m] }))} />}
          <Button size="sm" variant="ghost" icon="maximize" onClick={() => box.current?.requestFullscreen?.().catch(() => {})}>{tr("fullScreen")}</Button>
          <Button size="sm" variant="ghost" icon="x" onClick={onClose} aria-label={tr("close")} />
        </div>
        <div ref={box} className="relative aspect-video w-full bg-black">
          {src ? <LiveImg key={src.split("?")[0]} src={src} alt={cam.name} className="absolute inset-0 h-full w-full object-contain" />
            : <div className="absolute inset-0 grid place-items-center text-sm text-white/60">{tr("noPictureAvail")}</div>}
        </div>
        {!cam.ai && <p className="px-5 py-3 text-xs text-muted">{tr(mode === "live" ? "liveOnly" : "snapOnly")}</p>}
      </div>
    </div>
  );
}
