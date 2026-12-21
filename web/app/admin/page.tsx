"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import Icon, { type IconName } from "@/components/ui/Icon";
import { Card, CardHeader, TableWrap } from "@/components/ui/Card";
import { EmptyState, Skeleton } from "@/components/ui/Feedback";
import { buttonClass } from "@/components/ui/Button";
import { usePrefs } from "@/lib/prefs";
import { useMe } from "@/lib/me";
import { ago } from "@/lib/format";
import { call, usd, type Company } from "@/lib/admin";
import ModelPicker, { type AiModel, price } from "@/components/ModelPicker";
import Button from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

/** Admin portal home: every customer company at a glance (no camera data, only health and counts). */
export default function AdminOverview() {
  const { t } = usePrefs();
  const me = useMe();
  const [list, setList] = useState<Company[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (me?.role !== "superadmin") return;
    const load = () => call("/api/admin/companies").then((j) => { setList(j.companies); setErr(null); setNow(Date.now()); })
      .catch((e: Error) => setErr(e.message));
    load();
    const i = setInterval(load, 60_000);                 // health refreshes every minute
    return () => clearInterval(i);
  }, [me?.role]);

  const all = list ?? [];
  const active = all.filter((c) => c.status === "active");
  const sum = (k: keyof Company) => all.reduce((n, c) => n + (c[k] as number), 0);
  const attention = active.filter((c) => c.cameras > 0 && c.cameras_live === 0);

  const tiles: { label: string; value: React.ReactNode; sub?: string; icon: IconName }[] = [
    { label: t("oCompanies"), value: all.length, sub: `${active.length} ${t("cActive").toLowerCase()} · ${all.length - active.length} ${t("cSuspended").toLowerCase()}`, icon: "layers" },
    { label: t("oLogins"), value: sum("users"), icon: "users" },
    { label: t("oCamsLive"), value: <>{sum("cameras_live")}<span className="text-base font-normal text-muted"> / {sum("cameras")}</span></>, icon: "camera" },
    { label: t("oPcsOnline"), value: <>{sum("pcs_online")}<span className="text-base font-normal text-muted"> / {sum("pcs")}</span></>, icon: "cpu" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={t("overview")} icon="chart" eyebrow={t("oEyebrow")} description={t("oDesc")}
        actions={<Link href="/admin/companies" className={buttonClass("primary")}><Icon name="layers" size={16} />{t("companies")}</Link>} />

      {err && <div className="card"><EmptyState icon="alert" title={err} /></div>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((x) => (
          <div key={x.label} className="card p-5">
            <p className="flex items-center gap-2.5 text-sm font-medium text-muted"><span className="grid h-8 w-8 place-items-center rounded-xl bg-tint text-accent"><Icon name={x.icon} size={16} /></span>{x.label}</p>
            {list === null ? <Skeleton className="mt-3 h-8 w-20" /> : <p className="num mt-2 text-3xl font-bold tracking-tight">{x.value}</p>}
            {x.sub && list !== null && <p className="mt-1 text-xs text-muted">{x.sub}</p>}
          </div>))}
      </div>

      <Card>
        <CardHeader title={t("oAttention")} icon="alert" count={attention.length || undefined} description={t("oAttentionSub")} />
        <div className="px-5 pb-5">
          {list === null ? <Skeleton className="h-10" />
            : attention.length === 0 ? <p className="flex items-center gap-2 text-sm text-good"><Icon name="checkCircle" size={15} />{t("oAllGood")}</p>
            : <ul className="scroll-panel max-h-64 space-y-2 overflow-y-auto">
                {attention.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 rounded-xl bg-bad/5 px-3 py-2 text-sm ring-1 ring-bad/20">
                    <span className="flex-1 font-medium">{c.name}</span>
                    <span className="text-muted">{t("cLastData")}: {c.last_seen ? ago(c.last_seen, now) : t("cNever")}</span>
                    <Link href={`/admin/companies?open=${c.id}`} className="text-accent hover:underline">{t("oOpen")}</Link>
                  </li>))}
              </ul>}
        </div>
      </Card>

      <AllDevices enabled={me?.role === "superadmin"} />

      <AiModelCard enabled={me?.role === "superadmin"} />

      <AiCost enabled={me?.role === "superadmin"} />

      <div>
        <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-muted">{t("companies")}</h2>
        {list === null ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-36" />)}</div>
          : all.length === 0 ? <div className="card"><EmptyState icon="layers" title={t("cNone")}
              action={<Link href="/admin/companies" className={buttonClass("outline")}>{t("cNew")}</Link>} /></div>
          : <div className={`grid gap-4 sm:grid-cols-2 xl:grid-cols-3 ${all.length > 9 ? "scroll-panel max-h-[70vh] overflow-y-auto pr-1" : ""}`}>
              {all.map((c) => {
                const live = c.cameras_live > 0;
                return (
                  <div key={c.id} className="card flex flex-col p-5">
                    <div className="flex items-start gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-grad text-[15px] font-bold uppercase text-white shadow-sm">{c.name.slice(0, 1)}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">{c.name}</p>
                        <p className="text-xs text-muted">{c.slug}</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${c.status !== "active" ? "bg-bad/10 text-bad ring-bad/25"
                        : live ? "bg-good/10 text-good ring-good/25" : "bg-subtle text-muted ring-line"}`}>
                        {c.status !== "active" ? t("cSuspended") : live ? t("cLive") : t("cActive")}</span>
                    </div>
                    <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                      {([[t("cUsers"), c.users], [t("cCameras"), `${c.cameras_live}/${c.cameras}`], [t("cPcs"), `${c.pcs_online}/${c.pcs}`]] as const).map(([k, v]) => (
                        <div key={k} className="rounded-lg bg-subtle py-2"><dt className="text-[11px] text-muted">{k}</dt><dd className="num text-sm font-semibold">{v}</dd></div>))}
                    </dl>
                    <div className="mt-4 flex items-center justify-between text-xs text-muted">
                      <span>{t("cLastData")}: {c.last_seen ? ago(c.last_seen, now) : t("cNever")}</span>
                      <Link href={`/admin/companies?open=${c.id}`} className={buttonClass("ghost", "sm")}>{t("oOpen")}</Link>
                    </div>
                  </div>);
              })}
            </div>}
      </div>
    </div>
  );
}

type EdgeAll = { id: string; name: string; profile: string; created_at: string; last_seen: string | null; online: boolean;
  code_pending: boolean; hostname: string | null; os: string | null; version: string | null; mem_free_mb: number | null;
  error: string | null; ai_running: number; company_id: string; company: string; company_slug: string; company_status: string;
  cameras: number; cameras_live: number };
type Filter = "all" | "online" | "offline" | "waiting";

/** Every company's edge devices in one table: which client PC / Pi is online, offline or not installed yet. */
function AllDevices({ enabled }: { enabled: boolean }) {
  const { t } = usePrefs();
  const [list, setList] = useState<EdgeAll[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!enabled) return;
    const load = () => call("/api/admin/edges").then((j) => { setList(j.edges); setNow(Date.now()); }).catch(() => undefined);
    load();
    const i = setInterval(load, 60_000);
    return () => clearInterval(i);
  }, [enabled]);

  const state = (d: EdgeAll): Exclude<Filter, "all"> => d.online ? "online" : d.last_seen ? "offline" : "waiting";
  const counts = useMemo(() => {
    const c = { all: 0, online: 0, offline: 0, waiting: 0 };
    for (const d of list ?? []) { c.all++; c[state(d)]++; }
    return c;
  }, [list]);
  const shown = (list ?? []).filter((d) => (filter === "all" || state(d) === filter)
    && (!q.trim() || `${d.company} ${d.company_slug} ${d.name} ${d.hostname ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())));
  const chips: { k: Filter; label: string; tone: string }[] = [
    { k: "all", label: t("eAll"), tone: "" }, { k: "online", label: t("eOnline"), tone: "text-good" },
    { k: "offline", label: t("eOffline"), tone: "text-bad" }, { k: "waiting", label: t("eWaiting"), tone: "text-warn" }];

  return (
    <Card className="overflow-hidden">
      <CardHeader title={t("eTitle")} icon="cpu" count={list?.length || undefined} description={t("eSub")} />
      <div className="flex flex-wrap items-center gap-2 px-5 pb-4">
        {chips.map((c) => (
          <button key={c.k} type="button" onClick={() => setFilter(c.k)}
            className={`rounded-full px-3 py-1 text-xs font-medium ring-1 transition ${filter === c.k ? "bg-accent text-accent-fg ring-accent" : `bg-subtle ring-line hover:ring-line-strong ${c.tone}`}`}>
            {c.label} <span className="num opacity-80">{counts[c.k]}</span></button>))}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("eSearch")} aria-label={t("eSearch")} className="field ml-auto h-8 w-full py-0 text-sm sm:w-64" />
      </div>
      {list === null ? <div className="px-5 pb-5"><Skeleton className="h-10" /></div>
        : list.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">{t("eNone")}</p>
        : shown.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">{t("eNoMatch")}</p>
        : (
          <TableWrap minWidth={1040} maxHeight="max-h-[60vh]">
            <table className="data-table">
              <thead><tr><th>{t("eCompany")}</th><th>{t("eDevice")}</th><th>{t("eSystem")}</th><th>{t("eStatus")}</th>
                <th className="r">{t("eCameras")}</th><th className="r">{t("eAi")}</th><th>{t("eVersion")}</th><th className="r" /></tr></thead>
              <tbody>
                {shown.map((d) => {
                  const s = state(d);
                  return (
                    <tr key={d.id}>
                      <td><span className="font-medium">{d.company}</span>
                        {d.company_status !== "active" && <span className="block text-xs text-bad">{t("cSuspended")}</span>}</td>
                      <td><span className="font-medium">{d.name}</span>{d.hostname && <span className="block text-xs text-muted">{d.hostname}</span>}</td>
                      <td className="text-xs"><span className="block">{d.profile === "pi5" ? "Raspberry Pi 5" : "PC"}</span>
                        {d.os && <span className="block text-muted">{d.os}</span>}</td>
                      <td>
                        {s === "online" ? <span className="inline-flex items-center gap-1.5 text-good"><span className="h-2 w-2 rounded-full bg-good" />{t("eOnline")}</span>
                          : s === "offline" ? <span className="inline-flex items-center gap-1.5 text-bad"><span className="h-2 w-2 rounded-full bg-bad" />{t("eOffline")}</span>
                          : <span className="inline-flex items-center gap-1.5 text-warn"><span className="h-2 w-2 rounded-full bg-warn" />{d.code_pending ? t("eWaitingSince") : t("eNotInstalled")}</span>}
                        <span className="block text-xs text-muted">{d.last_seen ? `${t("eSeen")}: ${ago(d.last_seen, now)}` : ""}
                          {d.online && d.mem_free_mb != null ? ` · ${(d.mem_free_mb / 1024).toFixed(1)} GB ${t("eFreeMem")}` : ""}</span>
                        {d.error && <span className="block max-w-xs truncate text-xs text-bad" title={d.error}>{d.error}</span>}
                      </td>
                      <td className="r num">{d.cameras_live}<span className="text-muted"> / {d.cameras}</span></td>
                      <td className="r num">{d.online ? d.ai_running : "—"}</td>
                      <td className="num text-xs text-muted">{d.version ?? "—"}</td>
                      <td className="r"><Link href={`/admin/companies?devices=${d.company_id}`} className={buttonClass("ghost", "sm")}>{t("eManage")}</Link></td>
                    </tr>);
                })}
              </tbody>
            </table>
          </TableWrap>)}
    </Card>);
}

type CostRow = { id: string; name: string; slug: string; calls_30d: number; cost_30d: number; cost_month: number; cost_total: number;
  reports_30d: number; questions_30d: number; last_at: string | null };

/** What each company's AI reports and questions cost (from the edge devices' cost log). */
function AiCost({ enabled }: { enabled: boolean }) {
  const { t } = usePrefs();
  const [d, setD] = useState<{ companies: CostRow[]; totals: { cost_30d: number; cost_month: number; cost_total: number } } | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!enabled) return;
    const load = () => call("/api/admin/usage").then((j) => { setD(j); setNow(Date.now()); }).catch(() => undefined);
    load();
    const i = setInterval(load, 60_000);
    return () => clearInterval(i);
  }, [enabled]);
  return (
    <Card className="overflow-hidden">
      <CardHeader title={t("costTitle")} icon="chart" description={t("costSub")}
        actions={d ? <span className="text-sm text-muted">{t("costMonth")}: <b className="num text-fg">{usd(d.totals.cost_month)}</b> \u00b7 {t("cost30")}: <b className="num text-fg">{usd(d.totals.cost_30d)}</b></span> : null} />
      {d === null ? <div className="px-5 pb-5"><Skeleton className="h-10" /></div>
        : !d.companies.some((c) => c.cost_total > 0 || c.calls_30d > 0) ? <p className="px-5 pb-5 text-sm text-muted">{t("costNone")}</p>
        : (
          <TableWrap minWidth={900} maxHeight="max-h-[50vh]">
            <table className="data-table">
              <thead><tr><th>{t("eCompany")}</th><th className="r">{t("costReports")}</th><th className="r">{t("costQuestions")}</th>
                <th className="r">{t("costMonth")}</th><th className="r">{t("cost30")}</th><th className="r">{t("costTotal")}</th><th>{t("costLast")}</th><th className="r" /></tr></thead>
              <tbody>
                {d.companies.map((c) => (
                  <tr key={c.id}>
                    <td className="font-medium">{c.name}</td>
                    <td className="r num">{c.reports_30d}</td>
                    <td className="r num">{c.questions_30d}</td>
                    <td className="r num">{usd(c.cost_month)}</td>
                    <td className="r num font-semibold">{usd(c.cost_30d)}</td>
                    <td className="r num">{usd(c.cost_total)}</td>
                    <td className="text-muted">{c.last_at ? ago(c.last_at, now) : t("cNever")}</td>
                    <td className="r"><Link href={`/admin/companies?usage=${c.id}`} className={buttonClass("ghost", "sm")}>{t("costLog")}</Link></td>
                  </tr>))}
              </tbody>
            </table>
          </TableWrap>)}
    </Card>);
}

