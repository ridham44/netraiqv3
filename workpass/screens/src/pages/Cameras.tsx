import { useState } from "react";
import { call, useData } from "../api.ts";
import { t } from "../text.ts";
import type { Camera, Dept, Recorder, Setup } from "../types.ts";
import { ask, Button, Dialog, Empty, Field, say, Switch, Top, Trouble } from "../ui.tsx";
import { CameraDialog } from "../view.tsx";

const BRANDS: [string, string][] = [["dahua", "Dahua, CP Plus"], ["hikvision", "Hikvision"], ["generic", "Another brand"]];
/** Setting up, in the order it is done: recorder, cameras, departments with their doors. */
export function CamerasPage() {
  const r = useData<Setup>("/api/cameras", "cameras"), depts = useData<Dept[]>("/api/departments", "departments"), [rec, setRec] = useState<Recorder | "new" | null>(null), [cam, setCam] = useState<Camera | "ip" | "webcam" | null>(null), [see, setSee] = useState<{ c: Camera; edit: boolean } | null>(null);
  if (r.error) return <Trouble text={r.error} again={r.reload} />;
  const cams = r.data?.cameras ?? [], recs = r.data?.recorders ?? [], groups = [...recs.map((x) => ({ x, list: cams.filter((c) => c.recorder_id === x.id) })), { x: null, list: cams.filter((c) => !c.recorder_id) }];
  return <>
    <Top title={t("Cameras")}><Button icon="plus" kind={cams.length ? "" : "main"} onClick={() => setRec("new")}>{t("Recorder (NVR)")}</Button><Button icon="plus" onClick={() => setCam("ip")}>{t("IP camera")}</Button><Button icon="plus" onClick={() => setCam("webcam")}>{t("Webcam")}</Button></Top>
    <Departments list={depts.data ?? []} cams={cams} />
    {r.data && !cams.length && <Empty icon="camera" title={t("No cameras yet.")}><p>{t("Most offices have a recorder (NVR): add it once, and all its cameras are found.")}</p></Empty>}
    {groups.filter((g) => g.x || g.list.length).map(({ x, list }) => <section className="card" key={x?.id ?? "own"}>
      <div className="head"><div><h2>{x ? x.name : t("Cameras without a recorder")}</h2>{x && <p className="dim">{BRANDS.find((b) => b[0] === x.brand)?.[1]} · {x.host} · {t("{n} channels", { n: x.channels })}{!x.has_password && <span className="warn"> · {t("Password missing")}</span>}</p>}</div>{x && <Button icon="edit" onClick={() => setRec(x)}>{t("Edit")}</Button>}</div>
      <div className="scroll"><table className="data"><thead><tr><th>{t("Camera")}</th><th>{t("Used for")}</th><th>{t("Counting")}</th><th>{t("Switched on")}</th><th /></tr></thead><tbody>{list.map((c) => <Row key={c.id} c={c} depts={depts.data ?? []} edit={() => setCam(c)} see={(edit) => setSee({ c, edit })} />)}</tbody></table></div>
    </section>)}
    {rec && <RecorderForm r={rec === "new" ? null : rec} onClose={() => setRec(null)} />}{cam && <CameraForm c={cam} onClose={() => setCam(null)} />}{see && <CameraDialog cam={see.c} edit={see.edit} onClose={() => setSee(null)} />}
  </>;
}
function Row({ c, depts, edit, see }: { c: Camera; depts: Dept[]; edit: () => void; see: (edit: boolean) => void }) {
  const put = (b: object) => call("PATCH", `/api/cameras/${c.id}`, b).catch((e) => say(e.message, true)), use = c.door && c.dept_id ? `${c.door}:${c.dept_id}` : "";
  return <tr className={c.enabled ? "" : "off"}><th><button type="button" className="link" disabled={!c.enabled} onClick={() => see(false)}>{c.name}</button>{c.channel && <small className="dim"> {t("channel {n}", { n: c.channel })}</small>}{c.hint && <small className="dim"> {c.hint}</small>}</th>
    <td><select aria-label={t("Used for")} value={use} disabled={!c.enabled} onChange={(e) => { const [door, dept] = e.target.value.split(":"); void put(door ? { door, dept_id: dept, ai: true } : { door: null, dept_id: null }); }}><option value="">{t("No department")}</option>{depts.map((d) => <optgroup key={d.id} label={d.name}><option value={`in:${d.id}`}>{t("{name}: coming in", { name: d.name })}</option><option value={`out:${d.id}`}>{t("{name}: going out", { name: d.name })}</option></optgroup>)}</select></td>
    <td><Switch label="" on={c.ai} disabled={!c.enabled} set={(ai) => put({ ai })} />{c.ai && !c.lines.length && <span className="warn">{t("No counting line")}</span>}</td><td><Switch label="" on={c.enabled} set={(enabled) => put({ enabled })} /></td>
    <td className="actions"><Button kind="quiet" icon="line" disabled={!c.enabled} onClick={() => see(true)}>{t("Lines")}</Button><Button kind="quiet" icon="edit" aria-label={t("Edit {name}", { name: c.name })} onClick={edit} /></td></tr>;
}
function Departments({ list, cams }: { list: Dept[]; cams: Camera[] }) {
  const [edit, setEdit] = useState<Dept | "new" | null>(null), [name, setName] = useState(""), d = edit !== "new" ? edit : null;
  const open = (x: Dept | "new") => { setEdit(x); setName(x === "new" ? "" : x.name); }, save = async () => { await call(d ? "PATCH" : "POST", d ? `/api/departments/${d.id}` : "/api/departments", { name }); say("Saved."); setEdit(null); };
  return <section className="card"><div className="head"><div><h2>{t("Departments")}</h2><p className="dim">{t("Every department has its own doors and reports.")}</p></div><Button icon="plus" onClick={() => open("new")}>{t("Department")}</Button></div>
    <div className="chips">{list.map((x) => { const mine = cams.filter((c) => c.door && c.dept_id === x.id && c.enabled); return <button type="button" className="chip" key={x.id} onClick={() => open(x)}><strong>{x.name}</strong><small className={mine.length ? "dim" : "warn"}>{mine.length ? mine.map((c) => c.name).join(", ") : t("No door camera yet")}</small></button>; })}</div>
    {edit && <Dialog small title={d ? d.name : t("New department")} onClose={() => setEdit(null)} foot={<>{d && <Button kind="quiet" icon="trash" onClick={async () => { if (!await ask(t("Delete the department {name}? Its entries stay, but it gets no more reports.", { name: d.name }), t("Delete"))) return; await call("DELETE", `/api/departments/${d.id}`); setEdit(null); }}>{t("Delete")}</Button>}<span className="gap" /><Button kind="main" disabled={!name.trim()} onClick={save}>{t("Save")}</Button></>}><Field label={t("Name")}><input value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) save().catch((x) => say(x.message, true)); }} /></Field></Dialog>}
  </section>;
}

