// Setup (adapted from web/app/setup/page.tsx): NVR / DVR recorders (find channels, test), single IP cameras / webcams,
// rename cameras and set their area, AI cameras at once, office hours, device health, PIN, tray, backup and restore.
import { useCallback, useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import { MetaChip } from "@/components/StatusPill";
import Button from "@/components/ui/Button";
import Badge from "@/components/ui/Badge";
import Icon from "@/components/ui/Icon";
import Switch from "@/components/ui/Switch";
import { Card, CardHeader } from "@/components/ui/Card";
import { Alert, EmptyState, Skeleton } from "@/components/ui/Feedback";
import { useToast } from "@/components/ui/Toast";
import { usePrefs } from "@/lib/prefs";
import { api, send, usePoll } from "@/lib/data";

type Hub = { id: string; name: string; brand: "dahua" | "hikvision" | "generic"; host: string; https: boolean; http_port: number;
  rtsp_port: number; username: string; channels: number; has_password: boolean; rtsp_template: string | null; snapshot_template: string | null };
type Area = "work" | "meeting" | "lunch" | "general";
const AREAS: Area[] = ["work", "meeting", "lunch", "general"];
type Cam = { id: string; name: string; kind: "nvr" | "ip" | "webcam"; hub_id: string | null; channel: number | null; enabled: boolean;
  ai_on: boolean; running: boolean; hint: string | null; has_password: boolean; source: { rtsp_url?: string; snapshot_url?: string; username?: string; index?: number | string };
  settings: { area?: Area; [k: string]: unknown } };
type Settings = { max_ai: number; ai_level: "light" | "standard" | "full"; retention_days: number; keep_in_tray: boolean;
  office: { from: string; to: string; days: string[] }; has_pin: boolean };
type Data = { hubs: Hub[]; cameras: Cam[]; settings: Settings; cpus: number; mem_gb: number; data_dir: string };
type Health = { cpu_pct: number; cpus: number; cpu_model: string; mem_total_mb: number; mem_free_mb: number; temp_c: number | null;
  ai: { id: string; name: string; fps: number | null; error: string | null }[] };
type Form = Record<string, any>;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className="block space-y-1.5 text-sm font-medium"><span>{label}</span>{children}{hint && <span className="block text-xs font-normal text-muted">{hint}</span>}</label>;
}
function Dialog({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="card flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-5 py-3.5"><h2 className="flex-1 text-[15px] font-bold">{title}</h2>
          <Button size="sm" variant="ghost" icon="x" onClick={onClose} aria-label="Close" /></div>
        <div className="space-y-4 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export default function SetupPage() {
  const { t } = usePrefs();
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [h] = usePoll<Health>("/api/health", 4000);
  const [dlg, setDlg] = useState<null | { kind: "hub" | "cam"; id?: string; form: Form }>(null);
  const [busy, setBusy] = useState("");
  const [test, setTest] = useState<{ picture?: string; error?: string; channels?: { channel: number; name: string }[] } | null>(null);
  const [opts, setOpts] = useState<Settings | null>(null);
  const [pin, setPin] = useState({ current: "", next: "" });

  const load = useCallback(async () => { const x = await api<Data>("/api/manage"); if (x) { setD(x); setOpts((o) => o ?? x.settings); } }, []);
  useEffect(() => { load(); const a = setInterval(load, 15_000); return () => clearInterval(a); }, [load]);
  const set = (k: string, v: unknown) => setDlg((x) => (x ? { ...x, form: { ...x.form, [k]: v } } : x));
  const field = "field w-full";

  const openHub = (x?: Hub) => { setTest(null); setDlg({ kind: "hub", id: x?.id, form: {
    name: x?.name ?? "", brand: x?.brand ?? "dahua", host: x?.host ?? "", https: x?.https ?? false, http_port: String(x?.http_port ?? 80),
    rtsp_port: String(x?.rtsp_port ?? 554), username: x?.username ?? "admin", password: "", channels: String(x?.channels ?? 8),
    rtsp_template: x?.rtsp_template ?? "", snapshot_template: x?.snapshot_template ?? "" } }); };
  const openCam = (c?: Cam, kind: "ip" | "webcam" = "ip") => { setTest(null); setDlg({ kind: "cam", id: c?.id, form: {
    kind: c?.kind ?? kind, name: c?.name ?? "", hint: c?.hint ?? "", rtsp_url: c?.source.rtsp_url ?? "", snapshot_url: c?.source.snapshot_url ?? "",
    username: c?.source.username ?? "", password: "", index: String(c?.source.index ?? 0), area: c?.settings.area ?? "work" } }); };

  const hubBody = (f: Form) => ({ ...f, id: dlg?.id, channels: Number(f.channels) });
  const discover = async () => {
    setBusy("discover"); setTest(null);
    const r = await send("POST", "/api/manage/hubs/discover", hubBody(dlg!.form));
    setBusy("");
    if (!r.ok || !r.data.ok) { setTest({ error: r.data.error ?? t("suSaveFailed") }); return; }
    setTest({ channels: r.data.channels });
    set("channels", String(Math.max(...r.data.channels.map((c: { channel: number }) => c.channel))));
    set("found", r.data.channels);
  };
  const testHub = async () => {
    setBusy("test"); setTest(null);
    const r = await send("POST", "/api/manage/hubs/test", hubBody(dlg!.form));
    setBusy("");
    setTest(r.data.ok ? { picture: r.data.picture } : { error: r.data.error ?? "Failed" });
  };
  const testCam = async () => {
    setBusy("test"); setTest(null);
    const r = await send("POST", "/api/manage/cameras/test", { ...dlg!.form, id: dlg!.id });
    setBusy("");
    setTest(r.data.ok ? { picture: r.data.picture } : { error: r.data.error ?? "Failed" });
  };

  const save = async () => {
    if (!dlg) return;
    const f = dlg.form;
    setBusy("save");
    let r;
    if (dlg.kind === "hub") {
      const body: Form = { ...f, channels: Number(f.channels) };
      if (dlg.id && f.password === "") delete body.password;
      r = dlg.id ? await send("PATCH", `/api/manage/hubs/${dlg.id}`, body) : await send("POST", "/api/manage/hubs", body);
    } else {
      const cur = d?.cameras.find((c) => c.id === dlg.id);
      const body: Form = { name: f.name, hint: f.hint, settings: { ...(cur?.settings ?? {}), area: f.area } };
      const kind = cur?.kind ?? f.kind;
      if (kind === "webcam") body.index = f.index;
      if (kind === "ip") { Object.assign(body, { rtsp_url: f.rtsp_url, snapshot_url: f.snapshot_url, username: f.username }); if (!dlg.id || f.password !== "") body.password = f.password; }
      r = dlg.id ? await send("PATCH", `/api/manage/cameras/${dlg.id}`, body) : await send("POST", "/api/manage/cameras", { ...body, kind });
    }
    setBusy("");
    if (!r.ok) { toast("error", String(r.data.error ?? t("suSaveFailed"))); return; }
    toast("success", t("suSaved")); setDlg(null); load();
  };
  const remove = async (what: "hubs" | "cameras", id: string, q: string) => {
    if (!window.confirm(q)) return;
    const r = await send("DELETE", `/api/manage/${what}/${id}`);
    if (!r.ok) { toast("error", String(r.data.error ?? t("suSaveFailed"))); return; }
    toast("success", t("suRemoved")); load();
  };
  const patchCam = async (c: Cam, body: Form) => { const r = await send("PATCH", `/api/manage/cameras/${c.id}`, body); if (!r.ok) toast("error", String(r.data.error)); load(); };
  const saveOpts = async (patch: Partial<Settings> & Form) => {
    const r = await send("PUT", "/api/settings", patch);
    if (!r.ok) { toast("error", String(r.data.error ?? t("suSaveFailed"))); return false; }
    toast("success", t("suSaved")); load(); return true;
  };
  const savePin = async (remove = false) => {
    if (await saveOpts({ pin: remove ? null : pin.next, current_pin: pin.current } as Form)) { setPin({ current: "", next: "" }); setOpts((o) => o && { ...o, has_pin: !remove }); }
  };
  const backup = async () => {
    setBusy("backup");
    const r = await send("POST", "/api/backup");
    setBusy("");
    if (r.ok && r.data.ok) toast("success", t("stBackupDone"), r.data.path); else if (!r.data.canceled) toast("error", String(r.data.error ?? "Error"));
  };
  const restore = async () => {
    if (!window.confirm(t("stRestoreQ"))) return;
    setBusy("restore");
    const r = await send("POST", "/api/restore");
    setBusy("");
    if (r.ok && r.data.ok) toast("success", t("stRestoreDone")); else if (!r.data.canceled) toast("error", String(r.data.error ?? "Error"));
  };

  const hubName = (id: string | null) => d?.hubs.find((x) => x.id === id)?.name ?? "NVR";
  const camType = (c: Cam) => c.kind === "nvr" ? `${hubName(c.hub_id)} · ${t("suChannel")} ${c.channel}` : c.kind === "ip" ? t("suTypeIp") : `${t("suTypeWebcam")} ${c.source.index ?? 0}`;
  const mem = h ? Math.round((100 * (h.mem_total_mb - h.mem_free_mb)) / h.mem_total_mb) : 0;

  return (
    <div className="space-y-6">
      <PageHeader title={t("setup")} icon="settings" eyebrow={t("suEyebrow")} description={t("stDesc")}
        meta={d && <><MetaChip><Icon name="camera" size={13} />{d.cameras.filter((c) => c.enabled).length} {t("suCamsOn")}</MetaChip>
          <MetaChip><Icon name="spark" size={13} />{d.cameras.filter((c) => c.running).length} AI</MetaChip></>} />

      {/* ------------------------------------------------ recorders */}
      <Card className="overflow-hidden">
        <CardHeader title={t("suHubs")} description={t("suHubsSub")} icon="layers" count={d?.hubs.length || undefined}
          actions={<Button size="sm" icon="plus" onClick={() => openHub()}>{t("suAddHub")}</Button>} />
        {!d ? <div className="px-5 pb-5"><Skeleton className="h-14" /></div> : !d.hubs.length ? <EmptyState compact icon="layers" title={t("suNoHubs")} description={t("suNoHubsSub")} />
          : <ul className="divide-y divide-line border-t border-line">{d.hubs.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-[1_1_14rem]">
                <p className="flex items-center gap-2 text-sm font-semibold">{x.name}<Badge>{x.brand}</Badge></p>
                <p className="truncate text-xs text-muted">{x.host} · {x.channels} {t("suChannels")}{!x.has_password ? ` · ${t("suNoPassword")}` : ""}</p>
              </div>
              <Button size="sm" variant="ghost" icon="edit" onClick={() => openHub(x)}>{t("suEdit")}</Button>
              <Button size="sm" variant="ghost" icon="trash" aria-label={t("suRemove")} onClick={() => remove("hubs", x.id, t("suRemoveHubQ").replace("{name}", x.name))} />
            </li>))}</ul>}
      </Card>

      {/* ------------------------------------------------ cameras */}
      <Card className="overflow-hidden">
        <CardHeader title={t("suCams")} description={t("stCamsSub")} icon="camera" count={d?.cameras.length || undefined}
          actions={<><Button size="sm" icon="plus" variant="outline" onClick={() => openCam(undefined, "ip")}>{t("suAddIp")}</Button>
            <Button size="sm" icon="plus" variant="outline" onClick={() => openCam(undefined, "webcam")}>{t("suAddWebcam")}</Button></>} />
        {d && (!d.cameras.length ? <EmptyState compact icon="camera" title={t("suNoCams")} description={t("suNoCamsSub")} />
          : <div className="overflow-x-auto border-t border-line"><table className="w-full text-sm">
            <thead className="bg-tint/70 text-left text-[0.72rem] font-semibold uppercase tracking-wider text-muted"><tr>
              <th className="px-5 py-3">{t("suName")}</th><th className="px-3 py-3">{t("suType")}</th><th className="px-3 py-3">{t("suArea")}</th>
              <th className="px-3 py-3">{t("suOn")}</th><th className="px-5 py-3" /></tr></thead>
            <tbody className="divide-y divide-line">{d.cameras.map((c) => (
              <tr key={c.id} className={c.enabled ? "" : "opacity-60"}>
                <td className="px-5 py-2.5"><p className="flex items-center gap-1.5 font-medium">{c.name}{c.running && <Badge tone="accent" icon="spark">AI</Badge>}</p>
                  {c.hint && <p className="text-xs text-muted">{c.hint}</p>}</td>
                <td className="px-3 py-2.5 text-muted">{camType(c)}</td>
                <td className="px-3 py-2.5 text-muted">{t(`area_${c.settings.area ?? "work"}` as any)}</td>
                <td className="px-3 py-2.5"><Switch checked={c.enabled} label={`${t("suOn")} ${c.name}`} onChange={(v) => patchCam(c, { enabled: v })} /></td>
                <td className="whitespace-nowrap px-5 py-2.5 text-right">
                  <Button size="sm" variant="ghost" icon="edit" onClick={() => openCam(c)}>{t("suEdit")}</Button>
                  {c.kind !== "nvr" && <Button size="sm" variant="ghost" icon="trash" aria-label={t("suRemove")} onClick={() => remove("cameras", c.id, t("suRemoveCamQ").replace("{name}", c.name))} />}
                </td>
              </tr>))}</tbody></table></div>)}
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* ------------------------------------------------ AI and office hours */}
        <Card>
          <CardHeader title={t("stAi")} icon="spark" description={t("stAiSub")} />
          {opts && <div className="space-y-4 px-5 pb-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("suMaxAi")} hint={t("stMaxAiHint").replace("{c}", String(d?.cpus ?? "?")).replace("{m}", String(d?.mem_gb ?? "?"))}>
                <input className={field} type="number" min={0} max={64} value={opts.max_ai} onChange={(e) => setOpts({ ...opts, max_ai: Number(e.target.value) })} /></Field>
              <Field label={t("stLevel")} hint={t(`stLevel_${opts.ai_level}` as any)}>
                <select className={field} value={opts.ai_level} onChange={(e) => setOpts({ ...opts, ai_level: e.target.value as Settings["ai_level"] })}>
                  <option value="light">{t("stLight")}</option><option value="standard">{t("stStandard")}</option><option value="full">{t("stFull")}</option></select></Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={t("stOfficeFrom")}><input className={field} type="time" value={opts.office.from} onChange={(e) => setOpts({ ...opts, office: { ...opts.office, from: e.target.value } })} /></Field>
              <Field label={t("stOfficeTo")}><input className={field} type="time" value={opts.office.to} onChange={(e) => setOpts({ ...opts, office: { ...opts.office, to: e.target.value } })} /></Field>
              <Field label={t("stKeep")}><input className={field} type="number" min={1} max={3650} value={opts.retention_days} onChange={(e) => setOpts({ ...opts, retention_days: Number(e.target.value) })} /></Field>
            </div>
            <div className="flex flex-wrap gap-1.5">{DAYS.map((x) => {
              const on = opts.office.days.includes(x);
              return <button key={x} type="button" aria-pressed={on} onClick={() => setOpts({ ...opts, office: { ...opts.office, days: on ? opts.office.days.filter((y) => y !== x) : [...opts.office.days, x] } })}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 ${on ? "bg-accent text-accent-fg ring-accent" : "bg-panel text-muted ring-line"}`}>{t(`day_${x}` as any)}</button>;
            })}</div>
            <p className="text-xs text-muted">{t("stOfficeHint")}</p>
            <Button icon="check" onClick={() => saveOpts({ max_ai: opts.max_ai, ai_level: opts.ai_level, office: opts.office, retention_days: opts.retention_days })}>{t("suSave")}</Button>
          </div>}
        </Card>

        {/* ------------------------------------------------ device health */}
        <Card>
          <CardHeader title={t("stHealth")} icon="cpu" description={h?.cpu_model} />
          {!h ? <div className="px-5 pb-5"><Skeleton className="h-24" /></div> : <div className="space-y-4 px-5 pb-5">
            <div className="grid grid-cols-3 gap-3">
              {[[t("stCpu"), `${h.cpu_pct}%`, `${h.cpus} ${t("stThreads")}`], [t("stMem"), `${mem}%`, `${Math.round(h.mem_free_mb / 1024 * 10) / 10} GB ${t("stFree")}`],
                [t("stTemp"), h.temp_c == null ? "–" : `${h.temp_c} °C`, h.temp_c == null ? t("stTempNa") : ""]].map(([a, b, c]) => (
                <div key={a} className="rounded-xl bg-subtle/60 px-3 py-2.5 ring-1 ring-line"><p className="text-[11px] font-medium uppercase tracking-wide text-muted">{a}</p>
                  <p className="num text-xl font-bold">{b}</p><p className="text-[11px] text-muted">{c}</p></div>))}
            </div>
            <div><p className="mb-1.5 text-xs font-semibold text-muted">{t("stAiRunning")}</p>
              {!h.ai.length ? <p className="text-xs text-muted">{t("noneOn")}</p> : <ul className="space-y-1">{h.ai.map((a) => (
                <li key={a.id} className="flex items-center gap-2 text-sm"><Badge tone={a.error ? "bad" : "good"} dot>{a.name}</Badge>
                  <span className="text-xs text-muted">{a.error ?? (a.fps != null ? `${a.fps} fps` : t("aiStarting"))}</span></li>))}</ul>}
            </div>
            <Button size="sm" variant="ghost" icon="file" onClick={() => window.netraiq.openLogs()}>{t("stLogs")}</Button>
          </div>}
        </Card>

        {/* ------------------------------------------------ PIN + tray */}
        <Card>
          <CardHeader title={t("stSecurity")} icon="shield" description={t("stPinSub")} />
          {opts && <div className="space-y-4 px-5 pb-5">
            <div className="grid gap-4 sm:grid-cols-2">
              {opts.has_pin && <Field label={t("stPinCurrent")}><input className={field} type="password" inputMode="numeric" value={pin.current} onChange={(e) => setPin({ ...pin, current: e.target.value })} /></Field>}
              <Field label={opts.has_pin ? t("stPinNew") : t("stPinSet")} hint={t("stPinHint")}><input className={field} type="password" inputMode="numeric" maxLength={8} value={pin.next} onChange={(e) => setPin({ ...pin, next: e.target.value })} /></Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon="check" onClick={() => savePin()}>{opts.has_pin ? t("stPinChange") : t("stPinSet")}</Button>
              {opts.has_pin && <Button size="sm" variant="ghost" onClick={() => savePin(true)}>{t("stPinRemove")}</Button>}
            </div>
            <label className="flex items-start gap-3 border-t border-line pt-4 text-sm">
              <Switch checked={opts.keep_in_tray} label={t("stTray")} onChange={(v) => { setOpts({ ...opts, keep_in_tray: v }); saveOpts({ keep_in_tray: v }); }} />
              <span><span className="font-medium">{t("stTray")}</span><span className="block text-xs text-muted">{t("stTrayHint")}</span></span>
            </label>
          </div>}
        </Card>

        {/* ------------------------------------------------ backup / restore */}
        <Card>
          <CardHeader title={t("stBackup")} icon="download" description={t("stBackupSub")} />
          <div className="space-y-3 px-5 pb-5">
            <div className="flex flex-wrap gap-2">
              <Button icon="download" loading={busy === "backup"} onClick={backup}>{t("stBackupBtn")}</Button>
              <Button variant="outline" icon="refresh" loading={busy === "restore"} onClick={restore}>{t("stRestoreBtn")}</Button>
            </div>
            <Alert tone="warn" icon="info">{t("stRestoreNote")}</Alert>
            {d && <p className="break-all text-xs text-muted">{t("stDataDir")}: {d.data_dir}</p>}
          </div>
        </Card>
      </div>

      {/* ------------------------------------------------ dialogs */}
      {dlg?.kind === "hub" && (
        <Dialog title={dlg.id ? t("suEditHub") : t("suAddHub")} onClose={() => setDlg(null)}
          footer={<><Button variant="ghost" onClick={() => setDlg(null)}>{t("cancel")}</Button><Button icon="check" loading={busy === "save"} onClick={save}>{t("suSave")}</Button></>}>
          <Field label={t("suName")}><input className={field} value={dlg.form.name} onChange={(e) => set("name", e.target.value)} placeholder="Office NVR" maxLength={80} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("suBrand")}><select className={field} value={dlg.form.brand} onChange={(e) => set("brand", e.target.value)}>
              <option value="dahua">Dahua / CP Plus / Amcrest</option><option value="hikvision">Hikvision / HiLook</option><option value="generic">{t("suBrandOther")}</option></select></Field>
            <Field label={t("suChannels")}><input className={field} type="number" min={1} max={128} value={dlg.form.channels} onChange={(e) => set("channels", e.target.value)} /></Field>
          </div>
          <Field label={t("suHost")} hint={t("suHostHint")}><input className={field} value={dlg.form.host} onChange={(e) => set("host", e.target.value)} placeholder="192.168.0.200" /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("suWebPort")}><input className={field} type="number" value={dlg.form.http_port} onChange={(e) => set("http_port", e.target.value)} /></Field>
            <Field label="RTSP"><input className={field} type="number" value={dlg.form.rtsp_port} onChange={(e) => set("rtsp_port", e.target.value)} /></Field>
            <label className="flex items-end gap-2 pb-2 text-sm font-medium"><Switch checked={!!dlg.form.https} label="HTTPS" onChange={(v) => { set("https", v); set("http_port", v ? "443" : "80"); }} />HTTPS</label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("suUser")}><input className={field} value={dlg.form.username} onChange={(e) => set("username", e.target.value)} autoComplete="off" /></Field>
            <Field label={t("suPassword")} hint={dlg.id ? t("suPasswordKeep") : undefined}><input className={field} type="password" value={dlg.form.password} onChange={(e) => set("password", e.target.value)} autoComplete="new-password" /></Field>
          </div>
          {dlg.form.brand === "generic" && <>
            <Field label={t("suRtspTpl")} hint={t("suTplHint")}><input className={field} value={dlg.form.rtsp_template} onChange={(e) => set("rtsp_template", e.target.value)} placeholder="rtsp://{user}:{password}@{host}:{rtsp_port}/ch{channel}" /></Field>
            <Field label={t("suSnapTpl")}><input className={field} value={dlg.form.snapshot_template} onChange={(e) => set("snapshot_template", e.target.value)} placeholder="http://{host}/snapshot?channel={channel}" /></Field>
          </>}
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button size="sm" variant="outline" icon="search" loading={busy === "discover"} onClick={discover}>{t("stFind")}</Button>
            <Button size="sm" variant="outline" icon="camera" loading={busy === "test"} onClick={testHub}>{t("stTest")}</Button>
          </div>
          <TestResult test={test} />
        </Dialog>)}

      {dlg?.kind === "cam" && (() => {
        const cur = d?.cameras.find((c) => c.id === dlg.id), kind = cur?.kind ?? dlg.form.kind;
        return (
          <Dialog title={dlg.id ? t("suEditCam") : kind === "webcam" ? t("suAddWebcam") : t("suAddIp")} onClose={() => setDlg(null)}
            footer={<><Button variant="ghost" onClick={() => setDlg(null)}>{t("cancel")}</Button><Button icon="check" loading={busy === "save"} onClick={save}>{t("suSave")}</Button></>}>
            <Field label={t("suName")}><input className={field} value={dlg.form.name} onChange={(e) => set("name", e.target.value)} placeholder={t("suCamNamePh")} maxLength={80} /></Field>
            <Field label={t("suHint")}><input className={field} value={dlg.form.hint} onChange={(e) => set("hint", e.target.value)} maxLength={120} /></Field>
            {kind === "ip" && <>
              <Field label={t("suRtsp")} hint={t("suRtspHint")}><input className={field} value={dlg.form.rtsp_url} onChange={(e) => set("rtsp_url", e.target.value)} placeholder="rtsp://admin:{password}@192.168.0.55:554/stream1" /></Field>
              <Field label={t("suSnapUrl")} hint={t("suSnapHint")}><input className={field} value={dlg.form.snapshot_url} onChange={(e) => set("snapshot_url", e.target.value)} placeholder="http://192.168.0.55/snapshot.jpg" /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("suUser")}><input className={field} value={dlg.form.username} onChange={(e) => set("username", e.target.value)} autoComplete="off" /></Field>
                <Field label={t("suPassword")} hint={cur ? (cur.has_password ? t("suPasswordKeep") : t("suNoPassword")) : undefined}>
                  <input className={field} type="password" value={dlg.form.password} onChange={(e) => set("password", e.target.value)} autoComplete="new-password" /></Field>
              </div></>}
            {kind === "webcam" && <Field label={t("suWebcamIndex")} hint={t("suWebcamHint")}><input className={field} value={dlg.form.index} onChange={(e) => set("index", e.target.value)} /></Field>}
            <Field label={t("suArea")} hint={t(`area_${dlg.form.area as Area}Hint` as any)}>
              <select className={field} value={dlg.form.area} onChange={(e) => set("area", e.target.value)}>{AREAS.map((a) => <option key={a} value={a}>{t(`area_${a}` as any)}</option>)}</select></Field>
            {kind !== "nvr" && <><Button size="sm" variant="outline" icon="camera" loading={busy === "test"} onClick={testCam}>{t("stTest")}</Button><TestResult test={test} /></>}
          </Dialog>);
      })()}
    </div>
  );
}

function TestResult({ test }: { test: { picture?: string; error?: string; channels?: { channel: number; name: string }[] } | null }) {
  const { t } = usePrefs();
  if (!test) return null;
  if (test.error) return <Alert tone="bad">{test.error}</Alert>;
  return (
    <div className="space-y-2">
      {test.picture && <><Alert tone="good">{t("stTestOk")}</Alert><img src={test.picture} alt="" className="w-full rounded-lg ring-1 ring-line" /></>}
      {test.channels && <><Alert tone="good">{t("stFound").replace("{n}", String(test.channels.length))}</Alert>
        <ul className="grid gap-1 text-xs text-muted sm:grid-cols-2">{test.channels.map((c) => <li key={c.channel}>{t("suChannel")} {c.channel}: <b className="text-fg">{c.name}</b></li>)}</ul></>}
    </div>
  );
}
