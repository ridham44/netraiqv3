"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { api, useCameras, useSite, GW_BASE, type Camera } from "@/lib/data";
import PageHeader from "@/components/ui/PageHeader";
import { MetaChip } from "@/components/StatusPill";
import Button, { ButtonLink } from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import { Spinner } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import Switch from "@/components/ui/Switch";
import Segmented from "@/components/ui/Segmented";

type GwCam = { key: string; name: string; device: string; ai: boolean; can_ai: boolean; can_live?: boolean; snap_age: number | null; snap_err: string | null; has_snap: boolean };
type Gw = { cams: GwCam[]; max_ai: number; mem_free_mb: number };
type Live = { in_cabin: number; objects: number; updated: number };

/** Snapshot that swaps only when the next picture has loaded (no flicker). */
function Snap({ src, alt }: { src: string | null; alt: string }) {
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (!src) return;
    const im = new Image();
    im.onload = () => setShown(src);
    im.src = src;
  }, [src]);
  return shown
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={shown} alt={alt} className="absolute inset-0 h-full w-full object-cover" />
    : <div className="absolute inset-0 grid place-items-center text-white/60"><Spinner size={18} /></div>;
}

export default function CamerasPage() {
  const { t: tr } = usePrefs();
  const toast = useToast();
  const { cameras: CAMERAS, loaded } = useCameras();
  const site = useSite(10_000);
  const base = site?.online ? GW_BASE : null;
  const [gw, setGw] = useState<Gw | null>(null);
  const [gwErr, setGwErr] = useState(false);
  const [live, setLive] = useState<Record<string, Live>>({});
  const [tick, setTick] = useState(0);
  const [sel, setSel] = useState<string[] | null>(null);       // user's pending choice; null = follow the Pi
  const [applying, setApplying] = useState<{ cams: string[]; since: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  // camera list + AI state from the edge devices (relayed by the API), and live numbers of the AI cameras
  const poll = useCallback(async () => {
    if (base) {
      const g = await api<Gw>(`${base}/api/cams`);
      if (g) { setGw(g); setGwErr(false); } else setGwErr(true);
    }
    const data = await api<{ device_id: string; in_cabin: number; objects_now: Record<string, number> | null; updated_at: string }[]>("/api/live-cabin");
    if (!data) return;
    const m: Record<string, Live> = {};
    for (const x of data)
      m[x.device_id] = { in_cabin: x.in_cabin, objects: Object.values(x.objects_now ?? {}).reduce((a, b) => a + b, 0), updated: new Date(x.updated_at).getTime() };
    setLive(m);
  }, [base]);
  // poll fast while cameras are being switched on, so they show up as soon as the edge device has them running
  const switching = applying !== null;
  useEffect(() => {
    poll();
    const p = setInterval(poll, switching ? 1500 : 3000), s = setInterval(() => setTick((k) => k + 1), 1000), n = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(p); clearInterval(s); clearInterval(n); };
  }, [poll, switching]);

  const aiNow = useMemo(() => (gw?.cams ?? []).filter((c) => c.ai).map((c) => c.key), [gw]);
  const chosen = sel ?? aiNow;
  const dirty = sel !== null && (sel.length !== aiNow.length || sel.some((k) => !aiNow.includes(k)));
  const maxAi = gw?.max_ai ?? 0;

  // finished applying when the Pi reports exactly the requested cameras (or after 2 minutes)
  useEffect(() => {
    if (!applying) return;
    const done = applying.cams.length === aiNow.length && applying.cams.every((k) => aiNow.includes(k));
    if (done || now - applying.since > 120e3) {
      setApplying(null); setSel(null);
      toast(done ? "success" : "info", done ? tr("aiUpdated") : tr("stillSwitching"), done ? undefined : tr("checkAgain"));
    }
  }, [applying, aiNow, now, toast, tr]);

  const toggle = (key: string) => {
    const cur = chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key];
    if (cur.length > maxAi) { toast("info", tr("atMost").replace("{n}", String(maxAi))); return; }
    setSel(cur);
  };
  const apply = async () => {
    const r = await fetch("/api/ai-cameras", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cams: chosen }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { toast("error", j.error ?? tr("sendFailed")); return; }
    setApplying({ cams: chosen, since: Date.now() });
  };

  const gwOnline = !!base && !gwErr;
  const gwCam = (k: string) => gw?.cams.find((c) => c.key === k);
  const openCam = CAMERAS.find((c) => c.key === open);

  return (
    <div className="space-y-6">
      <PageHeader title={tr("cameras")} icon="grid" eyebrow={`${CAMERAS.length} ${tr("camsEyebrow")}`}
        description={tr("camsDesc").replace("{n}", String(maxAi))}
        meta={<>
          <MetaChip tone={gwOnline ? undefined : "bad"}><Icon name={gwOnline ? "camera" : "wifiOff"} size={13} />
            {gwOnline ? `${(gw?.cams ?? []).filter((c) => c.snap_age != null && c.snap_age < 30).length} ${tr("camsLive")}` : tr("gwOffline")}</MetaChip>
          <MetaChip><Icon name="spark" size={13} />{tr("aiOnOf").replace("{a}", String(aiNow.length)).replace("{n}", String(maxAi))}</MetaChip>
        </>} />

      {(dirty || applying) && (
        <div className="card fade-up flex flex-wrap items-center gap-3 border-accent/30 bg-accent/[0.04] px-5 py-3.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-tint text-accent"><Icon name="spark" size={16} /></span>
          <p className="flex-1 text-sm">
            {applying ? tr("switching")
              : <>{tr("aiWillRun")} <b>{chosen.length ? chosen.map((k) => CAMERAS.find((c) => c.key === k)?.name).join(", ") : tr("noCams")}</b>.</>}
          </p>
          {!applying && <Button variant="ghost" size="sm" onClick={() => setSel(null)}>{tr("cancel")}</Button>}
          <Button size="sm" icon="check" loading={!!applying} onClick={apply}>{tr("apply")}</Button>
        </div>
      )}

      {loaded && !CAMERAS.length && (
        <div className="card flex flex-wrap items-center gap-3 px-5 py-8 text-sm text-muted">
          <Icon name="camera" size={16} />
          <span className="flex-1">{tr("noCamerasYet")}</span>
          <ButtonLink href="/setup" size="sm" icon="plus">{tr("setupCameras")}</ButtonLink>
        </div>
      )}
      {CAMERAS.length > 0 && !base && <div className="card flex items-center gap-3 px-5 py-8 text-sm text-muted"><Spinner size={14} />{tr("waitingGw")}</div>}

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {CAMERAS.map((c) => {
          const g = gwCam(c.key);
          const on = chosen.includes(c.key);
          const running = !!g?.ai;
          const lv = live[c.id];
          const fresh = !!lv && now - lv.updated < 60e3;
          const stale = g?.snap_age == null || g.snap_age > 30;
          // AI cameras show the Pi's annotated live feed (boxes + "standing, on laptop"...); others the snapshot
          const src = !base ? null : running ? `${base}/ai/${c.key}/video` : g?.has_snap ? `${base}/snap/${c.key}.jpg?t=${tick}` : null;
          return (
            <div key={c.key} className={`card group overflow-hidden transition-shadow duration-200 hover:shadow-md ${on ? "ring-2 ring-accent/60" : ""}`}>
              <button type="button" onClick={() => setOpen(c.key)} className="relative block aspect-video w-full overflow-hidden bg-black" aria-label={`${tr("open")} ${c.name}`}>
                {src ? (!running && g?.has_snap ? <Snap src={src} alt={c.name} />
                  // eslint-disable-next-line @next/next/no-img-element
                  : <img src={src} alt={c.name} className="absolute inset-0 h-full w-full object-cover" />)
                  : <div className="absolute inset-0 grid place-items-center px-4 text-center text-xs text-white/60">
                      {tr("noPicture")}</div>}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/60 to-transparent" />
                <span className="pointer-events-none absolute inset-0 grid place-items-center opacity-0 transition-opacity group-hover:opacity-100">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1.5 text-xs font-medium text-white backdrop-blur"><Icon name="maximize" size={13} />{tr("open")}</span>
                </span>
                {running && <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-brand-grad px-2.5 py-0.5 text-[11px] font-bold text-white shadow-brand"><Icon name="spark" size={11} />{tr("aiLive")}</span>}
                {g?.has_snap && stale && <span className="absolute right-2.5 top-2.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white/85 backdrop-blur">{g?.snap_err ? tr("camOffline") : tr("camWaiting")}</span>}
                {running && fresh && (
                  <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur">
                    <Icon name="users" size={11} />{Math.round(lv.in_cabin)} {tr("people")} · {lv.objects} {tr("objects")}</span>)}
              </button>
              <div className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{c.name}</p>
                  <p className="truncate text-xs text-muted">{running && !fresh ? tr("aiStarting") : c.hint}</p>
                </div>
                <span className="text-xs font-medium text-muted">AI</span>
                <Switch checked={on} disabled={!!applying || !gw || g?.can_ai === false} onChange={() => toggle(c.key)} label={`AI ${c.name}`} />
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-xs text-muted">
        {tr("camsFoot")}
      </p>

      {openCam && (
        <Viewer cam={openCam} base={base} running={!!gwCam(openCam.key)?.ai} canLive={!!gwCam(openCam.key)?.can_live} hasSnap={!!gwCam(openCam.key)?.has_snap} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}

function Viewer({ cam, base, running, canLive, hasSnap, onClose }:
  { cam: Camera; base: string | null; running: boolean; canLive: boolean; hasSnap: boolean; onClose: () => void }) {
  const { t: tr } = usePrefs();
  type Mode = "ai" | "live" | "snap";
  const [picked, setMode] = useState<Mode | null>(null);
  // AI view if the AI runs, else the camera's own live video, else stills
  const modes: Mode[] = [...(running ? ["ai" as const] : []), ...(canLive ? ["live" as const] : []), ...(hasSnap ? ["snap" as const] : [])];
  const mode: Mode = picked && modes.includes(picked) ? picked : modes[0] ?? "snap";
  const label: Record<Mode, string> = { ai: tr("aiView"), live: tr("liveView"), snap: tr("snapshot") };
  const [t, setT] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const i = setInterval(() => setT((x) => x + 1), 1000);
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => { clearInterval(i); window.removeEventListener("keydown", k); };
  }, [onClose]);
  const src = !base ? null : mode === "ai" ? `${base}/ai/${cam.key}/video` : mode === "live" ? `${base}/live/${cam.key}`
    : hasSnap ? `${base}/snap/${cam.key}.jpg?t=${t}` : null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={cam.name} onClick={onClose}>
      <div className="card w-full max-w-5xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
          <h2 className="flex-1 text-[15px] font-bold">{cam.name} <span className="font-normal text-muted">· {cam.hint}</span></h2>
          {modes.length > 1 && (
            <Segmented label={tr("view")} value={mode} onChange={setMode} options={modes.map((m) => ({ value: m, label: label[m] }))} />
          )}
          <Button size="sm" variant="ghost" icon="maximize" onClick={() => box.current?.requestFullscreen?.().catch(() => {})}>{tr("fullScreen")}</Button>
          <Button size="sm" variant="ghost" icon="x" onClick={onClose} aria-label={tr("close")} />
        </div>
        <div ref={box} className="relative aspect-video w-full bg-black">
          {src
            // eslint-disable-next-line @next/next/no-img-element
            ? <img key={src.split("?")[0]} src={src} alt={cam.name} className="absolute inset-0 h-full w-full object-contain" />
            : <div className="absolute inset-0 grid place-items-center text-sm text-white/60">{tr("noPictureAvail")}</div>}
        </div>
        {!running && <p className="px-5 py-3 text-xs text-muted">{tr(mode === "live" ? "liveOnly" : "snapOnly")}</p>}
      </div>
    </div>
  );
}