function RecorderForm({ r, onClose }: { r: Recorder | null; onClose: () => void }) {
  const [f, set] = useState({ name: r?.name ?? "NVR", brand: r?.brand ?? "dahua", host: r?.host ?? "", https: r?.https ?? false, http_port: String(r?.http_port ?? ""), rtsp_port: String(r?.rtsp_port ?? ""), username: r?.username ?? "admin", password: "", channels: String(r?.channels ?? 8), video_pattern: r?.video_pattern ?? "", picture_pattern: r?.picture_pattern ?? "" });
  const [found, setFound] = useState<{ channel: number; name: string }[] | null>(null), put = (k: keyof typeof f) => (e: { target: { value: string } }) => set({ ...f, [k]: e.target.value }), generic = f.brand === "generic";
  const body = () => ({ ...f, video_pattern: generic ? f.video_pattern : undefined, picture_pattern: generic ? f.picture_pattern : undefined });
  const look = async () => { const x = await call<{ channels: { channel: number; name: string }[] }>("POST", "/api/recorders/find", { ...body(), id: r?.id, channels: undefined }); setFound(x.channels); set((o) => ({ ...o, channels: String(Math.max(...x.channels.map((c) => c.channel))) })); };
  const save = async () => { if (r) await call("PATCH", `/api/recorders/${r.id}`, body()); else await call("POST", "/api/recorders", { ...body(), found }); say("Recorder saved."); onClose(); };
  return <Dialog title={r ? r.name : t("Add a recorder (NVR)")} onClose={onClose} foot={<>{r && <Button kind="quiet" icon="trash" onClick={async () => { if (!await ask(t("Remove {name} with all its cameras and their lines?", { name: r.name }), t("Remove"))) return; await call("DELETE", `/api/recorders/${r.id}`); onClose(); }}>{t("Remove")}</Button>}<span className="gap" /><Button icon="search" disabled={!f.host || (!f.password && !r?.has_password)} onClick={look}>{t("Test and find cameras")}</Button><Button kind="main" disabled={!f.host || !f.name} onClick={save}>{t("Save")}</Button></>}>
    <div className="two"><Field label={t("Name")}><input value={f.name} onChange={put("name")} /></Field><Field label={t("Brand")}><select value={f.brand} onChange={put("brand")}>{BRANDS.map(([v, n]) => <option key={v} value={v}>{t(n)}</option>)}</select></Field>
      <Field label={t("Address")}><input value={f.host} placeholder="192.168.0.200" onChange={put("host")} /></Field><Field label={t("Number of channels")}><input inputMode="numeric" value={f.channels} onChange={put("channels")} /></Field>
      <Field label={t("User name")}><input value={f.username} autoComplete="off" onChange={put("username")} /></Field><Field label={t("Password")} hint={r?.has_password ? t("Leave empty to keep the saved password.") : undefined}><input type="password" value={f.password} autoComplete="new-password" onChange={put("password")} /></Field></div>
    {found && <p className="good">{t("Connected. {n} cameras found:", { n: found.length })} {found.map((c) => c.name).join(", ")}</p>}
    <details open={generic}><summary>{t("Ports and addresses")}</summary><div className="two"><Field label={t("Web port")}><input inputMode="numeric" placeholder={f.https ? "443" : "80"} value={f.http_port} onChange={put("http_port")} /></Field><Field label={t("Video port (RTSP)")}><input inputMode="numeric" placeholder="554" value={f.rtsp_port} onChange={put("rtsp_port")} /></Field></div><Switch label={t("Secure web address (https)")} on={f.https} set={(https) => set({ ...f, https })} />
      {generic && <><Field label={t("Video address pattern")} hint={t("With {channel} for the number. Write {password} where the password belongs.", { channel: "{channel}", password: "{password}" })}><input value={f.video_pattern} placeholder="rtsp://{user}:{password}@{host}:{rtsp_port}/ch{channel}" onChange={put("video_pattern")} /></Field><Field label={t("Picture address pattern (optional)")}><input value={f.picture_pattern} onChange={put("picture_pattern")} /></Field></>}</details>
    <p className="dim">{t("The password is stored encrypted on this PC. After a few wrong tries a recorder blocks this PC for a while.")}</p>
  </Dialog>;
}
function CameraForm({ c, onClose }: { c: Camera | "ip" | "webcam"; onClose: () => void }) {
  const old = typeof c === "string" ? null : c, kind = typeof c === "string" ? c : c.kind, [f, set] = useState({ name: old?.name ?? "", hint: old?.hint ?? "", video_url: old?.video_url ?? "", username: old?.username ?? "", password: "", device: old?.device ?? "0" }), put = (k: keyof typeof f) => (e: { target: { value: string } }) => set({ ...f, [k]: e.target.value });
  const body = { name: f.name, hint: f.hint, ...(kind === "ip" ? { video_url: f.video_url, username: f.username, password: f.password } : kind === "webcam" ? { device: f.device } : {}) };
  const save = async () => { if (old) await call("PATCH", `/api/cameras/${old.id}`, body); else await call("POST", "/api/cameras", { kind, ...body }); say("Camera saved."); onClose(); };
  return <Dialog title={old ? old.name : kind === "ip" ? t("Add an IP camera") : t("Add a webcam")} onClose={onClose} foot={<>{old && kind !== "recorder" && <Button kind="quiet" icon="trash" onClick={async () => { if (!await ask(t("Remove the camera {name}? Its past entries stay.", { name: old.name }), t("Remove"))) return; await call("DELETE", `/api/cameras/${old.id}`); onClose(); }}>{t("Remove")}</Button>}<span className="gap" /><Button kind="main" disabled={!f.name.trim()} onClick={save}>{t("Save")}</Button></>}>
    <Field label={t("Name")}><input value={f.name} maxLength={80} autoFocus placeholder={t("Main door")} onChange={put("name")} /></Field>
    {kind === "ip" && <><Field label={t("Video address (RTSP)")}><input value={f.video_url} placeholder="rtsp://192.168.0.50:554/stream1" onChange={put("video_url")} /></Field><div className="two"><Field label={t("User name")}><input value={f.username} autoComplete="off" onChange={put("username")} /></Field><Field label={t("Password")} hint={old?.has_password ? t("Leave empty to keep the saved password.") : undefined}><input type="password" autoComplete="new-password" value={f.password} onChange={put("password")} /></Field></div></>}
    {kind === "webcam" && <Field label={t("Webcam number")} hint={t("0 is the first webcam of this PC.")}><input inputMode="numeric" value={f.device} onChange={put("device")} /></Field>}
    <Field label={t("Note (optional)")}><input value={f.hint} maxLength={120} onChange={put("hint")} /></Field>
  </Dialog>;
}
