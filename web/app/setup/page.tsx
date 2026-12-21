"use client";
// Camera setup (company owners and admins): the edge devices that run the AI (office PC / Raspberry Pi 5), NVR / DVR
// hubs on their network, and the cameras: NVR channels, Wi-Fi / IP cameras and webcams. Camera passwords can be set
// here but are never shown again; the server only hands them to the edge device the camera belongs to.
import { useCallback, useEffect, useMemo, useState } from "react";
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
import { refreshCameras } from "@/lib/data";
import { ago } from "@/lib/format";
import { METRICS, formatMetric, metricInfo, metricOrder } from "@/lib/iot";
import type { UiKey } from "@/lib/i18n";

type Edge = { id: string; name: string; profile: "pc" | "pi5" | "other"; max_ai: number; last_seen: string | null; cameras: number;
  info: { os?: string; version?: string; hostname?: string; mem_free_mb?: number } };
type Hub = { id: string; name: string; brand: "dahua" | "hikvision" | "generic"; host: string; https: boolean; http_port: number;
  rtsp_port: number; username: string; channels: number; pc_id: string | null; has_password: boolean;
  rtsp_template: string | null; snapshot_template: string | null };
type Cam = { id: string; name: string; kind: "nvr" | "ip" | "webcam"; hub_id: string | null; channel: number | null; pc_id: string | null;
  enabled: boolean; ai_on: boolean; sort: number; hint: string | null; has_password: boolean; last_seen: string | null;
  source: { rtsp_url?: string; snapshot_url?: string; username?: string; index?: number | string };
  settings: { area?: Area; lunch?: { room?: string; from?: string; to?: string }; [k: string]: unknown } };
// What kind of place a camera looks at: decides what its AI looks for (edge/src/gateway/cameras.ts, AREA_PRESETS)
type Area = "work" | "meeting" | "lunch" | "general";
const AREAS: Area[] = ["work", "meeting", "lunch", "general"];
const AREA_ICON = { work: "grid", meeting: "users", lunch: "utensils", general: "door" } as const;
const areaOf = (c?: Cam): Area => (c?.settings.area && AREAS.includes(c.settings.area) ? c.settings.area : c?.settings.lunch ? "lunch" : "work");
type DeviceType = "esp32" | "arduino" | "raspberry_pi" | "smart_meter" | "other";
type Sensor = { id: string; name: string; device_type: DeviceType; model: string | null; metrics: string[]; room: string | null;
  notes: string | null; last_seen: string | null; last_values: Record<string, number> };
const DEVICE_TYPE: Record<DeviceType, UiKey> = { esp32: "suIotEsp32", arduino: "suIotArduino", raspberry_pi: "suIotPi", smart_meter: "suIotMeter", other: "suIotOther" };
type Data = { edges: Edge[]; hubs: Hub[]; cameras: Cam[]; default_camera: string | null; sensors: Sensor[] };
type Form = Record<string, string | boolean>;

const ONLINE_MS = 90_000;
/** Example JSON a sensor would send, from the metrics it was set up with. */
const SAMPLE: Record<string, number> = { temperature: 24.5, humidity: 55, co2: 820, pm25: 12, pm10: 20, tvoc: 150, aqi: 42, pressure: 1012,
  noise: 48, light: 320, motion: 1, power: 85, energy: 12.4, battery: 96 };
const sampleBody = (metrics?: string[]) =>
  JSON.stringify(Object.fromEntries((metrics?.length ? metrics : ["temperature", "humidity"]).map((k) => [k, SAMPLE[k] ?? 1])));
const SENSOR_ONLINE_MS = 10 * 60_000;
const PROFILE: Record<Edge["profile"], UiKey> = { pc: "suProfilePc", pi5: "suProfilePi", other: "suProfileOther" };

async function send(method: string, path: string, body?: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const r = await fetch(path, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  return { ok: r.ok, data: await r.json().catch(() => ({})) };
}

/** Labelled input row. */
function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5 text-sm font-medium">
      <span>{label}</span>
      {children}
      {hint && <span className="block text-xs font-normal text-muted">{hint}</span>}
    </label>
  );
}

