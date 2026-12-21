"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import Button from "@/components/ui/Button";
import Badge from "@/components/ui/Badge";
import Segmented from "@/components/ui/Segmented";
import { Card, CardHeader } from "@/components/ui/Card";
import { EmptyState, Skeleton } from "@/components/ui/Feedback";
import { useToast } from "@/components/ui/Toast";
import { usePrefs } from "@/lib/prefs";
import { useMe } from "@/lib/me";
import type { UiKey } from "@/lib/i18n";
import Icon from "@/components/ui/Icon";
import { Md } from "@/components/dashboard/Dashboard";
import { PROMPT_EXAMPLES } from "@/lib/promptExamples";
import CameraPlan, { type Plan, type PlanState } from "@/components/CameraPlan";

// AI & reports: what the AI is told about this organisation. Three parts, saved separately:
//   1. the organisation (description, behaviour goals, what to look out for)
//   2. each camera (what it sees, what to look out for there)
//   3. the report prompts per kind (the platform's rules are always added under them)
// The edge device gets all of it within 15 seconds and uses it for the next report or question.
type Kind = "report" | "lunch" | "conference" | "ask";
const KINDS: Kind[] = ["report", "lunch", "conference", "ask"];
type Cam = { id: string; name: string; enabled: boolean; area: string; description: string; look_out_for: string;
  plan: Plan | null; plan_state: PlanState };
type Data = {
  organisation: string;
  profile: { description: string; goals: string; look_out_for: string };
  prompts: Record<Kind, string | null>; defaults: Record<Kind, string>; fixed: Record<Kind, string>; cameras: Cam[];
};

async function send(body: unknown) {
  const r = await fetch("/api/manage/ai", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "Error");
}

export default function AiSettingsPage() {
  const { t } = usePrefs();
  const me = useMe();
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const editor = me?.role === "owner" || me?.role === "admin";

  const load = useCallback(async () => {
    const r = await fetch("/api/manage/ai", { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (r.ok) { setD(j); setErr(null); } else setErr(j.error ?? "Error");
  }, []);
  useEffect(() => { if (editor) load(); }, [editor, load]);

  if (me && !editor) return <div className="card"><EmptyState icon="shield" title={t("aiTitle")} description={t("aiNoAccess")} /></div>;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title={t("aiTitle")} icon="spark" eyebrow={t("navManage")} description={t("aiDesc")} />
      {err && <div className="card"><EmptyState icon="alert" title={err} /></div>}
      {!d ? <div className="space-y-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)}</div> : (<>
        <Organisation d={d} onSaved={() => { toast("success", t("aiSaved")); load(); }} />
        <Cameras d={d} onSaved={() => { toast("success", t("aiSaved")); load(); }} />
        <Prompts d={d} onSaved={(m) => { toast("success", m); load(); }} />
      </>)}
    </div>);
}

const area = "field w-full min-h-[96px] resize-y py-2 leading-relaxed";
const label = "space-y-1.5 text-sm font-medium";

function Organisation({ d, onSaved }: { d: Data; onSaved: () => void }) {
  const { t } = usePrefs();
  const toast = useToast();
  const [f, setF] = useState(d.profile);
  const [busy, setBusy] = useState(false);
  const dirty = f.description !== d.profile.description || f.goals !== d.profile.goals || f.look_out_for !== d.profile.look_out_for;
  const save = async () => {
    setBusy(true);
    try { await send(f); onSaved(); } catch (e) { toast("error", (e as Error).message); }
    setBusy(false);
  };
  return (
    <Card>
      <CardHeader title={`1. ${t("aiOrg")}`} icon="layers" description={t("aiOrgDesc")} />
      <div className="space-y-4 px-5 pb-5">
        <label className={label}><span>{t("aiDescLabel")}</span>
          <textarea className={area} maxLength={4000} value={f.description} placeholder={t("aiDescPh")}
            onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        <label className={label}><span>{t("aiGoals")}</span>
          <textarea className={area} maxLength={4000} value={f.goals} placeholder={t("aiGoalsPh")}
            onChange={(e) => setF({ ...f, goals: e.target.value })} /></label>
        <label className={label}><span>{t("aiLook")}</span>
          <textarea className={area} maxLength={4000} value={f.look_out_for} placeholder={t("aiLookPh")}
            onChange={(e) => setF({ ...f, look_out_for: e.target.value })} /></label>
        <Button icon="check" loading={busy} disabled={!dirty} onClick={save}>{t("aiSave")}</Button>
      </div>
    </Card>);
}

