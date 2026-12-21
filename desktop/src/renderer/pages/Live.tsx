// Camera analysis (from web/components/LiveAnalysis.tsx): every AI camera live with boxes; per person: name or Unknown,
// sitting / standing, action, objects near them; detected objects; today's figures. "Identify" an unknown person.
import { useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { media, usePoll } from "@/lib/data";
import PageHeader from "@/components/ui/PageHeader";
import { MetaChip } from "@/components/StatusPill";
import Icon from "@/components/ui/Icon";
import LiveImg from "@/components/LiveImg";
import Button, { ButtonLink } from "@/components/ui/Button";
import IdentifyPerson from "@/components/IdentifyPerson";
import { useToast } from "@/components/ui/Toast";

type Person = { id: number; person_no?: number | null; name: string | null; posture?: string; doing?: string; action?: string;
  near: string[]; talking: boolean; minutes: number; idle: boolean };
type Today = { samples: number; people_avg: number; peak: number; working_pct: number; sitting_pct: number; standing_pct: number;
  phone_pct: number; eating_pct: number; talking_pct: number };
type LiveCam = { id: string; name: string; area: string; today: Today;
  live: { in_cabin: number; peak_today: number; fps: number; camera_error: string | null; objects: Record<string, number>; people: Person[] } | null };

const cap = (s?: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl bg-subtle/60 px-3 py-2.5 ring-1 ring-line">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className="num text-lg font-bold leading-tight">{value}</p>
      {sub && <p className="text-[11px] text-muted">{sub}</p>}
    </div>
  );
}
function Bar({ label, pct, tone }: { label: string; pct: number; tone: string }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs"><span className="text-muted">{label}</span><span className="num font-semibold">{pct}%</span></div>
      <div className="h-2 overflow-hidden rounded-full bg-subtle ring-1 ring-line"><div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, pct)}%` }} /></div>
    </div>
  );
}

export default function LivePage() {
  const { t } = usePrefs();
  const toast = useToast();
  const [d] = usePoll<{ cameras: LiveCam[]; starting: string[] }>("/api/live", 2500);
  const [ident, setIdent] = useState<{ src: string; cam: string } | null>(null);

  /** Freeze the person's live crop as a picture, then open the Identify dialog on it. */
  const identify = async (cam: string, p: Person) => {
    try {
      const r = await fetch(media(`/ai/${cam}/person/${p.id}.jpg`));
      if (!r.ok) throw new Error();
      const b = await r.blob();
      const src = await new Promise<string>((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(b); });
      setIdent({ src, cam });
    } catch { toast("info", t("lvGone")); }
  };

  const cams = d?.cameras ?? [];
  return (
    <div className="space-y-6">
      <PageHeader title={t("liveAnalysis")} icon="activity" eyebrow={cams.length ? t("liveNow") : t("standby")} description={t("liveDesc")}
        meta={<MetaChip><Icon name="eye" size={13} />{t("aiOnCams")}: {cams.length ? cams.map((c) => c.name).join(", ") : t("noneOn")}</MetaChip>} />

      {d && !cams.length && (
        <div className="card flex flex-wrap items-center gap-3 px-5 py-6 text-sm text-muted">
          <span className="flex-1">{d.starting.length ? `${t("aiStarting")} ${d.starting.join(", ")}` : t("aiOff")}</span>
          <ButtonLink href="#/cameras" size="sm" icon="grid">{t("cameras")}</ButtonLink>
        </div>
      )}

      <div className="grid gap-5 2xl:grid-cols-2">
        {cams.map((c) => {
          const lv = c.live, td = c.today;
          const objs = Object.entries(lv?.objects ?? {}).sort((a, b) => b[1] - a[1]);
          return (
            <div key={c.id} className="card overflow-hidden">
              <div className="grid lg:grid-cols-[1.4fr_1fr]">
                <div className="relative aspect-video w-full overflow-hidden bg-black">
                  <LiveImg src={media(`/ai/${c.id}/video`)} alt={c.name} className="absolute inset-0 h-full w-full object-contain" />
                  <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-full bg-brand-grad px-2.5 py-0.5 text-[11px] font-bold text-white shadow-brand">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />{t("live")}</span>
                  {lv?.camera_error && <span className="absolute inset-x-3 bottom-3 rounded-lg bg-bad/90 px-3 py-1.5 text-xs text-white">{lv.camera_error}</span>}
                </div>
                <div className="space-y-3 p-4">
                  <div className="flex items-center gap-2">
                    <h2 className="flex-1 text-[15px] font-bold tracking-tight">{c.name}</h2>
                    {lv && <span className="text-[11px] text-muted">{lv.fps} fps</span>}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <Figure label={t("lvNow")} value={String(lv?.in_cabin ?? "–")} />
                    <Figure label={t("lvPeak")} value={String(Math.max(td.peak, lv?.peak_today ?? 0))} />
                    <Figure label={t("lvAvg")} value={String(td.people_avg)} />
                  </div>
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-muted">{t("lvToday")}</p>
                    <Bar label={t("lvWorking")} pct={td.working_pct} tone="bg-accent" />
                    <Bar label={t("lvSitting")} pct={td.sitting_pct} tone="bg-good" />
                    <Bar label={t("lvStanding")} pct={td.standing_pct} tone="bg-warn" />
                    <p className="text-[11px] text-muted">{t("lvShareNote").replace("{n}", String(td.samples))} · {t("lvPhone")} {td.phone_pct}% · {t("lvEating")} {td.eating_pct}% · {t("lvTalking")} {td.talking_pct}%</p>
                  </div>
                </div>
              </div>
              <div className="space-y-3 border-t border-line p-4">
                {!lv ? <p className="text-xs text-muted">{t("waitingData")}</p>
                  : !lv.people.length ? <p className="text-xs text-muted">{t("lvNobody")}</p> : (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {lv.people.map((p) => (
                      <li key={p.id} className="flex items-center gap-2.5 rounded-xl bg-subtle/50 px-2.5 py-2 ring-1 ring-line">
                        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-semibold ring-1 ring-line ${p.name ? "bg-accent text-accent-fg" : "bg-panel"}`}>
                          {p.name ? p.name.slice(0, 1).toUpperCase() : (p.person_no ?? "?")}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-semibold leading-tight">{p.name ?? t("lvUnknown")}
                            {!p.name && p.person_no ? <span className="font-normal text-muted"> · {t("person")} {p.person_no}</span> : null}</span>
                          <span className="block truncate text-xs text-muted">
                            {[cap(p.posture), cap(p.doing || p.action), p.talking ? t("lvTalking") : "", p.idle ? t("lvIdle") : ""].filter(Boolean).join(" · ") || "—"}</span>
                          {p.near.length > 0 && <span className="block truncate text-[11px] text-faint">{t("lvNear")}: {p.near.join(", ")}</span>}
                        </span>
                        {!p.name && <Button size="sm" variant="ghost" icon="user" onClick={() => identify(c.id, p)}>{t("lvIdentify")}</Button>}
                      </li>))}
                  </ul>)}
                {objs.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 border-t border-line pt-3">
                    {objs.map(([k, n]) => <span key={k} className="inline-flex items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5 text-xs ring-1 ring-line">{k}<span className="num font-semibold text-muted">×{n}</span></span>)}
                  </div>)}
              </div>
            </div>
          );
        })}
      </div>
      {ident && <IdentifyPerson src={ident.src} onClose={() => setIdent(null)} onDone={() => setIdent(null)} />}
    </div>
  );
}
