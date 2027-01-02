import { useEffect, useState, type ReactNode } from "react";
import { call, host } from "../api.ts";
import { t } from "../text.ts";
import type { Settings } from "../types.ts";
import { ask, Button, Choice, Field, say, Switch, Top } from "../ui.tsx";

const DAYS: [string, string][] = [["mon", "Mon"], ["tue", "Tue"], ["wed", "Wed"], ["thu", "Thu"], ["fri", "Fri"], ["sat", "Sat"], ["sun", "Sun"]];
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="card part"><h2>{title}</h2><div>{children}</div></section>;
export async function restoreBackup() {
  const folder = await host!.chooseFolder(t("Choose a WorkPass backup folder"));
  if (!folder || !await ask(t("Put this backup in place of the present data? The present data is kept in the folder before-restore."), t("Restore backup"))) return;
  const r = await host!.restore(folder);
  if (r.error) say(r.error, true);
}
export function SettingsPage({ s }: { s: Settings }) {
  const put = (b: Partial<Settings>) => call("PATCH", "/api/settings", b).then(() => say("Saved."), (e) => say(e.message, true));
  const [auto, setAuto] = useState<boolean | null>(null), [office, setOffice] = useState(s.office), [keep, setKeep] = useState(String(s.keep_photos_days)), [alert, setAlert] = useState(String(Math.round(s.camera_alert_s / 60))), [pin, setPin] = useState({ now: "", next: "", again: "" });
  useEffect(() => { void host?.autostart().then(setAuto); }, []);
  const savePin = async (next: string | null) => { await call("POST", "/api/pin", { pin: next, current: pin.now }); setPin({ now: "", next: "", again: "" }); say(next ? "PIN saved. WorkPass asks for it at every start." : "PIN removed."); };
  const backup = async () => { const folder = await host!.chooseFolder(t("Choose where to save the backup")); if (!folder) return; const r = await call<{ folder: string }>("POST", "/api/backup", { folder }); say(t("Backup saved in {folder}", { folder: r.folder })); };
  return <><Top title={t("Settings")} /><div className="settings">
    <Part title={t("Language and look")}><Choice label={t("Language")} value={s.language} set={(language) => put({ language })} options={[["en", "English"], ["gu", "ગુજરાતી"]]} /><Choice label={t("Look")} value={s.theme} set={(theme) => put({ theme })} options={[["auto", t("Like Windows")], ["light", t("Light")], ["dark", t("Dark")]]} /></Part>
    <Part title={t("Cameras")}><Switch on={s.watching} set={(watching) => put({ watching })} label={t("Watch the cameras")} hint={t("Off: nothing is counted. Use this while another WorkPass watches the same cameras.")} />
      <Field label={t("Video quality")} hint={t("Small needs less network and is less exact with faces.")}><select value={s.stream} onChange={(e) => put({ stream: e.target.value as "main" })}><option value="main">{t("Full quality, small only when it is lost")}</option><option value="sub">{t("Always small")}</option></select></Field>
      <Field label={t("Tell me when a counting camera has no picture for")}><span className="row"><input className="short" inputMode="numeric" value={alert} onChange={(e) => setAlert(e.target.value)} onBlur={() => Number(alert) !== Math.round(s.camera_alert_s / 60) && put({ camera_alert_s: Number(alert) * 60 })} /> {t("minutes")}</span></Field></Part>
    {host && <Part title="Windows"><Switch on={!!auto} disabled={auto === null} set={async (v) => setAuto(await host!.autostart(v))} label={t("Start with Windows")} hint={t("Recommended, so that counting goes on after a restart.")} /><Switch on={s.tray} set={(tray) => put({ tray })} label={t("Keep counting when the window is closed")} hint={t("WorkPass stays beside the clock. Use Quit there to stop it.")} /></Part>}
    <Part title={t("Office hours")}><div className="row"><input type="time" aria-label={t("From")} value={office.from} onChange={(e) => setOffice({ ...office, from: e.target.value })} /> – <input type="time" aria-label={t("To")} value={office.to} onChange={(e) => setOffice({ ...office, to: e.target.value })} /></div>
      <div className="days">{DAYS.map(([d, n]) => <button type="button" key={d} aria-pressed={office.days.includes(d)} onClick={() => setOffice({ ...office, days: office.days.includes(d) ? office.days.filter((x) => x !== d) : [...office.days, d] })}>{t(n)}</button>)}</div><Button disabled={JSON.stringify(office) === JSON.stringify(s.office)} onClick={() => put({ office })}>{t("Save")}</Button></Part>
    <Part title={t("PIN")}><p className="dim">{s.has_pin ? t("WorkPass asks for the PIN at every start. Counting goes on while it is locked.") : t("With a PIN, only people who know it can open WorkPass.")}</p>
      {s.has_pin && <Field label={t("Present PIN")}><input type="password" inputMode="numeric" autoComplete="off" value={pin.now} onChange={(e) => setPin({ ...pin, now: e.target.value })} /></Field>}<div className="two"><Field label={t("New PIN, 4 to 8 digits")}><input type="password" inputMode="numeric" autoComplete="new-password" value={pin.next} onChange={(e) => setPin({ ...pin, next: e.target.value })} /></Field><Field label={t("The same again")}><input type="password" inputMode="numeric" autoComplete="new-password" value={pin.again} onChange={(e) => setPin({ ...pin, again: e.target.value })} /></Field></div>
      <div className="row"><Button disabled={!/^\d{4,8}$/.test(pin.next) || pin.next !== pin.again || (s.has_pin && !pin.now)} onClick={() => savePin(pin.next)}>{s.has_pin ? t("Change PIN") : t("Set PIN")}</Button>{s.has_pin && <Button kind="quiet" disabled={!pin.now} onClick={() => savePin(null)}>{t("Remove PIN")}</Button>}</div></Part>
    <Part title={t("Photos and backup")}><Field label={t("Keep entry photos for")} hint={t("0 keeps them for ever. The counts always stay.")}><span className="row"><input className="short" inputMode="numeric" value={keep} onChange={(e) => setKeep(e.target.value)} /> {t("days")} <Button disabled={Number(keep) === s.keep_photos_days || !/^\d+$/.test(keep)} onClick={async () => { const n = Number(keep); if (n && !await ask(t("Photos older than {n} days will be deleted for good. Go on?", { n }), t("Keep {n} days", { n }))) return; await put({ keep_photos_days: n }); }}>{t("Save")}</Button></span></Field>
      {host && <div className="row"><Button icon="folder" onClick={backup}>{t("Back up now")}</Button><Button onClick={restoreBackup}>{t("Restore a backup")}</Button></div>}<p className="dim">{t("A backup holds entries, staff, photos and cameras. On another PC the camera passwords have to be typed again.")}</p></Part>
    {host && <Part title={t("About")}><p>NetraIQ WorkPass {host.version} · Hyphen Labs</p><p className="dim">{t("Everything stays on this PC. Nothing is sent to the internet.")}</p><div className="row"><Button icon="folder" onClick={() => host!.openFolder("data")}>{t("Data folder")}</Button><Button icon="folder" onClick={() => host!.openFolder("logs")}>{t("Log files")}</Button></div></Part>}
  </div></>;
}