function Cameras({ d, onSaved }: { d: Data; onSaved: () => void }) {
  const { t } = usePrefs();
  const toast = useToast();
  const cams = useMemo(() => d.cameras.filter((c) => c.enabled), [d.cameras]);
  const [notes, setNotes] = useState<Record<string, { description: string; look_out_for: string }>>(
    () => Object.fromEntries(d.cameras.map((c) => [c.id, { description: c.description, look_out_for: c.look_out_for }])));
  const [busy, setBusy] = useState(false);
  const changed = cams.filter((c) => notes[c.id]?.description !== c.description || notes[c.id]?.look_out_for !== c.look_out_for);
  const set = (id: string, k: "description" | "look_out_for", v: string) => setNotes((n) => ({ ...n, [id]: { ...n[id], [k]: v } }));
  const save = async () => {
    setBusy(true);
    try { await send({ cameras: changed.map((c) => ({ id: c.id, ...notes[c.id] })) }); onSaved(); }
    catch (e) { toast("error", (e as Error).message); }
    setBusy(false);
  };
  return (
    <Card>
      <CardHeader title={`2. ${t("aiCams")}`} icon="camera" count={cams.length || undefined} description={t("aiCamsDesc")} />
      <div className="space-y-4 px-5 pb-5">
        {cams.length === 0 && <p className="text-sm text-muted">{t("aiNoCams")}</p>}
        {cams.map((c) => (
          <div key={c.id} className="rounded-xl bg-subtle p-4 ring-1 ring-line">
            <p className="mb-3 flex items-center gap-2 font-medium">{c.name}
              <Badge tone="neutral">{t(`area_${c.area}` as UiKey)}</Badge></p>
            <div className="grid gap-3 md:grid-cols-2">
              <label className={label}><span>{t("aiCamSees")}</span>
                <textarea className={`${area} bg-panel`} maxLength={4000} value={notes[c.id]?.description ?? ""} placeholder={t("aiCamSeesPh")}
                  onChange={(e) => set(c.id, "description", e.target.value)} /></label>
              <label className={label}><span>{t("aiCamLook")}</span>
                <textarea className={`${area} bg-panel`} maxLength={4000} value={notes[c.id]?.look_out_for ?? ""} placeholder={t("aiCamLookPh")}
                  onChange={(e) => set(c.id, "look_out_for", e.target.value)} /></label>
            </div>
            <CameraPlan camera={c.id} notes={notes[c.id] ?? { description: "", look_out_for: "" }} plan={c.plan} state={c.plan_state} onSaved={onSaved} />
          </div>))}
        {cams.length > 0 && <Button icon="check" loading={busy} disabled={!changed.length} onClick={save}>
          {t("aiSaveCams")}{changed.length ? ` (${changed.length})` : ""}</Button>}
      </div>
    </Card>);
}