/** Centered dialog with a title, a body and a footer. */
function Dialog({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="card flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-5 py-3.5">
          <h2 className="flex-1 text-[15px] font-bold">{title}</h2>
          <Button size="sm" variant="ghost" icon="x" onClick={onClose} aria-label="Close" />
        </div>
        <div className="space-y-4 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

function Copy({ text }: { text: string }) {
  const { t } = usePrefs();
  const toast = useToast();
  return (
    <div className="flex items-start gap-2 rounded-lg bg-subtle p-2.5 ring-1 ring-line">
      <code className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-xs leading-relaxed">{text}</code>
      <Button size="sm" variant="ghost" icon="copy" aria-label={t("suCopy")}
        onClick={() => navigator.clipboard?.writeText(text).then(() => toast("success", t("suCopied")), () => toast("error", t("suCopyFailed")))} />
    </div>
  );
}

export default function SetupPage() {
  const { t, lang } = usePrefs();
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [dlg, setDlg] = useState<null | { kind: "edge" | "hub" | "cam" | "sensor"; id?: string; form: Form }>(null);
  const [token, setToken] = useState<null | { name: string; token: string; code: string | null; expires: string | null; profile: Edge["profile"] }>(null);
  const [sensorToken, setSensorToken] = useState<null | { name: string; token: string; metrics?: string[] }>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/manage", { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (r.ok) { setD(j as Data); setErr(null); } else setErr((j as { error?: string }).error ?? t("suLoadFailed"));
  }, [t]);
  useEffect(() => {
    load();
    const a = setInterval(load, 15_000), b = setInterval(() => setNow(Date.now()), 5000);
    return () => { clearInterval(a); clearInterval(b); };
  }, [load]);

  const changed = () => { refreshCameras(); load(); };
  const edgeName = useMemo(() => new Map((d?.edges ?? []).map((e) => [e.id, e.name])), [d]);
  const hubById = useMemo(() => new Map((d?.hubs ?? []).map((h) => [h.id, h])), [d]);
  const online = (e: Edge) => !!e.last_seen && now - new Date(e.last_seen).getTime() < ONLINE_MS;

  // ------------------------------------------------------------------ save a dialog
  const save = async () => {
    if (!dlg) return;
    const f = dlg.form;
    setBusy(true);
    let r: { ok: boolean; data: Record<string, unknown> };
    if (dlg.kind === "edge") {
      const body = { name: f.name, profile: f.profile, max_ai: Number(f.max_ai) };
      r = dlg.id ? await send("PATCH", `/api/manage/edges/${dlg.id}`, body) : await send("POST", "/api/manage/edges", body);
      if (r.ok && !dlg.id) setToken({ name: String(f.name), token: String(r.data.token), code: r.data.setup_code ? String(r.data.setup_code) : null,
        expires: r.data.setup_code_expires ? String(r.data.setup_code_expires) : null, profile: f.profile as Edge["profile"] });
    } else if (dlg.kind === "sensor") {
      const metrics = [...String(f.metrics).split(","), ...String(f.custom).split(",")].map((x) => x.trim()).filter(Boolean);
      if (!metrics.length) { setBusy(false); toast("error", t("suIotNothing")); return; }
      const body = { name: f.name, device_type: f.device_type, model: f.model, metrics, room: f.room, notes: f.notes };
      r = dlg.id ? await send("PATCH", `/api/manage/sensors/${dlg.id}`, body) : await send("POST", "/api/manage/sensors", body);
      if (r.ok && !dlg.id) setSensorToken({ name: String(f.name), token: String(r.data.token), metrics });
    } else if (dlg.kind === "hub") {
      const body: Record<string, unknown> = { name: f.name, brand: f.brand, host: f.host, https: f.https, http_port: f.http_port,
        rtsp_port: f.rtsp_port, username: f.username, channels: Number(f.channels), pc_id: f.pc_id || null,
        rtsp_template: f.rtsp_template, snapshot_template: f.snapshot_template };
      if (!dlg.id || f.password !== "") body.password = f.password;
      r = dlg.id ? await send("PATCH", `/api/manage/hubs/${dlg.id}`, body) : await send("POST", "/api/manage/hubs", body);
    } else {
      const body: Record<string, unknown> = { name: f.name, hint: f.hint };
      const cur = d?.cameras.find((c) => c.id === dlg.id);
      if (!cur?.hub_id) body.pc_id = f.pc_id || null;
      const kind = cur?.kind ?? f.kind;
      if (kind === "webcam") body.index = f.index;
      if (kind === "ip") {
        Object.assign(body, { rtsp_url: f.rtsp_url, snapshot_url: f.snapshot_url, username: f.username });
        if (!dlg.id || f.password !== "") body.password = f.password;
      }
      // keep the camera's other settings (e.g. its AI tuning); set the area type and, for lunch areas, the lunch times
      const settings: Record<string, unknown> = { ...(cur?.settings ?? {}), area: f.area };
      if (f.area === "lunch") settings.lunch = { room: f.lunch_room || undefined, from: f.lunch_from || undefined, to: f.lunch_to || undefined };
      else delete settings.lunch;
      body.settings = settings;
      if (f.default) body.default = true;
      r = dlg.id ? await send("PATCH", `/api/manage/cameras/${dlg.id}`, body) : await send("POST", "/api/manage/cameras", { ...body, kind });
    }
    setBusy(false);
    if (!r.ok) { toast("error", String(r.data.error ?? t("suSaveFailed"))); return; }
    toast("success", t("suSaved"));
    setDlg(null);
    changed();
  };

  const remove = async (what: "edges" | "hubs" | "cameras" | "sensors", id: string, q: string) => {
    if (!window.confirm(q)) return;
    const r = await send("DELETE", `/api/manage/${what}/${id}`);
    if (!r.ok) { toast("error", String(r.data.error ?? t("suSaveFailed"))); return; }
    toast("success", t("suRemoved"));
    changed();
  };
  const patchCam = async (c: Cam, body: Record<string, unknown>) => {
    const r = await send("PATCH", `/api/manage/cameras/${c.id}`, body);
    if (!r.ok) toast("error", String(r.data.error ?? t("suSaveFailed")));
    changed();
  };
  const newToken = async (e: Edge) => {
    if (!window.confirm(t("suNewTokenQ").replace("{name}", e.name))) return;
    const r = await send("POST", `/api/manage/edges/${e.id}/token`);
    if (r.ok) setToken({ name: e.name, token: String(r.data.token), code: r.data.setup_code ? String(r.data.setup_code) : null,
      expires: r.data.setup_code_expires ? String(r.data.setup_code_expires) : null, profile: e.profile });
    else toast("error", String(r.data.error ?? t("suSaveFailed")));
  };

  const newSensorToken = async (x: Sensor) => {
    if (!window.confirm(t("suNewTokenQ").replace("{name}", x.name))) return;
    const r = await send("POST", `/api/manage/sensors/${x.id}/token`);
    if (r.ok) setSensorToken({ name: x.name, token: String(r.data.token), metrics: x.metrics });
    else toast("error", String(r.data.error ?? t("suSaveFailed")));
  };
  const sensorOnline = (x: Sensor) => !!x.last_seen && now - new Date(x.last_seen).getTime() < SENSOR_ONLINE_MS;

  // ------------------------------------------------------------------ open dialogs
  const firstEdge = d?.edges[0]?.id ?? "";
  const openEdge = (e?: Edge) => setDlg({ kind: "edge", id: e?.id, form: { name: e?.name ?? "", profile: e?.profile ?? "pc", max_ai: String(e?.max_ai ?? 2) } });
  const openHub = (h?: Hub) => setDlg({ kind: "hub", id: h?.id, form: {
    name: h?.name ?? "", brand: h?.brand ?? "dahua", host: h?.host ?? "", https: h?.https ?? true, http_port: String(h?.http_port ?? 443),
    rtsp_port: String(h?.rtsp_port ?? 554), username: h?.username ?? "admin", password: "", channels: String(h?.channels ?? 8),
    pc_id: h ? h.pc_id ?? "" : firstEdge, rtsp_template: h?.rtsp_template ?? "", snapshot_template: h?.snapshot_template ?? "" } });
  const openCam = (c?: Cam, kind: "ip" | "webcam" = "ip") => setDlg({ kind: "cam", id: c?.id, form: {
    kind: c?.kind ?? kind, name: c?.name ?? "", hint: c?.hint ?? "", pc_id: c ? c.pc_id ?? "" : firstEdge,
    rtsp_url: c?.source.rtsp_url ?? "", snapshot_url: c?.source.snapshot_url ?? "", username: c?.source.username ?? "",
    password: "", index: String(c?.source.index ?? 0), default: !!c && d?.default_camera === c.id,
    area: areaOf(c), lunch_room: c?.settings.lunch?.room ?? "", lunch_from: c?.settings.lunch?.from ?? "", lunch_to: c?.settings.lunch?.to ?? "" } });

  const openSensor = (x?: Sensor) => {
    const have = x?.metrics ?? ["temperature", "humidity"];
    setDlg({ kind: "sensor", id: x?.id, form: { name: x?.name ?? "", device_type: x?.device_type ?? "esp32", model: x?.model ?? "",
      metrics: have.filter((k) => METRICS[k]).join(","), custom: have.filter((k) => !METRICS[k]).join(", "),
      room: x?.room ?? "", notes: x?.notes ?? "" } });
  };
  const toggleMetric = (k: string) => setDlg((x) => {
    if (!x) return x;
    const cur = String(x.form.metrics).split(",").filter(Boolean);
    return { ...x, form: { ...x.form, metrics: (cur.includes(k) ? cur.filter((m) => m !== k) : [...cur, k]).join(",") } };
  });
  const set = (k: string, v: string | boolean) => setDlg((x) => (x ? { ...x, form: { ...x.form, [k]: v } } : x));
  const field = "field w-full";
  const edgeSelect = (k: string, disabled = false) => (
    <select className={field} value={String(dlg?.form[k] ?? "")} onChange={(e) => set(k, e.target.value)} disabled={disabled}>
      <option value="">{t("suNoEdge")}</option>
      {d?.edges.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
    </select>
  );

  const camType = (c: Cam) => c.kind === "nvr"
    ? `${hubById.get(c.hub_id ?? "")?.name ?? "NVR"} · ${t("suChannel")} ${c.channel}`
    : c.kind === "ip" ? t("suTypeIp") : `${t("suTypeWebcam")} ${c.source.index ?? 0}`;

  if (err) return <div className="space-y-6"><PageHeader title={t("setup")} icon="settings" /><Alert tone="bad">{err}</Alert></div>;

  return (
    <div className="space-y-6">
      <PageHeader title={t("setup")} icon="settings" eyebrow={t("suEyebrow")} description={t("suDesc")}
        meta={d && <>
          <MetaChip><Icon name="server" size={13} />{d.edges.filter(online).length}/{d.edges.length} {t("suEdgesOnline")}</MetaChip>
          <MetaChip><Icon name="camera" size={13} />{d.cameras.filter((c) => c.enabled).length} {t("suCamsOn")}</MetaChip>
        </>} />

      {/* ------------------------------------------------ edge devices */}
      <Card className="overflow-hidden">
        <CardHeader title={t("suEdges")} description={t("suEdgesSub")} icon="server" count={d?.edges.length || undefined}
          actions={<Button size="sm" icon="plus" onClick={() => openEdge()}>{t("suAddEdge")}</Button>} />
        {!d ? <div className="space-y-2 px-5 pb-5"><Skeleton className="h-14" /></div>
          : !d.edges.length ? <EmptyState compact icon="server" title={t("suNoEdges")} description={t("suNoEdgesSub")} />
          : <ul className="divide-y divide-line border-t border-line">
            {d.edges.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-[1_1_14rem]">
                  <p className="flex items-center gap-2 text-sm font-semibold">{e.name}
                    <Badge tone={online(e) ? "good" : "neutral"} dot pulse={online(e)}>{online(e) ? t("suOnline") : e.last_seen ? t("suOffline") : t("suNeverSeen")}</Badge></p>
                  <p className="truncate text-xs text-muted">
                    {t(PROFILE[e.profile])} · {e.cameras} {t("suCamsN")} · {t("suAiMax").replace("{n}", String(e.max_ai))}
                    {e.last_seen ? ` · ${t("suSeen")} ${ago(e.last_seen, now)}` : ""}{e.info?.hostname ? ` · ${e.info.hostname}` : ""}{e.info?.version ? ` · v${e.info.version}` : ""}
                  </p>
                </div>
                <Button size="sm" variant="ghost" icon="edit" onClick={() => openEdge(e)}>{t("suEdit")}</Button>
                <Button size="sm" variant="ghost" icon="refresh" onClick={() => newToken(e)}>{t("suNewToken")}</Button>
                <Button size="sm" variant="ghost" icon="trash" aria-label={t("suRemove")}
                  onClick={() => remove("edges", e.id, t("suRemoveEdgeQ").replace("{name}", e.name))} />
              </li>))}
          </ul>}
      </Card>

      {/* ------------------------------------------------ hubs */}
      <Card className="overflow-hidden">
        <CardHeader title={t("suHubs")} description={t("suHubsSub")} icon="layers" count={d?.hubs.length || undefined}
          actions={<Button size="sm" icon="plus" variant="outline" onClick={() => openHub()}>{t("suAddHub")}</Button>} />
        {d && (!d.hubs.length ? <EmptyState compact icon="layers" title={t("suNoHubs")} description={t("suNoHubsSub")} />
          : <ul className="divide-y divide-line border-t border-line">
            {d.hubs.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-[1_1_14rem]">
                  <p className="flex items-center gap-2 text-sm font-semibold">{h.name}<Badge>{h.brand}</Badge></p>
                  <p className="truncate text-xs text-muted">{h.host} · {h.channels} {t("suChannels")} · {h.pc_id ? edgeName.get(h.pc_id) : t("suNoEdge")}
                    {!h.has_password ? ` · ${t("suNoPassword")}` : ""}</p>
                </div>
                <Button size="sm" variant="ghost" icon="edit" onClick={() => openHub(h)}>{t("suEdit")}</Button>
                <Button size="sm" variant="ghost" icon="trash" aria-label={t("suRemove")}
                  onClick={() => remove("hubs", h.id, t("suRemoveHubQ").replace("{name}", h.name))} />
              </li>))}
          </ul>)}
      </Card>

      {/* ------------------------------------------------ cameras */}
      <Card className="overflow-hidden">
        <CardHeader title={t("suCams")} description={t("suCamsSub")} icon="camera" count={d?.cameras.length || undefined}
          actions={<>
            <Button size="sm" icon="plus" variant="outline" onClick={() => openCam(undefined, "ip")}>{t("suAddIp")}</Button>
            <Button size="sm" icon="plus" variant="outline" onClick={() => openCam(undefined, "webcam")}>{t("suAddWebcam")}</Button>
          </>} />
        {d && (!d.cameras.length ? <EmptyState compact icon="camera" title={t("suNoCams")} description={t("suNoCamsSub")} />
          : <div className="overflow-x-auto border-t border-line">
            <table className="w-full text-sm">
              <thead className="bg-tint/70 text-left text-[0.72rem] font-semibold uppercase tracking-wider text-muted"><tr>
                <th className="px-5 py-3 font-semibold">{t("suName")}</th><th className="px-3 py-3 font-semibold">{t("suType")}</th>
                <th className="px-3 py-3 font-semibold">{t("suEdge")}</th><th className="px-3 py-3 font-semibold">{t("suData")}</th>
                <th className="px-3 py-3 font-semibold">{t("suOn")}</th><th className="px-5 py-3" /></tr></thead>
              <tbody className="divide-y divide-line">
                {d.cameras.map((c) => {
                  const fresh = !!c.last_seen && now - new Date(c.last_seen).getTime() < 10 * 60e3;
                  return (
                    <tr key={c.id} className={c.enabled ? "" : "opacity-60"}>
                      <td className="px-5 py-2.5">
                        <p className="flex items-center gap-1.5 font-medium">{c.name}
                          {d.default_camera === c.id && <Badge tone="accent">{t("suDefault")}</Badge>}
                          {areaOf(c) !== "work" && <Badge tone={areaOf(c) === "lunch" ? "purple" : "neutral"} icon={AREA_ICON[areaOf(c)]}>{t(`area_${areaOf(c)}`)}</Badge>}
                          {c.ai_on && <Badge tone="accent" icon="spark">AI</Badge>}</p>
                        {c.hint && <p className="text-xs text-muted">{c.hint}</p>}
                      </td>
                      <td className="px-3 py-2.5 text-muted">{camType(c)}</td>
                      <td className="px-3 py-2.5 text-muted">{c.pc_id ? edgeName.get(c.pc_id) : <span className="text-warn">{t("suNoEdge")}</span>}</td>
                      <td className="px-3 py-2.5">{c.last_seen ? <Badge tone={fresh ? "good" : "neutral"} dot>{ago(c.last_seen, now)}</Badge> : <span className="text-xs text-muted">{t("suNone")}</span>}</td>
                      <td className="px-3 py-2.5"><Switch checked={c.enabled} label={`${t("suOn")} ${c.name}`} onChange={(v) => patchCam(c, { enabled: v })} /></td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right">
                        <Button size="sm" variant="ghost" icon="edit" onClick={() => openCam(c)}>{t("suEdit")}</Button>
                        {c.kind !== "nvr" && <Button size="sm" variant="ghost" icon="trash" aria-label={t("suRemove")}
                          onClick={() => remove("cameras", c.id, t("suRemoveCamQ").replace("{name}", c.name))} />}
                      </td>
                    </tr>);
                })}
              </tbody>
            </table>
          </div>)}
      </Card>

      {/* ------------------------------------------------ temperature / humidity sensors */}
      <Card className="overflow-hidden">
        <CardHeader title={t("suSensors")} description={t("suSensorsSub")} icon="gauge" count={d?.sensors.length || undefined}
          actions={<Button size="sm" icon="plus" variant="outline" onClick={() => openSensor()}>{t("suAddSensor")}</Button>} />
        {d && (!d.sensors.length ? <EmptyState compact icon="gauge" title={t("suNoSensors")} description={t("suNoSensorsSub")} />
          : <ul className="divide-y divide-line border-t border-line">
            {d.sensors.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-[1_1_14rem] space-y-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">{x.name}
                    <Badge>{t(DEVICE_TYPE[x.device_type] ?? "suIotOther")}</Badge>
                    <Badge tone={sensorOnline(x) ? "good" : "neutral"} dot pulse={sensorOnline(x)}>
                      {sensorOnline(x) ? t("suOnline") : x.last_seen ? t("suOffline") : t("suWaiting")}</Badge></p>
                  <p className="truncate text-xs text-muted">
                    {[x.model, x.room, x.notes].filter(Boolean).join(" · ") || "—"}{x.last_seen ? ` · ${t("suSeen")} ${ago(x.last_seen, now)}` : ""}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {metricOrder([...new Set([...x.metrics, ...Object.keys(x.last_values)])]).map((k) => {
                      const has = x.last_values[k] !== undefined;
                      return (
                        <span key={k} className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] ring-1 ${has ? "bg-subtle text-fg ring-line" : "text-muted ring-line/70"}`}>
                          <Icon name={metricInfo(k, lang).icon} size={11} />{metricInfo(k, lang).label}
                          <span className="num font-medium">{has ? formatMetric(k, x.last_values[k], lang) : t("suIotNoData")}</span>
                        </span>);
                    })}
                  </div>
                </div>
                <Button size="sm" variant="ghost" icon="edit" onClick={() => openSensor(x)}>{t("suEdit")}</Button>
                <Button size="sm" variant="ghost" icon="refresh" onClick={() => newSensorToken(x)}>{t("suNewToken")}</Button>
                <Button size="sm" variant="ghost" icon="trash" aria-label={t("suRemove")}
                  onClick={() => remove("sensors", x.id, t("suRemoveSensorQ").replace("{name}", x.name))} />
              </li>))}
          </ul>)}
      </Card>

      {/* ------------------------------------------------ dialogs */}
      {dlg?.kind === "edge" && (
        <Dialog title={dlg.id ? t("suEditEdge") : t("suAddEdge")} onClose={() => setDlg(null)}
          footer={<><Button variant="ghost" onClick={() => setDlg(null)}>{t("cancel")}</Button><Button icon="check" loading={busy} onClick={save}>{t("suSave")}</Button></>}>
          <Field label={t("suName")}><input className={field} value={String(dlg.form.name)} onChange={(e) => set("name", e.target.value)} placeholder={t("suEdgeNamePh")} maxLength={80} /></Field>
          <Field label={t("suProfile")} hint={t("suProfileHint")}>
            <select className={field} value={String(dlg.form.profile)} onChange={(e) => set("profile", e.target.value)}>
              <option value="pc">{t("suProfilePc")}</option><option value="pi5">{t("suProfilePi")}</option><option value="other">{t("suProfileOther")}</option>
            </select></Field>
          <Field label={t("suMaxAi")} hint={t("suMaxAiHint")}><input className={field} type="number" min={0} max={16} value={String(dlg.form.max_ai)} onChange={(e) => set("max_ai", e.target.value)} /></Field>
        </Dialog>
      )}

      {dlg?.kind === "hub" && (
        <Dialog title={dlg.id ? t("suEditHub") : t("suAddHub")} onClose={() => setDlg(null)}
          footer={<><Button variant="ghost" onClick={() => setDlg(null)}>{t("cancel")}</Button><Button icon="check" loading={busy} onClick={save}>{t("suSave")}</Button></>}>
          <Field label={t("suName")}><input className={field} value={String(dlg.form.name)} onChange={(e) => set("name", e.target.value)} placeholder="Office NVR" maxLength={80} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("suBrand")}>
              <select className={field} value={String(dlg.form.brand)} onChange={(e) => set("brand", e.target.value)}>
                <option value="dahua">Dahua / CP Plus / Amcrest</option><option value="hikvision">Hikvision / HiLook</option><option value="generic">{t("suBrandOther")}</option>
              </select></Field>
            <Field label={t("suChannels")}><input className={field} type="number" min={1} max={128} value={String(dlg.form.channels)} onChange={(e) => set("channels", e.target.value)} /></Field>
          </div>
          <Field label={t("suHost")} hint={t("suHostHint")}><input className={field} value={String(dlg.form.host)} onChange={(e) => set("host", e.target.value)} placeholder="192.168.0.200" /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("suWebPort")}><input className={field} type="number" value={String(dlg.form.http_port)} onChange={(e) => set("http_port", e.target.value)} /></Field>
            <Field label="RTSP"><input className={field} type="number" value={String(dlg.form.rtsp_port)} onChange={(e) => set("rtsp_port", e.target.value)} /></Field>
            <label className="flex items-end gap-2 pb-2 text-sm font-medium"><Switch checked={!!dlg.form.https} label="HTTPS" onChange={(v) => { set("https", v); set("http_port", v ? "443" : "80"); }} />HTTPS</label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("suUser")}><input className={field} value={String(dlg.form.username)} onChange={(e) => set("username", e.target.value)} autoComplete="off" /></Field>
            <Field label={t("suPassword")} hint={dlg.id ? t("suPasswordKeep") : undefined}>
              <input className={field} type="password" value={String(dlg.form.password)} onChange={(e) => set("password", e.target.value)} autoComplete="new-password" /></Field>
          </div>
          {dlg.form.brand === "generic" && <>
            <Field label={t("suRtspTpl")} hint={t("suTplHint")}><input className={field} value={String(dlg.form.rtsp_template)} onChange={(e) => set("rtsp_template", e.target.value)} placeholder="rtsp://{user}:{password}@{host}:{rtsp_port}/ch{channel}" /></Field>
            <Field label={t("suSnapTpl")}><input className={field} value={String(dlg.form.snapshot_template)} onChange={(e) => set("snapshot_template", e.target.value)} placeholder="http://{host}/snapshot?channel={channel}" /></Field>
          </>}
          <Field label={t("suEdge")} hint={t("suHubEdgeHint")}>{edgeSelect("pc_id")}</Field>
        </Dialog>
      )}

      {dlg?.kind === "cam" && (() => {
        const cur = d?.cameras.find((c) => c.id === dlg.id);
        const kind = cur?.kind ?? dlg.form.kind;
        return (
          <Dialog title={dlg.id ? t("suEditCam") : kind === "webcam" ? t("suAddWebcam") : t("suAddIp")} onClose={() => setDlg(null)}
            footer={<><Button variant="ghost" onClick={() => setDlg(null)}>{t("cancel")}</Button><Button icon="check" loading={busy} onClick={save}>{t("suSave")}</Button></>}>
            <Field label={t("suName")}><input className={field} value={String(dlg.form.name)} onChange={(e) => set("name", e.target.value)} placeholder={t("suCamNamePh")} maxLength={80} /></Field>
            <Field label={t("suHint")}><input className={field} value={String(dlg.form.hint)} onChange={(e) => set("hint", e.target.value)} maxLength={120} /></Field>
            {kind === "ip" && <>
              <Field label={t("suRtsp")} hint={t("suRtspHint")}><input className={field} value={String(dlg.form.rtsp_url)} onChange={(e) => set("rtsp_url", e.target.value)} placeholder="rtsp://admin:{password}@192.168.0.55:554/stream1" /></Field>
              <Field label={t("suSnapUrl")} hint={t("suSnapHint")}><input className={field} value={String(dlg.form.snapshot_url)} onChange={(e) => set("snapshot_url", e.target.value)} placeholder="http://192.168.0.55/snapshot.jpg" /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("suUser")}><input className={field} value={String(dlg.form.username)} onChange={(e) => set("username", e.target.value)} autoComplete="off" /></Field>
                <Field label={t("suPassword")} hint={cur ? (cur.has_password ? t("suPasswordKeep") : t("suNoPassword")) : undefined}>
                  <input className={field} type="password" value={String(dlg.form.password)} onChange={(e) => set("password", e.target.value)} autoComplete="new-password" /></Field>
              </div>
            </>}
            {kind === "webcam" && (
              <Field label={t("suWebcamIndex")} hint={t("suWebcamHint")}><input className={field} value={String(dlg.form.index)} onChange={(e) => set("index", e.target.value)} /></Field>)}
            <Field label={t("suEdge")} hint={cur?.hub_id ? t("suNvrEdgeHint") : t("suCamEdgeHint")}>{edgeSelect("pc_id", !!cur?.hub_id)}</Field>
            <label className="flex items-center gap-2.5 text-sm"><Switch checked={!!dlg.form.default} label={t("suMakeDefault")} onChange={(v) => set("default", v)} />{t("suMakeDefault")}</label>
            <Field label={t("suArea")} hint={t(`area_${dlg.form.area as Area}Hint`)}>
              <select className={field} value={String(dlg.form.area)} onChange={(e) => set("area", e.target.value)}>
                {AREAS.map((a) => <option key={a} value={a}>{t(`area_${a}`)}</option>)}
              </select></Field>
            {dlg.form.area === "lunch" && (<>
              <p className="text-xs text-muted">{t("suLunchTimes")}</p>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label={t("suRoom")}><input className={field} value={String(dlg.form.lunch_room)} onChange={(e) => set("lunch_room", e.target.value)} placeholder="Kitchen" /></Field>
                <Field label={t("suFrom")}><input className={field} type="time" value={String(dlg.form.lunch_from)} onChange={(e) => set("lunch_from", e.target.value)} /></Field>
                <Field label={t("suTo")}><input className={field} type="time" value={String(dlg.form.lunch_to)} onChange={(e) => set("lunch_to", e.target.value)} /></Field>
              </div></>)}
          </Dialog>);
      })()}

      {dlg?.kind === "sensor" && (() => {
        const picked = String(dlg.form.metrics).split(",").filter(Boolean);
        const section = "border-t border-line pt-4 text-xs font-semibold uppercase tracking-wide text-muted";
        return (
          <Dialog title={dlg.id ? t("suEditSensor") : t("suAddSensor")} onClose={() => setDlg(null)}
            footer={<><Button variant="ghost" onClick={() => setDlg(null)}>{t("cancel")}</Button><Button icon="check" loading={busy} onClick={save}>{t("suSave")}</Button></>}>
            <Field label={t("suName")}><input className={field} value={String(dlg.form.name)} onChange={(e) => set("name", e.target.value)} placeholder={t("suSensorNamePh")} maxLength={80} /></Field>
            <p className={section}>{t("suIotDevice")}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("suIotType")}>
                <select className={field} value={String(dlg.form.device_type)} onChange={(e) => set("device_type", e.target.value)}>
                  {(Object.keys(DEVICE_TYPE) as DeviceType[]).map((k) => <option key={k} value={k}>{t(DEVICE_TYPE[k])}</option>)}
                </select></Field>
              <Field label={t("suIotModel")}><input className={field} value={String(dlg.form.model)} onChange={(e) => set("model", e.target.value)} placeholder={t("suIotModelPh")} maxLength={80} /></Field>
            </div>
            <p className={section}>{t("suIotMeasures")}</p>
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {Object.keys(METRICS).map((k) => {
                  const on = picked.includes(k), mi = metricInfo(k, lang);
                  return (
                    <button key={k} type="button" aria-pressed={on} onClick={() => toggleMetric(k)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 transition-colors ${on ? "bg-accent text-accent-fg ring-accent" : "bg-panel text-muted ring-line hover:text-fg"}`}>
                      <Icon name={on ? "check" : mi.icon} size={12} />{mi.label}{METRICS[k].unit ? <span className="opacity-70">{METRICS[k].unit}</span> : null}
                    </button>);
                })}
              </div>
              <p className="text-xs text-muted">{t("suIotMeasuresHint")}</p>
            </div>
            <Field label={t("suIotCustom")}><input className={field} value={String(dlg.form.custom)} onChange={(e) => set("custom", e.target.value)} placeholder={t("suIotCustomPh")} /></Field>
            <p className={section}>{t("suIotWhere")}</p>
            <Field label={t("suSensorRoom")}><input className={field} value={String(dlg.form.room)} onChange={(e) => set("room", e.target.value)} placeholder={t("suSensorRoomPh")} maxLength={80} /></Field>
            <Field label={t("suIotNotes")}><input className={field} value={String(dlg.form.notes)} onChange={(e) => set("notes", e.target.value)} placeholder={t("suIotNotesPh")} maxLength={300} /></Field>
          </Dialog>);
      })()}

      {sensorToken && (
        <Dialog title={t("suSensorTokenTitle").replace("{name}", sensorToken.name)} onClose={() => { setSensorToken(null); load(); }}
          footer={<Button icon="check" onClick={() => { setSensorToken(null); load(); }}>{t("suDone")}</Button>}>
          <Alert tone="warn" icon="shield">{t("suTokenOnce")}</Alert>
          <Copy text={sensorToken.token} />
          <p className="text-sm font-medium">{t("suSensorSend")}</p>
          <Copy text={`POST ${window.location.origin}/api/sensors/readings\nAuthorization: Bearer ${sensorToken.token}\nContent-Type: application/json\n\n${sampleBody(sensorToken.metrics)}`} />
          <p className="text-sm font-medium">{t("suSensorTest")}</p>
          <Copy text={`Invoke-RestMethod -Method Post -Uri ${window.location.origin}/api/sensors/readings -Headers @{Authorization="Bearer ${sensorToken.token}"} -ContentType "application/json" -Body '${sampleBody(sensorToken.metrics)}'`} />
          <p className="text-xs text-muted">{t("suSensorNote")}</p>
        </Dialog>
      )}

      {token && (
        <Dialog title={t("suTokenTitle").replace("{name}", token.name)} onClose={() => setToken(null)}
          footer={<Button icon="check" onClick={() => setToken(null)}>{t("suDone")}</Button>}>
          {token.code && token.profile === "pi5" && (<>
            <p className="text-sm">{t("suPiSteps")}</p>
            <Copy text={`curl -fsSL ${window.location.origin}/downloads/install-pi.sh | sudo bash -s -- --setup-code ${token.code}`} />
            <p className="text-xs text-muted">{t("suPiNote").replace("{date}", token.expires ? new Date(token.expires).toLocaleDateString() : "")}</p>
          </>)}
          {token.code && token.profile !== "pi5" && (<>
            <p className="text-sm">{t("suSetupSteps")}</p>
            <ol className="ml-5 list-decimal space-y-1 text-sm">
              <li>{t("suSetupStep1")} <a className="font-medium text-accent underline" href="/downloads/NetraIQ-Edge-Setup.exe" download>NetraIQ-Edge-Setup.exe</a></li>
              <li>{t("suSetupStep2")}</li>
            </ol>
            <div className="flex items-center gap-3 rounded-lg bg-subtle px-4 py-3 ring-1 ring-line">
              <code className="flex-1 font-mono text-2xl font-semibold tracking-widest">{token.code}</code>
              <Button size="sm" variant="ghost" icon="copy" aria-label={t("suCopy")} onClick={() => navigator.clipboard?.writeText(token.code!)} />
            </div>
            <p className="text-xs text-muted">{t("suSetupNote").replace("{date}", token.expires ? new Date(token.expires).toLocaleDateString() : "")}</p>
          </>)}
          <details className="space-y-3" open={!token.code}>
            <summary className="cursor-pointer text-sm font-medium">{t("suByHand")}</summary>
            <Alert tone="warn" icon="shield">{t("suTokenOnce")}</Alert>
            <Copy text={token.token} />
            <p className="text-sm font-medium">{token.profile === "pi5" ? t("suInstallPi") : t("suInstallPc")}</p>
            <Copy text={token.profile === "pi5"
              ? `bash deploy/edge/install.sh --server ${window.location.origin} --token ${token.token}`
              : `powershell -ExecutionPolicy Bypass -File deploy\\edge\\install.ps1 -Server ${window.location.origin} -Token ${token.token}`} />
            <p className="text-xs text-muted">{t("suInstallNote")}</p>
          </details>
        </Dialog>
      )}
    </div>
  );
}
