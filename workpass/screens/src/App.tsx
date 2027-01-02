import { useEffect, useState } from "react";
import { call, connect, host, listen, useData } from "./api.ts";
import { Doors } from "./pages/Doors.tsx";
import { CamerasPage } from "./pages/Cameras.tsx";
import { HealthPage } from "./pages/Health.tsx";
import { People } from "./pages/People.tsx";
import { Reports } from "./pages/Reports.tsx";
import { restoreBackup, SettingsPage } from "./pages/Settings.tsx";
import { StaffPage } from "./pages/Staff.tsx";
import { clock, setLanguage, t, useLanguage } from "./text.ts";
import type { Health, Person, Settings, Setup } from "./types.ts";
import { Button, Icon, Messages, say, Trouble } from "./ui.tsx";

const PAGES: [string, string, string][] = [["doors", "Doors", "doors"], ["people", "People", "people"], ["reports", "Reports", "report"], ["staff", "Staff", "staff"], ["cameras", "Cameras", "camera"], ["health", "Health", "health"], ["settings", "Settings", "settings"]];
function look(theme: Settings["theme"]) { if (theme === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme; }

export function App() {
  useLanguage();
  const [lock, setLock] = useState<{ locked: boolean; has_pin: boolean } | null>(null), [lost, setLost] = useState("");
  const check = () => call("GET", "/api/lock").then((x) => { setLock(x); setLost(""); }, (e) => setLost(e.message));
  useEffect(() => { void check(); return listen((e) => { if (e.topic === "lock") void check(); }); }, []);
  useEffect(() => { connect(lock?.locked === false); return () => connect(false); }, [lock?.locked]);
  return <>{lost && !lock ? <div className="alone"><h1>NetraIQ WorkPass</h1><p>{t(lost)}</p><Button kind="main" onClick={check}>{t("Try again")}</Button></div> : !lock ? null : lock.locked ? <Locked open={check} /> : <Inside hasPin={lock.has_pin} relock={check} />}<Messages /></>;
}
function Locked({ open }: { open: () => void }) {
  const [pin, set] = useState(""), [wrong, setWrong] = useState("");
  const go = () => call("POST", "/api/unlock", { pin }).then(open, (e) => { setWrong(e.message); set(""); });
  return <form className="alone" onSubmit={(e) => { e.preventDefault(); void go(); }}><img src="/icon.svg" alt="" width={56} /><h1>{t("WorkPass is locked")}</h1><p className="dim">{t("Counting goes on.")}</p><input type="password" inputMode="numeric" autoFocus autoComplete="off" aria-label={t("PIN")} placeholder={t("PIN")} value={pin} onChange={(e) => set(e.target.value)} />{wrong && <p className="warn" role="alert">{t(wrong)}</p>}<button className="btn main" disabled={!pin}>{t("Open")}</button></form>;
}

function Inside({ hasPin, relock }: { hasPin: boolean; relock: () => void }) {
  const settings = useData<Settings>("/api/settings", "settings"), setup = useData<Setup>("/api/cameras", "cameras"), staff = useData<Person[]>("/api/staff", "staff"), health = useData<Health>("/api/health", "health"), [page, setPage] = useState("doors"), [skip, setSkip] = useState(false), s = settings.data;
  useEffect(() => { if (s) { setLanguage(s.language); look(s.theme); } }, [s]);
  useEffect(() => { document.querySelector("main")?.scrollTo(0, 0); }, [page]);
  const trouble = settings.error ?? setup.error ?? staff.error;
  if (!s || !setup.data || !staff.data) return trouble ? <div className="alone"><Trouble text={trouble} again={() => { settings.reload(); setup.reload(); staff.reload(); }} /></div> : null;
  if (!skip && !setup.data.cameras.length && !staff.data.length) return <Welcome s={s} start={() => { setSkip(true); setPage("cameras"); }} done={() => { setSkip(true); setPage("doors"); }} />;
  const bad = health.data?.cameras.filter((c) => c.alert) ?? [];
  return <div className="app"><nav aria-label={t("Pages")}>
    <p className="brand"><img src="/icon.svg" alt="" width={30} /><span>NetraIQ<strong>WorkPass</strong></span></p>
    {PAGES.map(([id, name, icon]) => <button type="button" key={id} aria-current={page === id ? "page" : undefined} onClick={() => setPage(id)}><Icon n={icon} /><span>{t(name)}</span>{id === "health" && bad.length > 0 && <i className="dot" title={t("A camera has no picture")} />}</button>)}
    <span className="gap" />{(hasPin || s.has_pin) && <button type="button" onClick={() => call("POST", "/api/lock").then(relock)}><Icon n="lock" /><span>{t("Lock")}</span></button>}
  </nav><main>
    {!s.watching && <p className="banner"><Icon n="pause" />{t("The cameras are paused. Nobody is being counted.")}<Button icon="play" onClick={async () => { await call("PATCH", "/api/settings", { watching: true }); }}>{t("Start watching")}</Button></p>}
    {s.watching && bad.length > 0 && page !== "health" && <p className="banner bad"><Icon n="warn" />{t("{name} has no picture since {time}. Nobody is counted there.", { name: bad.map((c) => c.name).join(", "), time: clock(bad[0].last_picture) })}<Button onClick={() => setPage("health")}>{t("Look")}</Button></p>}
    {page === "doors" ? <Doors settings={s} go={setPage} /> : page === "people" ? <People /> : page === "reports" ? <Reports settings={s} /> : page === "staff" ? <StaffPage /> : page === "cameras" ? <CamerasPage /> : page === "health" ? <HealthPage watching={s.watching} /> : <SettingsPage s={s} />}
  </main></div>;
}

/** First start: take over the data of the present WorkPass, or begin empty. */
function Welcome({ s, start, done }: { s: Settings; start: () => void; done: () => void }) {
  const [old, setOld] = useState<{ there: boolean; running: boolean } | null>(null);
  useEffect(() => { void host?.oldData().then(setOld); }, []);
  const bring = async () => {
    const r = await host!.importOld();
    if (r.error) return say(r.error, true);
    say(t("{staff} staff, {cameras} cameras and {passes} entries were copied.", r.ok!)); if (r.ok!.passwords_missing) say("Some camera passwords could not be copied. Type them again in Cameras.", true); done();
  };
  return <div className="alone wide"><img src="/icon.svg" alt="" width={56} /><h1>{t("Welcome to WorkPass")}</h1>
    <div className="choice"><button type="button" aria-pressed={s.language === "en"} onClick={() => call("PATCH", "/api/settings", { language: "en" })}>English</button><button type="button" aria-pressed={s.language === "gu"} onClick={() => call("PATCH", "/api/settings", { language: "gu" })}>ગુજરાતી</button></div>
    {old?.there && <section className="card"><h2>{t("Copy the data of the present WorkPass")}</h2><p className="dim">{t("Staff, photos, cameras, lines, departments and entries are copied. The present WorkPass and its data are not changed.")}</p>{old.running && <p className="dim">{t("The present WorkPass is running. The cameras stay paused here until you press Start, so that both do not watch them at once.")}</p>}<Button kind="main" onClick={bring}>{t("Copy the data")}</Button></section>}
    <section className="card"><h2>{t("Start empty")}</h2><p className="dim">{t("Add your recorder, and all its cameras are found.")}</p><div className="row"><Button kind={old?.there ? "" : "main"} onClick={start}>{t("Set up cameras")}</Button>{host && <Button onClick={restoreBackup}>{t("Restore a backup")}</Button>}</div></section></div>;
}
