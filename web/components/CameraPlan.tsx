"use client";
// The camera plan on the AI & reports page: the camera's description turned into what the system will do there
// (server/cameraPlan.ts). "Make camera plan" asks the AI (one call, nothing saved), the person reads the plan in plain
// words and clicks "Use this" (saves the description and the plan together). Nothing changes until then.
import { useState } from "react";
import Button from "@/components/ui/Button";
import Badge from "@/components/ui/Badge";
import Icon from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import { usePrefs } from "@/lib/prefs";
import type { UiKey } from "@/lib/i18n";

type Win = { name: string; from: string; to: string; days: string[] };
export type Plan = {
  area: string; windows: Win[]; eating: string; drinking: string; alerts: Record<string, boolean>;
  focus: string[]; cannot: string[]; questions: string[]; checks: { code: string; name?: string }[];
};
export type PlanState = "none" | "current" | "stale";
const ALL_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

async function call(method: string, body?: unknown, query = "") {
  const r = await fetch(`/api/manage/ai/plan${query}`, { method, headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "Error");
  return j;
}

/** "Mon–Sat", "Mon, Fri", "every day" */
function daysText(days: string[], t: (k: UiKey) => string) {
  const idx = days.map((d) => ALL_DAYS.indexOf(d)).filter((i) => i >= 0).sort((a, b) => a - b);
  const name = (i: number) => t(`day_${ALL_DAYS[i]}` as UiKey);
  if (idx.length === 7) return t("planEveryDay");
  const run = idx.length > 2 && idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  return run ? `${name(idx[0])}–${name(idx[idx.length - 1])}` : idx.map(name).join(", ");
}

/** The plan in plain words: exactly what the system will do (built from the checked plan, not written by the AI). */
function PlanView({ plan }: { plan: Plan }) {
  const { t } = usePrefs();
  const lines: { icon: "check" | "clock" | "utensils" | "bell" | "file"; text: string }[] = [];
  lines.push({ icon: "check", text: t("planArea").replace("{a}", t(`area_${plan.area}` as UiKey)) });
  for (const w of plan.windows)
    lines.push({ icon: "clock", text: t("planWindow").replace("{name}", t(`planWin_${w.name}` as UiKey))
      .replace("{from}", w.from).replace("{to}", w.to).replace("{days}", daysText(w.days, t)) });
  const meal = (what: "Eat" | "Drink", mode: string) => t(`plan${what}_${mode}` as UiKey);
  lines.push({ icon: "utensils", text: meal("Eat", plan.eating) });
  lines.push({ icon: "utensils", text: meal("Drink", plan.drinking) });
  const lunch = plan.windows.find((w) => w.name === "lunch");
  if (lunch && plan.area !== "lunch") lines.push({ icon: "file", text: t("planLunchPage").replace("{from}", lunch.from).replace("{to}", lunch.to) });
  for (const [k, v] of Object.entries(plan.alerts ?? {}))
    lines.push({ icon: "bell", text: t(v ? "planAlertOn" : "planAlertOff").replace("{a}", t(`planAlert_${k}` as UiKey)) });
  return (
    <div className="space-y-3">
      <ul className="space-y-1.5 text-sm">
        {lines.map((l, i) => <li key={i} className="flex gap-2"><span className="mt-0.5 text-accent"><Icon name={l.icon} size={14} /></span>{l.text}</li>)}
      </ul>
      {plan.focus.length > 0 && <div className="text-sm"><p className="font-semibold">{t("planFocus")}</p>
        <ul className="ml-5 list-disc text-muted">{plan.focus.map((x) => <li key={x}>{x}</li>)}</ul></div>}
      {(plan.questions.length > 0 || plan.checks.length > 0) && (
        <div className="rounded-lg bg-warn/10 px-3 py-2 text-sm ring-1 ring-warn/30">
          <p className="flex items-center gap-1.5 font-semibold text-warn"><Icon name="alert" size={14} />{t("planUnclear")}</p>
          <ul className="ml-5 list-disc">
            {plan.checks.map((c, i) => <li key={`c${i}`}>{t(`planCheck_${c.code}` as UiKey).replace("{name}", t(`planWin_${c.name ?? "lunch"}` as UiKey))}</li>)}
            {plan.questions.map((q) => <li key={q}>{q}</li>)}
          </ul>
        </div>)}
      {plan.cannot.length > 0 && (
        <div className="rounded-lg bg-subtle px-3 py-2 text-sm ring-1 ring-line">
          <p className="flex items-center gap-1.5 font-semibold"><Icon name="info" size={14} />{t("planCannot")}</p>
          <ul className="ml-5 list-disc text-muted">{plan.cannot.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>)}
    </div>);
}

export default function CameraPlan({ camera, notes, plan, state, onSaved }: {
  camera: string; notes: { description: string; look_out_for: string }; plan: Plan | null; state: PlanState; onSaved: () => void;
}) {
  const { t } = usePrefs();
  const toast = useToast();
  const [draft, setDraft] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<"" | "make" | "use" | "remove">("");
  const run = async (what: "make" | "use" | "remove", fn: () => Promise<void>) => {
    setBusy(what);
    try { await fn(); } catch (e) { toast("error", (e as Error).message); }
    setBusy("");
  };
  const make = () => run("make", async () => setDraft((await call("POST", { camera, ...notes })).plan));
  const use = () => run("use", async () => {
    await call("PUT", { camera, ...notes, plan: draft });
    toast("success", t("planSaved"), t("planSavedSub"));
    setDraft(null); onSaved();
  });
  const remove = () => run("remove", async () => {
    if (!window.confirm(t("planRemoveQ"))) return;
    await call("DELETE", undefined, `?camera=${encodeURIComponent(camera)}`);
    toast("success", t("planRemoved")); onSaved();
  });

  return (
    <div className="mt-3 rounded-xl bg-panel p-3.5 ring-1 ring-line">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold">{t("planTitle")}
          {state === "current" && <Badge tone="good" dot>{t("planInUse")}</Badge>}
          {state === "stale" && <Badge tone="warn" dot title={t("planStaleSub")}>{t("planStale")}</Badge>}
          {state === "none" && <Badge tone="neutral">{t("planNone")}</Badge>}
        </p>
        <div className="flex flex-wrap gap-2">
          {plan && !draft && <Button size="sm" variant="ghost" icon="trash" loading={busy === "remove"} disabled={!!busy} onClick={remove}>{t("planRemove")}</Button>}
          {!draft && <Button size="sm" variant={state === "current" ? "outline" : "secondary"} icon="spark" loading={busy === "make"} disabled={!!busy}
            onClick={make}>{plan ? t("planRemake") : t("planMake")}</Button>}
        </div>
      </div>
      {!draft && !plan && <p className="mt-1.5 text-xs text-muted">{t("planHint")}</p>}
      {!draft && plan && <div className="mt-3"><PlanView plan={plan} /></div>}
      {draft && (
        <div className="mt-3 space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">{t("planDraft")}</p>
          <PlanView plan={draft} />
          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            <Button size="sm" icon="check" loading={busy === "use"} disabled={!!busy} onClick={use}>{t("planUse")}</Button>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setDraft(null)}>{t("planDiscard")}</Button>
          </div>
        </div>)}
    </div>);
}
