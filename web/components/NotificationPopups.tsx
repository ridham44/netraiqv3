"use client";
// In-website pop-ups for new camera-AI notifications, shown on every page (the provider sits in the root layout).
// Fire and fall stay until closed; unknown person and smoking close by themselves after 30 s.
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/components/ui/Icon";
import { usePrefs } from "@/lib/prefs";
import { time } from "@/lib/format";
import { KIND, snapshotUrl, type Notice } from "@/lib/notifications";

const AUTO_CLOSE_MS = 30_000;
const SHOW = 3;                                   // cards on screen at once; the rest are counted

const TONE = {
  bad: { ring: "border-bad/40", icon: "bg-bad/10 text-bad" },
  warn: { ring: "border-warn/40", icon: "bg-warn/10 text-warn" },
  accent: { ring: "border-accent/30", icon: "bg-accent/10 text-accent" },
} as const;

export default function NotificationPopups({ items, close }: { items: Notice[]; close: (id: string | "all") => void }) {
  const { t } = usePrefs();
  const router = useRouter();

  // the quieter kinds close by themselves 30 s after they appeared; fire / fall wait for a click
  const shownAt = useRef(new Map<string, number>());
  useEffect(() => {
    const now = Date.now();
    for (const a of items) if (!shownAt.current.has(a.id)) shownAt.current.set(a.id, now);
    const timers = items.filter((a) => KIND[a.kind]?.tone !== "bad")
      .map((a) => setTimeout(() => close(a.id), Math.max(0, AUTO_CLOSE_MS - (now - (shownAt.current.get(a.id) ?? now)))));
    return () => timers.forEach(clearTimeout);
  }, [items, close]);

  if (!items.length) return null;
  const more = items.length - SHOW;

  return (
    <div role="region" aria-label={t("nNewToast")} aria-live="assertive"
      className="pointer-events-none fixed inset-x-3 top-3 z-[70] flex flex-col items-end gap-2 sm:left-auto sm:right-5 lg:top-16">
      {items.slice(0, SHOW).map((a) => {
        const k = KIND[a.kind] ?? KIND.unknown_person;
        const tone = TONE[k.tone];
        const snap = snapshotUrl(a);
        const open = () => { close(a.id); router.push(`/notifications?open=${encodeURIComponent(a.id)}`); };
        return (
          <div key={a.id} role="alert"
            className={`toast-in pointer-events-auto w-full max-w-sm overflow-hidden rounded-2xl border-2 ${tone.ring} bg-panel shadow-xl`}>
            <div className="flex gap-3 p-3.5">
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${tone.icon}`}><Icon name={k.icon} size={18} /></span>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">{t("nNewToast")} · {time(a.at)}</p>
                <p className="mt-0.5 text-sm font-semibold leading-snug">{t(k.title).replace("{cam}", a.camera)}</p>
                {a.detail && <p className="mt-0.5 line-clamp-2 text-[13px] text-muted">{a.detail}</p>}
              </div>
              <button type="button" onClick={() => close(a.id)} aria-label={t("nPopDismiss")}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-faint hover:bg-subtle hover:text-fg">
                <Icon name="x" size={14} />
              </button>
            </div>
            {snap && (
              <button type="button" onClick={open} className="block w-full bg-black/80" aria-label={t("nPopView")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={snap} alt={t("nSnapshot")} className="mx-auto max-h-40 w-full object-contain" />
              </button>
            )}
            <div className="flex justify-end gap-2 border-t border-line px-3.5 py-2.5">
              <button type="button" onClick={() => close(a.id)}
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-muted hover:bg-subtle hover:text-fg">{t("nPopDismiss")}</button>
              <button type="button" onClick={open}
                className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-accent-fg hover:bg-accent-hover">{t("nPopView")}</button>
            </div>
          </div>
        );
      })}
      {more > 0 && (
        <div className="pointer-events-auto flex w-full max-w-sm items-center justify-between rounded-xl border border-line bg-panel px-3.5 py-2 text-sm shadow-lg">
          <button type="button" onClick={() => { close("all"); router.push("/notifications"); }}
            className="font-medium text-accent hover:underline">{t("nPopMore").replace("{n}", String(more))}</button>
          <button type="button" onClick={() => close("all")} className="text-muted hover:text-fg">{t("nPopDismissAll")}</button>
        </div>
      )}
    </div>
  );
}
