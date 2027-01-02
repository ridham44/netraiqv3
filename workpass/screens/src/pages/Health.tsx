import { useEffect, useState } from "react";
import { useData } from "../api.ts";
import { ago, dayName, hm, length, t } from "../text.ts";
import type { CamHealth, Health } from "../types.ts";
import { Button, Dialog, Empty, Top, Trouble } from "../ui.tsx";

const WHAT: Record<string, string> = { lost: "Connection lost", failed: "Could not connect", back: "Picture is back", sub: "Changed to the small stream", main: "Back to full quality", slept: "This PC was asleep" };
export function HealthPage({ watching }: { watching: boolean }) {
  const r = useData<Health>("/api/health", "health", "cameras", "settings"), [open, setOpen] = useState<CamHealth | null>(null), h = r.data;
  useEffect(() => { const i = setInterval(() => { if (!document.hidden) void r.reload(); }, 10_000); return () => clearInterval(i); }, [r.reload]);
  if (r.error) return <Trouble text={r.error} again={r.reload} />;
  if (!h) return <Top title={t("Health")} />;
  const gb = h.disk_free === null ? null : h.disk_free / 1e9, state = (c: CamHealth) => (!watching ? ["idle", t("Paused")] : c.alert ? ["bad", t("No picture")] : c.error ? ["warn", t("Reconnecting")] : c.stream === "sub" ? ["warn", t("Working, small stream")] : c.stream ? ["good", t("Working")] : c.ai ? ["warn", t("Connecting…")] : ["idle", t("Opens when you look")]);
  return <><Top title={t("Health")}><Button icon="refresh" onClick={r.reload}>{t("Look again")}</Button></Top>
    <div className="numbers flat"><div className="num"><b className={`state ${h.running ? "good" : "warn"}`}>{h.running ? t("Running") : t("Starting")}</b><span>{h.running ? t("camera AI") : t("camera AI, up to a minute the first time")}</span></div><div className="num"><b>{h.chip ? t("Graphics chip") : t("Processor")}</b><span>{h.chip ?? t("does the AI work")}</span></div><div className="num"><b className={gb !== null && gb < 5 ? "state bad" : ""}>{gb === null ? "–" : `${gb.toFixed(0)} GB`}</b><span>{t("free on the disk")}</span></div></div>
    {gb !== null && gb < 5 && <p className="warn">{t("The disk is almost full. New photos may not be saved. Free some space, or keep photos for fewer days in Settings.")}</p>}
    {!h.cameras.length ? <Empty icon="camera" title={t("No cameras yet.")} /> : <section className="card"><div className="scroll"><table className="data"><thead><tr><th>{t("Camera")}</th><th>{t("State")}</th><th>{t("Last picture")}</th><th>{t("Stream")}</th><th /></tr></thead><tbody>{h.cameras.map((c) => { const [k, s] = state(c); return <tr key={c.id}><th>{c.name}</th><td><span className={`state ${k}`}>{s}</span>{c.error && watching && <small className="dim block">{c.error}</small>}</td><td>{ago(c.last_picture)}</td><td>{c.stream === "main" ? t("Full quality") : c.stream === "sub" ? t("Small") : "–"}</td><td><Button kind="quiet" onClick={() => setOpen(c)}>{t("What happened")}</Button></td></tr>; })}</tbody></table></div></section>}
    <p className="dim">{t("When a camera stops, WorkPass reconnects by itself and uses the small stream meanwhile. Nothing has to be restarted.")}</p>
    {open && <Events c={open} onClose={() => setOpen(null)} />}</>;
}
function Events({ c, onClose }: { c: CamHealth; onClose: () => void }) {
  const r = useData<{ at: string; what: string; seconds: number | null; reason: string | null }[]>(`/api/health/${c.id}`, "health");
  return <Dialog title={c.name} sub={t("What happened with the connection, newest first")} onClose={onClose}>{!r.data ? <p className="dim">{t("Loading…")}</p> : !r.data.length ? <p className="dim">{t("Nothing to report.")}</p> : <table className="data"><tbody>{r.data.map((e, i) => <tr key={i}><td>{dayName(e.at.slice(0, 10), false)} {hm(e.at)}</td><th>{t(WHAT[e.what] ?? e.what)}</th><td>{e.seconds ? e.seconds < 60 ? t("{n} s", { n: Math.round(e.seconds) }) : length(Math.round(e.seconds / 60)) : ""}</td><td className="dim">{e.reason === "sub" || e.reason === "main" ? "" : e.reason}</td></tr>)}</tbody></table>}</Dialog>;
}