type ModelsData = { default_model: string | null; translate_model: string | null; builtin: string; models: AiModel[]; companies: { id: string; name: string; ai_model: string | null; gujarati: string }[] };

/** Which AI model writes the reports: the platform default, and each company's own choice (edited per company). */
function AiModelCard({ enabled }: { enabled: boolean }) {
  const { t } = usePrefs();
  const toast = useToast();
  const [d, setD] = useState<ModelsData | null>(null);
  const [value, setValue] = useState("");
  const [trValue, setTrValue] = useState("");
  const [busy, setBusy] = useState<"" | "model" | "translate_model">("");
  const load = () => call("/api/admin/ai-models").then((j: ModelsData) => { setD(j); setValue(j.default_model ?? ""); setTrValue(j.translate_model ?? ""); })
    .catch(() => undefined);
  useEffect(() => { if (enabled) load(); }, [enabled]);
  const save = async (key: "model" | "translate_model", v: string) => {
    setBusy(key);
    try { await call("/api/admin/ai-model", "PUT", { [key]: v || null }); toast("success", t("mSaved")); load(); }
    catch (e) { toast("error", (e as Error).message); }
    setBusy("");
  };
  const effective = d?.default_model || d?.builtin || "";
  const find = (id: string) => d?.models.find((m) => m.id === id);
  return (
    <Card className="overflow-hidden">
      <CardHeader title={t("mTitle")} icon="spark" description={t("mSub")} />
      {d === null ? <div className="px-5 pb-5"><Skeleton className="h-10" /></div> : (
        <div className="space-y-4 px-5 pb-5">
          <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-start">
            <label className="space-y-1.5 text-sm font-medium"><span>{t("mDefault")} <span className="font-normal text-muted">({t("mDefaultHint")})</span></span>
              <ModelPicker id="default-model" models={d.models} value={value} onChange={setValue} placeholder={t("mPick")} /></label>
            <Button className="md:mt-7" icon="check" loading={busy === "model"} disabled={value === (d.default_model ?? "")} onClick={() => save("model", value)}>{t("mSave")}</Button>
          </div>
          {!d.default_model && <p className="text-xs text-muted">{t("mBuiltin").replace("{m}", d.builtin)}</p>}
          <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-start">
            <label className="space-y-1.5 text-sm font-medium"><span>{t("mTranslate")} <span className="font-normal text-muted">({t("mTranslateHint")})</span></span>
              <ModelPicker id="translate-model" models={d.models} value={trValue} onChange={setTrValue} placeholder={t("mTranslatePh")} /></label>
            <Button className="md:mt-7" icon="check" loading={busy === "translate_model"} disabled={trValue === (d.translate_model ?? "")}
              onClick={() => save("translate_model", trValue)}>{t("mSave")}</Button>
          </div>
          {!d.models.length && <p className="text-xs text-warn">{t("mListFail")}</p>}
          <TableWrap minWidth={640} maxHeight="max-h-[40vh]">
            <table className="data-table">
              <thead><tr><th>{t("eCompany")}</th><th>{t("mModelCol")}</th><th className="r">{t("mPriceCol")}</th><th>{t("guCol")}</th></tr></thead>
              <tbody>
                {d.companies.map((c) => { const id = c.ai_model || effective; return (
                  <tr key={c.id}>
                    <td className="font-medium">{c.name}</td>
                    <td className="font-mono text-xs">{id}{!c.ai_model && <span className="ml-2 font-sans text-muted">({t("mUsesDefault")})</span>}</td>
                    <td className="r num text-xs">{price(find(id))}</td>
                    <td className="text-xs">{c.gujarati === "off" ? t("guOffOpt") : c.gujarati === "on_request" ? t("guOnRequestShort") : t("guAutoShort")}</td>
                  </tr>); })}
              </tbody>
            </table>
          </TableWrap>
          <p className="text-xs text-muted">{t("mPerCompany")}</p>
        </div>)}
    </Card>);
}