function Prompts({ d, onSaved }: { d: Data; onSaved: (msg: string) => void }) {
  const { t } = usePrefs();
  const toast = useToast();
  const [kind, setKind] = useState<Kind>("report");
  const current = (k: Kind) => d.prompts[k] ?? d.defaults[k];
  const [text, setText] = useState<Record<Kind, string>>(() => Object.fromEntries(KINDS.map((k) => [k, current(k)])) as Record<Kind, string>);
  const [busy, setBusy] = useState(false);
  const custom = d.prompts[kind] !== null;
  const dirty = text[kind] !== current(kind);
  type Preview = { status?: string; title?: string; summary?: string; markdown?: string; question?: string; error?: string;
    cost_usd?: number | null; from?: string; to?: string };
  const [preview, setPreview] = useState<{ kind: Kind; waiting: boolean; result: Preview | null } | null>(null);
  const loadExample = (prompt: string) => {
    if (text[kind] !== current(kind) && !window.confirm(t("aiExampleQ"))) return;
    setText((x) => ({ ...x, [kind]: prompt }));
  };
  const runPreview = async () => {
    setPreview({ kind, waiting: true, result: null });
    try {
      const r = await fetch("/api/manage/ai/preview", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, prompt: text[kind] }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? "Error");
      for (let i = 0; i < 80; i++) {                       // the edge device picks it up within ~10 s; the AI then writes
        await new Promise((res) => setTimeout(res, 3000));
        const p = await (await fetch(`/api/manage/ai/preview?id=${j.id}`, { cache: "no-store" })).json().catch(() => ({}));
        if (p.done) { setPreview({ kind, waiting: false, result: p }); return; }
      }
      throw new Error(t("aiPreviewSlow"));
    } catch (e) { setPreview({ kind, waiting: false, result: { status: "failed", error: (e as Error).message } }); }
  };
  const shown = preview?.kind === kind ? preview : null;
  const save = async (reset: boolean, msg: string) => {
    setBusy(true);
    try {
      await send(reset ? { prompts: { [kind]: null }, max_tokens: { [kind]: null } } : { prompts: { [kind]: text[kind] } });
      if (reset) setText((x) => ({ ...x, [kind]: d.defaults[kind] }));
      onSaved(msg);
    } catch (e) { toast("error", (e as Error).message); }
    setBusy(false);
  };
  return (
    <Card>
      <CardHeader title={`3. ${t("aiPrompts")}`} icon="file" description={t("aiPromptsDesc")} />
      <div className="space-y-4 px-5 pb-5">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented label={t("aiPrompts")} value={kind} onChange={setKind}
            options={KINDS.map((k) => ({ value: k, label: t(`aiKind_${k}` as UiKey) }))} />
          <Badge tone={custom ? "accent" : "neutral"}>{custom ? t("aiCustom") : t("aiDefault")}</Badge>
        </div>
        <div className="grid gap-3 rounded-xl bg-subtle p-4 text-sm ring-1 ring-line md:grid-cols-2">
          <div><p className="mb-1 font-medium">{t("aiCanChange")}</p>
            <ul className="list-disc space-y-0.5 pl-5 text-muted">{t("aiCanChangeList").split("|").map((x) => <li key={x}>{x}</li>)}</ul></div>
          <div><p className="mb-1 font-medium">{t("aiAlwaysKept")}</p>
            <ul className="list-disc space-y-0.5 pl-5 text-muted">{t("aiAlwaysKeptList").split("|").map((x) => <li key={x}>{x}</li>)}</ul></div>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium">{t("aiExamples")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {PROMPT_EXAMPLES[kind].map((x) => (
              <button key={x.name} type="button" onClick={() => loadExample(x.prompt)}
                className="rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-line transition hover:ring-accent">
                <span className="block text-sm font-semibold">{x.name}</span>
                <span className="block text-xs text-muted">{x.use}</span>
              </button>))}
          </div>
        </div>
        <textarea className="field min-h-[360px] w-full resize-y py-2 font-mono text-[12.5px] leading-relaxed" maxLength={30000}
          value={text[kind]} onChange={(e) => setText((x) => ({ ...x, [kind]: e.target.value }))} spellCheck={false} />
        <p className="text-xs text-muted">{t("aiOrgPlaceholder").replace("{name}", d.organisation)}</p>
        <div className="flex flex-wrap gap-2">
          <Button icon="check" loading={busy} disabled={!dirty} onClick={() => save(false, t("aiSaved"))}>{t("aiSave")}</Button>
          <Button variant="outline" icon="eye" loading={!!shown?.waiting} disabled={!!preview?.waiting} onClick={runPreview}>{t("aiPreview")}</Button>
          <Button variant="outline" icon="refresh" disabled={busy || (!custom && !dirty)}
            onClick={() => { if (window.confirm(t("aiResetQ"))) save(true, t("aiResetDone")); }}>{t("aiReset")}</Button>
        </div>
        <p className="text-xs text-muted">{t("aiPreviewNote")}</p>
        {shown && (
          <div className="rounded-xl ring-1 ring-accent/40">
            <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-sm font-medium">
              <Icon name="eye" size={15} />{t("aiPreviewTitle")}
              {shown.result?.cost_usd != null && <span className="ml-auto text-xs font-normal text-muted">{t("aiPreviewCost").replace("{c}", `$${Number(shown.result.cost_usd).toFixed(3)}`)}</span>}
            </div>
            <div className="space-y-3 px-4 py-4">
              {shown.waiting ? <p className="text-sm text-muted">{t("aiPreviewWait")}</p>
                : shown.result?.status !== "ok" ? <p className="text-sm text-bad">{shown.result?.error ?? t("aiPreviewFailed")}</p>
                : (<>
                  {shown.result.from && <p className="text-xs text-muted">{t("aiPreviewData").replace("{from}", shown.result.from.slice(11, 16)).replace("{to}", (shown.result.to ?? "").slice(11, 16))}</p>}
                  {shown.result.question && <p className="text-sm text-muted">Q: {shown.result.question}</p>}
                  {shown.result.title && <h3 className="text-lg font-semibold">{shown.result.title}</h3>}
                  {shown.result.summary && <p className="text-sm text-muted">{shown.result.summary}</p>}
                  <div className="max-w-3xl"><Md text={shown.result.markdown ?? ""} /></div>
                </>)}
            </div>
          </div>)}
        <details className="rounded-xl bg-subtle p-4 ring-1 ring-line">
          <summary className="cursor-pointer text-sm font-medium">{t("aiFixed")}</summary>
          <p className="mt-2 text-xs text-muted">{t("aiFixedNote")}</p>
          <pre className="mt-3 whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-muted">{d.fixed[kind]}</pre>
        </details>
      </div>
    </Card>);
}
