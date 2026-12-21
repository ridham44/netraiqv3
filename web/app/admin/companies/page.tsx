"use client";
import { useCallback, useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import Segmented from "@/components/ui/Segmented";
import ModelPicker, { type AiModel } from "@/components/ModelPicker";
import Button, { buttonClass } from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import { Card, CardHeader, TableWrap } from "@/components/ui/Card";
import { EmptyState, Skeleton } from "@/components/ui/Feedback";
import { useToast } from "@/components/ui/Toast";
import { usePrefs } from "@/lib/prefs";
import type { UiKey } from "@/lib/i18n";
import { ROLE_KEY, useMe, type Role } from "@/lib/me";
import { ago } from "@/lib/format";
import { call, usd, type Company, type MailResult } from "@/lib/admin";

type User = { id: string; username: string; role: Role; disabled: boolean; last_login: string | null; created_at: string;
  email: string | null; must_change_password: boolean };
type Made = { title: string; username: string; password: string; email: string | null; mail: MailResult };

/** 12 readable characters (no 0/O, 1/l), from the browser's secure random generator. */
function makePassword() {
  const a = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.getRandomValues(new Uint32Array(12)), (n) => a[n % a.length]).join("");
}
const EMAIL_RE = "[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}", PHONE_RE = "\\+?[0-9][0-9 \\-]{6,18}";
const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 31);

export default function CompaniesPage() {
  const { t, lang } = usePrefs();
  const me = useMe();
  const toast = useToast();
  const [list, setList] = useState<Company[] | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [open, setOpen] = useState<Company | null>(null);
  const [editing, setEditing] = useState<Company | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const [devices, setDevices] = useState<{ id: string; name: string; fresh?: boolean } | null>(null);
  const [usage, setUsage] = useState<{ id: string; name: string } | null>(null);
  const isSuper = me?.role === "superadmin";

  const load = useCallback(async () => {
    try { setList((await call("/api/admin/companies")).companies); } catch (e) { toast("error", (e as Error).message); }
  }, [toast]);
  useEffect(() => { if (isSuper) load(); }, [isSuper, load]);
  useEffect(() => {                                      // from the Overview: ?open=<id> (logins), ?devices=<id> (devices)
    const q = new URLSearchParams(window.location.search);
    const c = list?.find((x) => x.id === q.get("open")), d = list?.find((x) => x.id === q.get("devices"));
    if (c) setOpen(c);
    if (d) setDevices({ id: d.id, name: d.name });
    const u = list?.find((x) => x.id === q.get("usage"));
    if (u) setUsage({ id: u.id, name: u.name });
    if (q.get("new") === "1") setShowNew(true);                      // from the Guide: start a new company
    if (c || d || u || q.has("new")) window.history.replaceState(null, "", "/admin/companies");
  }, [list]);

  if (me && !isSuper) return <div className="card"><EmptyState icon="shield" title={t("companies")} description={t("cNoAccess")} /></div>;

  const remove = async (c: Company) => {
    if (!window.confirm(t("cDeleteQ").replace("{name}", c.name))) return;
    const typed = window.prompt(t("cDeleteType").replace("{slug}", c.slug))?.trim();
    if (typed !== c.slug) { if (typed !== undefined) toast("info", t("cDeleteWrong")); return; }
    try {
      await call(`/api/admin/companies/${c.id}`, "DELETE", { confirm: typed });
      toast("success", t("cDeleted"), c.name);
      if (open?.id === c.id) setOpen(null);
      load();
    } catch (e) { toast("error", (e as Error).message); }
  };
  const setStatus = async (c: Company) => {
    const next = c.status === "active" ? "suspended" : "active";
    if (next === "suspended" && !window.confirm(t("cSuspendQ").replace("{name}", c.name))) return;
    try { await call(`/api/admin/companies/${c.id}`, "PATCH", { status: next }); toast("success", t("uSaved")); load(); }
    catch (e) { toast("error", (e as Error).message); }
  };
  const date = (s: string) => new Date(s).toLocaleDateString(lang === "gu" ? "gu-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" });

  return (
    <div className="space-y-6">
      <PageHeader title={t("companies")} icon="layers" eyebrow={t("cEyebrow")} description={t("cDesc")}
        actions={<Button icon={showNew ? "x" : "check"} variant={showNew ? "ghost" : "primary"} onClick={() => setShowNew(!showNew)}>{showNew ? t("close") : t("cNew")}</Button>} />

      {made && <Handover made={made} onClose={() => setMade(null)} />}
      {showNew && <NewCompany onCreated={(m, co) => { setShowNew(false); setMade(m); setDevices({ ...co, fresh: true }); load(); }} />}
      {devices && <Devices company={devices} onClose={() => { setDevices(null); load(); }} />}
      {usage && <Usage company={usage} onClose={() => setUsage(null)} />}
      {editing && <EditCompany company={editing} onClose={(saved) => { setEditing(null); if (saved) load(); }} />}

      <Card className="overflow-hidden">
        <CardHeader title={t("companies")} icon="layers" count={list?.length || undefined} />
        {list === null ? <div className="space-y-2 px-5 pb-5">{[0, 1].map((i) => <Skeleton key={i} className="h-10" />)}</div>
          : list.length === 0 ? <EmptyState icon="layers" title={t("cNone")} />
          : (
            <TableWrap minWidth={1120} maxHeight="max-h-[60vh]">
              <table className="data-table">
                <thead><tr>
                  <th>{t("cName")}</th><th>{t("cContact")}</th><th>{t("cStatus")}</th><th className="r">{t("cUsers")}</th><th className="r">{t("cCameras")}</th>
                  <th className="r">{t("cPcs")}</th><th>{t("cLastData")}</th><th>{t("cCreatedAt")}</th><th className="r" /></tr></thead>
                <tbody>
                  {list.map((c) => (
                    <tr key={c.id}>
                      <td><span className="font-medium">{c.name}</span><span className="block text-xs text-muted">{c.slug}{c.location ? ` · ${c.location}` : ""}</span></td>
                      <td className="text-xs">{c.email || c.phone ? <>{c.email && <span className="block">{c.email}</span>}{c.phone && <span className="block text-muted num">{c.phone}</span>}</> : <span className="text-muted">—</span>}</td>
                      <td><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${c.status === "active"
                        ? "bg-good/10 text-good ring-good/25" : "bg-bad/10 text-bad ring-bad/25"}`}>{c.status === "active" ? t("cActive") : t("cSuspended")}</span></td>
                      <td className="r num">{c.users}</td>
                      <td className="r num">{c.cameras}{c.cameras ? <span className="block text-xs text-muted">{c.cameras_live} {t("cLive")}</span> : null}</td>
                      <td className="r num">{c.pcs}{c.pcs ? <span className="block text-xs text-muted">{c.pcs_online} {t("online")}</span> : null}</td>
                      <td className="text-muted">{c.last_seen ? ago(c.last_seen, Date.now()) : t("cNever")}</td>
                      <td className="text-muted">{date(c.created_at)}</td>
                      <td className="r whitespace-nowrap">
                        <Button size="sm" variant="ghost" icon="users" onClick={() => setOpen(c)}>{t("cUsers")}</Button>
                        <Button size="sm" variant="ghost" icon="cpu" onClick={() => { setDevices({ id: c.id, name: c.name }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>{t("dDevices")}</Button>
                        <Button size="sm" variant="ghost" icon="chart" onClick={() => { setUsage({ id: c.id, name: c.name }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>{t("costBtn")}</Button>
                        <Button size="sm" variant="ghost" onClick={() => { setEditing(c); window.scrollTo({ top: 0, behavior: "smooth" }); }}>{t("cEdit")}</Button>
                        {c.slug !== "work24" && <Button size="sm" variant="ghost" onClick={() => setStatus(c)}>{c.status === "active" ? t("cSuspend") : t("cActivate")}</Button>}
                        {c.slug !== "work24" && <Button size="sm" variant="ghost" icon="trash" onClick={() => remove(c)} aria-label={`${t("cDelete")} ${c.name}`} className="text-bad" />}
                      </td>
                    </tr>))}
                </tbody>
              </table>
            </TableWrap>)}
      </Card>

      {open && <Logins company={open} onMade={setMade} onClose={() => { setOpen(null); load(); }} />}
    </div>
  );
}

/** After creating a login or resetting a password: was it e-mailed? If not, the details to hand over (shown once). */
function Handover({ made, onClose }: { made: Made; onClose: () => void }) {
  const { t } = usePrefs();
  const sent = made.mail?.sent === true;
  const why = !made.email ? t("mNoEmail") : made.mail && !made.mail.sent && made.mail.reason === "not_configured" ? t("mNotSetUp") : t("mFailed");
  return (
    <Card>
      <CardHeader title={made.title} icon="checkCircle" actions={<Button size="sm" variant="ghost" icon="x" onClick={onClose} aria-label={t("close")} />} />
      <div className="space-y-3 px-5 pb-5 text-sm">
        {sent ? <p className="flex items-start gap-2 text-good"><Icon name="checkCircle" size={16} className="mt-0.5 shrink-0" />{t("mSent").replace("{email}", made.email ?? "")}</p>
          : <p className="flex items-start gap-2 text-warn"><Icon name="info" size={16} className="mt-0.5 shrink-0" />{why} {t("cHandOver")}</p>}
        {!sent && (
          <div className="rounded-xl bg-subtle p-4 font-mono text-[13px]">
            <p>{t("aUser")}: <b>{made.username}</b></p><p>{t("cTempPassword")}: <b>{made.password}</b></p>
          </div>)}
        <p className="text-xs text-muted">{t("mFirstLogin")}</p>
        <Button icon="check" onClick={onClose}>{t("close")}</Button>
      </div>
    </Card>);
}

function NewCompany({ onCreated }: { onCreated: (m: Made, company: { id: string; name: string }) => void }) {
  const { t } = usePrefs();
  const toast = useToast();
  const [name, setName] = useState(""), [slug, setSlug] = useState(""), [slugEdited, setSlugEdited] = useState(false);
  const [email, setEmail] = useState(""), [phone, setPhone] = useState(""), [location, setLocation] = useState("");
  const [username, setUsername] = useState(""), [password, setPassword] = useState(makePassword());
  const [busy, setBusy] = useState(false);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await call("/api/admin/companies", "POST", { name, slug, email, phone, location, username, password });
      toast("success", t("cCreated"), name);
      onCreated({ title: `${t("cCreated")}: ${name}`, username, password, email, mail: r.mail ?? null }, { id: String(r.id), name });
    } catch (err) { toast("error", (err as Error).message); }
    setBusy(false);
  };

  const field = "field w-full", label = "space-y-1.5 text-sm font-medium";
  return (
    <Card>
      <CardHeader title={t("cNew")} icon="layers" />
      <form onSubmit={create} className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
        <label className={label}>{t("cName")}
          <input value={name} required maxLength={80} className={field} autoComplete="off"
            onChange={(e) => { setName(e.target.value); if (!slugEdited) setSlug(slugify(e.target.value)); }} /></label>
        <label className={label}>{t("cSlug")} <span className="font-normal text-muted">({t("cSlugHint")})</span>
          <input value={slug} required pattern="[a-z0-9][a-z0-9-]{1,30}" className={`${field} num`} autoComplete="off"
            onChange={(e) => { setSlug(e.target.value.toLowerCase()); setSlugEdited(true); }} /></label>
        <label className={label}>{t("cEmail")} <span className="font-normal text-muted">({t("cEmailHint")})</span>
          <input type="email" value={email} required maxLength={120} pattern={EMAIL_RE} className={field} autoComplete="off" onChange={(e) => setEmail(e.target.value)} /></label>
        <label className={label}>{t("cPhone")}
          <input type="tel" value={phone} required maxLength={20} pattern={PHONE_RE} placeholder="+91 98765 43210" className={`${field} num`} autoComplete="off" onChange={(e) => setPhone(e.target.value)} /></label>
        <label className={`${label} sm:col-span-2`}>{t("cLocation")}
          <input value={location} required maxLength={120} placeholder={t("cLocationHint")} className={field} autoComplete="off" onChange={(e) => setLocation(e.target.value)} /></label>
        <label className={label}>{t("cOwner")}
          <input value={username} required pattern="[A-Za-z0-9._@\-]{3,40}" className={field} autoComplete="off"
            onChange={(e) => setUsername(e.target.value)} /></label>
        <label className={label}>{t("cTempPassword")}
          <span className="flex gap-2">
            <input value={password} required minLength={8} className={`${field} num`} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
            <Button type="button" variant="outline" icon="refresh" onClick={() => setPassword(makePassword())}>{t("cGenerate")}</Button>
          </span></label>
        <p className="text-xs text-muted sm:col-span-2">{t("cMailNote")}</p>
        <div className="sm:col-span-2"><Button type="submit" icon="check" loading={busy}>{t("cCreate")}</Button></div>
      </form>
    </Card>);
}

function EditCompany({ company, onClose }: { company: Company; onClose: (saved: boolean) => void }) {
  const { t } = usePrefs();
  const toast = useToast();
  const [name, setName] = useState(company.name), [email, setEmail] = useState(company.email ?? "");
  const [phone, setPhone] = useState(company.phone ?? ""), [location, setLocation] = useState(company.location ?? "");
  const [model, setModel] = useState(company.ai_model ?? "");
  const [gujarati, setGujarati] = useState(company.gujarati ?? "auto");
  const [models, setModels] = useState<{ list: AiModel[]; def: string }>({ list: [], def: "" });
  useEffect(() => { call("/api/admin/ai-models").then((j) => setModels({ list: j.models, def: j.default_model || j.builtin })).catch(() => undefined); }, []);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await call(`/api/admin/companies/${company.id}`, "PATCH", { name, email, phone, location, ai_model: model, gujarati }); toast("success", t("uSaved"), name); onClose(true); }
    catch (err) { toast("error", (err as Error).message); }
    setBusy(false);
  };
  const field = "field w-full", label = "space-y-1.5 text-sm font-medium";
  return (
    <Card>
      <CardHeader title={`${t("cEdit")}: ${company.name}`} icon="layers" actions={<Button size="sm" variant="ghost" icon="x" onClick={() => onClose(false)} aria-label={t("close")} />} />
      <form onSubmit={save} className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
        <label className={label}>{t("cName")}<input value={name} required maxLength={80} className={field} onChange={(e) => setName(e.target.value)} /></label>
        <label className={label}>{t("cEmail")}<input type="email" value={email} required maxLength={120} pattern={EMAIL_RE} className={field} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className={label}>{t("cPhone")}<input type="tel" value={phone} required maxLength={20} pattern={PHONE_RE} className={`${field} num`} onChange={(e) => setPhone(e.target.value)} /></label>
        <label className={label}>{t("cLocation")}<input value={location} required maxLength={120} className={field} onChange={(e) => setLocation(e.target.value)} /></label>
        <label className={`${label} sm:col-span-2`}><span>{t("mCompanyField")} <span className="font-normal text-muted">({t("mCompanyHint").replace("{m}", models.def)})</span></span>
          <ModelPicker id="company-model" models={models.list} value={model} onChange={setModel} placeholder={t("mCompanyPh").replace("{m}", models.def)} /></label>
        <label className={`${label} sm:col-span-2`}>{t("guField")}
          <select className={field} value={gujarati} onChange={(e) => setGujarati(e.target.value as typeof gujarati)}>
            <option value="auto">{t("guAuto")}</option><option value="on_request">{t("guOnRequest")}</option><option value="off">{t("guOffOpt")}</option>
          </select>
          <span className="block text-xs font-normal text-muted">{t("guHint")}</span></label>
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" icon="check" loading={busy}>{t("cSave")}</Button>
          <Button type="button" variant="ghost" onClick={() => onClose(false)}>{t("close")}</Button>
        </div>
      </form>
    </Card>);
}

function Logins({ company, onClose, onMade }: { company: Company; onClose: () => void; onMade: (m: Made) => void }) {
  const { t } = usePrefs();
  const toast = useToast();
  const [users, setUsers] = useState<User[] | null>(null);
  const [username, setUsername] = useState(""), [password, setPassword] = useState(makePassword()), [role, setRole] = useState<Role>("viewer");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setUsers((await call(`/api/admin/companies/${company.id}/users`)).users); } catch (e) { toast("error", (e as Error).message); }
  }, [company.id, toast]);
  useEffect(() => { load(); }, [load]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await call(`/api/admin/companies/${company.id}/users`, "POST", { username, password, role, email });
      toast("success", t("uSaved"), username);
      onMade({ title: `${t("uAdd")}: ${username}`, username, password, email: email || null, mail: r.mail ?? null });
      setUsername(""); setEmail(""); setPassword(makePassword()); load();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) { toast("error", (err as Error).message); }
    setBusy(false);
  };
  const patch = async (u: User, body: Record<string, unknown>, done: string) => {
    try { await call(`/api/admin/users/${u.id}`, "PATCH", body); toast("success", done); load(); }
    catch (e) { toast("error", (e as Error).message); }
  };
  const removeUser = async (u: User) => {
    if (!window.confirm(t("uDeleteQ").replace("{user}", u.username))) return;
    try { await call(`/api/admin/users/${u.id}`, "DELETE"); toast("success", t("uDeleted"), u.username); load(); }
    catch (e) { toast("error", (e as Error).message); }
  };
  const reset = async (u: User) => {
    const p = window.prompt(t("uResetQ").replace("{user}", u.username), makePassword());
    if (!p) return;
    try {
      const r = await call(`/api/admin/users/${u.id}`, "PATCH", { password: p });
      toast("success", t("uResetDone"), u.username);
      onMade({ title: `${t("uResetDone")}: ${u.username}`, username: u.username, password: p, email: u.email, mail: r.mail ?? null });
      load(); window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) { toast("error", (e as Error).message); }
  };
  const setEmailOf = (u: User) => {
    const e = window.prompt(t("uEmailQ").replace("{user}", u.username), u.email ?? "");
    if (e !== null && e.trim() !== (u.email ?? "")) patch(u, { email: e.trim() }, t("uSaved"));
  };

  return (
    <Card className="overflow-hidden">
      <CardHeader title={t("uTitle").replace("{name}", company.name)} icon="users" count={users?.length || undefined}
        actions={<Button size="sm" variant="ghost" icon="x" onClick={onClose} aria-label={t("close")} />} />
      {users === null ? <div className="px-5 pb-5"><Skeleton className="h-10" /></div> : (
        <TableWrap minWidth={820} maxHeight="max-h-[50vh]">
          <table className="data-table">
            <thead><tr><th>{t("aUser")}</th><th>{t("cEmail")}</th><th>{t("aRole")}</th><th>{t("cStatus")}</th><th>{t("uLastLogin")}</th><th className="r" /></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="font-medium">{u.username}{u.must_change_password && <span className="block text-xs font-normal text-warn">{t("uMustChange")}</span>}</td>
                  <td className="text-xs"><button type="button" onClick={() => setEmailOf(u)} className="text-left hover:underline">{u.email || <span className="text-muted">{t("uAddEmail")}</span>}</button></td>
                  <td>
                    <select value={u.role} onChange={(e) => patch(u, { role: e.target.value }, t("uSaved"))} className="field h-8 py-0 text-sm" aria-label={t("aRole")}>
                      {(["owner", "admin", "viewer"] as const).map((r) => <option key={r} value={r}>{t(ROLE_KEY[r])}</option>)}
                    </select></td>
                  <td className={u.disabled ? "text-bad" : "text-good"}>{u.disabled ? t("uOff") : t("cActive")}</td>
                  <td className="text-muted">{u.last_login ? ago(u.last_login, Date.now()) : t("cNever")}</td>
                  <td className="r whitespace-nowrap">
                    <Button size="sm" variant="ghost" onClick={() => reset(u)}>{t("uReset")}</Button>
                    <Button size="sm" variant="ghost" onClick={() => patch(u, { disabled: !u.disabled }, t("uSaved"))}>{u.disabled ? t("uEnable") : t("uDisable")}</Button>
                    <Button size="sm" variant="ghost" icon="trash" onClick={() => removeUser(u)} aria-label={`${t("uDelete")} ${u.username}`} className="text-bad" />
                  </td>
                </tr>))}
            </tbody>
          </table>
        </TableWrap>)}
      <form onSubmit={add} className="grid gap-3 border-t border-line p-5 sm:grid-cols-[1fr_1fr_1fr_auto_auto]">
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} placeholder={`${t("cEmail")} (${t("optional")})`} aria-label={t("cEmail")} className="field" autoComplete="off" />
        <input value={username} onChange={(e) => setUsername(e.target.value)} required pattern="[A-Za-z0-9._@\-]{3,40}" placeholder={t("aUser")} aria-label={t("aUser")} className="field" autoComplete="off" />
        <input value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} placeholder={t("cPassword")} aria-label={t("cPassword")} className="field num" autoComplete="new-password" />
        <select value={role} onChange={(e) => setRole(e.target.value as Role)} className="field" aria-label={t("aRole")}>
          {(["owner", "admin", "viewer"] as const).map((r) => <option key={r} value={r}>{t(ROLE_KEY[r])}</option>)}
        </select>
        <Button type="submit" icon="check" loading={busy}>{t("uAdd")}</Button>
      </form>
    </Card>);
}

// ------------------------------------------------------------------ edge devices and their installers
type System = "windows" | "pi" | "linux";
type EdgeRow = { id: string; name: string; profile: string; created_at: string; last_seen: string | null; online: boolean;
  code_pending: boolean; setup_code_expires: string | null; cameras: number };
type Install = { name: string; system: System; code: string; expires: string; site: string };

/** A company's edge devices: add one for the client's system, hand over the installer and its one-time setup code. */
function Devices({ company, onClose }: { company: { id: string; name: string; fresh?: boolean }; onClose: () => void }) {
  const { t, lang } = usePrefs();
  const toast = useToast();
  const [list, setList] = useState<EdgeRow[] | null>(null);
  const [system, setSystem] = useState<System>("windows");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [install, setInstall] = useState<Install | null>(null);

  const load = useCallback(async () => {
    try { setList((await call(`/api/admin/companies/${company.id}/edges`)).edges); } catch (e) { toast("error", (e as Error).message); }
  }, [company.id, toast]);
  useEffect(() => { load(); setInstall(null); }, [load]);
  useEffect(() => {                                       // while a device is waiting to be installed, watch it come online
    if (!list?.some((d) => d.code_pending)) return;
    const i = setInterval(load, 15_000);
    return () => clearInterval(i);
  }, [list, load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const nm = name.trim() || t("dNamePh").replace(/^.*?\s/, "");
      const r = await call(`/api/admin/companies/${company.id}/edges`, "POST", { name: nm, profile: system === "pi" ? "pi5" : "pc" });
      setInstall({ name: r.edge.name, system, code: r.setup_code, expires: r.setup_code_expires, site: r.site_url });
      setName(""); load();
    } catch (err) { toast("error", (err as Error).message); }
    setBusy(false);
  };
  const newCode = async (d: EdgeRow) => {
    if (!window.confirm(t("dNewCodeQ").replace("{name}", d.name))) return;
    try {
      const r = await call(`/api/admin/companies/${company.id}/edges/${d.id}/code`, "POST");
      setInstall({ name: d.name, system: d.profile === "pi5" ? "pi" : "windows", code: r.setup_code, expires: r.setup_code_expires, site: r.site_url });
      load();
    } catch (err) { toast("error", (err as Error).message); }
  };
  const date = (s: string) => new Date(s).toLocaleDateString(lang === "gu" ? "gu-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" });
  const systems = [{ value: "windows" as const, label: t("dWindows") }, { value: "pi" as const, label: t("dPi") }, { value: "linux" as const, label: t("dLinux") }];

  return (
    <Card className="overflow-hidden">
      <CardHeader title={t("dTitle").replace("{name}", company.name)} icon="cpu" count={list?.length || undefined}
        actions={<Button size="sm" variant="ghost" icon="x" onClick={onClose} aria-label={t("close")} />} />
      {company.fresh && !install && <p className="mx-5 mb-4 flex items-start gap-2 rounded-xl bg-accent/10 px-4 py-3 text-sm text-accent">
        <Icon name="info" size={16} className="mt-0.5 shrink-0" />{t("dFresh")}</p>}

      {install && <InstallSteps install={install} date={date} onClose={() => setInstall(null)} />}

      <form onSubmit={create} className="grid gap-3 px-5 pb-5 sm:grid-cols-[auto_1fr_auto] sm:items-end">
        <div className="space-y-1.5 text-sm font-medium">{t("dSystem")}
          <Segmented label={t("dSystem")} value={system} onChange={setSystem} options={systems} /></div>
        <label className="space-y-1.5 text-sm font-medium">{t("dName")}
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t("dNamePh")} className="field w-full" autoComplete="off" /></label>
        <Button type="submit" icon="plus" loading={busy}>{t("dCreate")}</Button>
      </form>

      {list === null ? <div className="px-5 pb-5"><Skeleton className="h-10" /></div>
        : list.length === 0 ? <p className="border-t border-line px-5 py-4 text-sm text-muted">{t("dNone")}</p>
        : (
          <TableWrap minWidth={720} maxHeight="max-h-[40vh]">
            <table className="data-table">
              <thead><tr><th>{t("dName")}</th><th>{t("dSystem")}</th><th>{t("cStatus")}</th><th className="r">{t("cCameras")}</th><th className="r" /></tr></thead>
              <tbody>
                {list.map((d) => (
                  <tr key={d.id}>
                    <td className="font-medium">{d.name}</td>
                    <td className="text-muted">{d.profile === "pi5" ? t("dPi") : "PC"}</td>
                    <td>
                      {d.online ? <span className="text-good">{t("dOnline")}</span>
                        : d.last_seen ? <span className="text-bad">{t("dOffline")} <span className="text-muted">· {ago(d.last_seen, Date.now())}</span></span>
                        : <span className="text-warn">{d.code_pending ? t("dWaiting") : t("dNotInstalled")}</span>}
                      {d.code_pending && d.setup_code_expires && <span className="block text-xs text-muted">{t("dCodeUntil").replace("{date}", date(d.setup_code_expires))}</span>}
                    </td>
                    <td className="r num">{d.cameras}</td>
                    <td className="r"><Button size="sm" variant="ghost" icon="refresh" onClick={() => newCode(d)}>{t("dNewCode")}</Button></td>
                  </tr>))}
              </tbody>
            </table>
          </TableWrap>)}
    </Card>);
}

/** What to do on the client's device, for its system: the Windows installer + code, or the one-line command. */
function InstallSteps({ install, date, onClose }: { install: Install; date: (s: string) => string; onClose: () => void }) {
  const { t } = usePrefs();
  const toast = useToast();
  const [system, setSystem] = useState<System>(install.system);
  const exe = `${install.site}/downloads/NetraIQ-Edge-Setup.exe`;
  const cmd = `curl -fsSL ${install.site}/downloads/install-pi.sh | sudo bash -s -- --setup-code ${install.code}`;
  const valid = t("iValid").replace("{date}", date(install.expires));
  const copy = (text: string) => navigator.clipboard?.writeText(text).then(() => toast("success", t("iCopied")), () => toast("error", t("suCopyFailed")));
  const forClient = system === "windows"
    ? `NetraIQ – ${install.name}\n\n1. ${t("iWinStep1")}\n   ${exe}\n2. ${t("iWinStep2")} ${install.code}\n\n${t("iWinNote")}\n${valid}`
    : `NetraIQ – ${install.name}\n\n${t("iLinuxStep")}\n\n${cmd}\n\n${t("iLinuxNote")}\n${valid}`;
  return (
    <div className="mx-5 mb-5 space-y-4 rounded-xl border border-accent/30 bg-accent/5 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="flex-1 text-[15px] font-bold">{t("iTitle").replace("{name}", install.name)}</h3>
        <Segmented label={t("dSystem")} value={system} onChange={setSystem}
          options={[{ value: "windows", label: t("dWindows") }, { value: "pi", label: t("dPi") }, { value: "linux", label: "Linux" }]} />
        <Button size="sm" variant="ghost" icon="x" onClick={onClose} aria-label={t("close")} />
      </div>
      {system === "windows" ? (
        <ol className="list-decimal space-y-3 pl-5 text-sm">
          <li>{t("iWinStep1")}<div className="mt-2"><a href={exe} download className={buttonClass("primary", "md")}>
            <Icon name="download" size={16} />{t("iDownload")}</a></div></li>
          <li>{t("iWinStep2")}
            <div className="mt-2 flex max-w-sm items-center gap-3 rounded-lg bg-panel px-4 py-3 ring-1 ring-line">
              <code className="flex-1 font-mono text-2xl font-semibold tracking-widest">{install.code}</code>
              <Button size="sm" variant="ghost" icon="copy" aria-label={t("suCopy")} onClick={() => copy(install.code)} />
            </div></li>
        </ol>
      ) : (
        <div className="space-y-2 text-sm">
          <p>{t("iLinuxStep")}</p>
          <div className="flex items-start gap-2 rounded-lg bg-panel p-3 ring-1 ring-line">
            <code className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed">{cmd}</code>
            <Button size="sm" variant="ghost" icon="copy" aria-label={t("suCopy")} onClick={() => copy(cmd)} />
          </div>
        </div>)}
      <p className="text-xs text-muted">{system === "windows" ? t("iWinNote") : t("iLinuxNote")} {valid}</p>
      <Button size="sm" variant="outline" icon="copy" onClick={() => copy(forClient)}>{t("iCopyAll")}</Button>
    </div>);
}

// ------------------------------------------------------------------ AI cost log of one company
type UsageEntry = { created_at: string; kind: string; model: string | null; tokens_in: number | null; tokens_out: number | null; cost_usd: number | null; edge: string | null };
type UsageDay = { day: string; calls: number; cost: number };

function Usage({ company, onClose }: { company: { id: string; name: string }; onClose: () => void }) {
  const { t, lang } = usePrefs();
  const toast = useToast();
  const [d, setD] = useState<{ entries: UsageEntry[]; days: UsageDay[]; kinds: { kind: string; calls: number; cost: number }[] } | null>(null);
  useEffect(() => {
    setD(null);
    call(`/api/admin/companies/${company.id}/usage`).then(setD).catch((e: Error) => toast("error", e.message));
  }, [company.id, toast]);
  const max = Math.max(0.0001, ...(d?.days ?? []).map((x) => x.cost));
  const when = (s: string) => new Date(s).toLocaleString(lang === "gu" ? "gu-IN" : "en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const kindName = (k: string) => t(`costKind_${["report", "lunch", "conference", "ask", "translate"].includes(k) ? k : "other"}` as UiKey);
  return (
    <Card className="overflow-hidden">
      <CardHeader title={t("costLogTitle").replace("{name}", company.name)} icon="chart"
        actions={<Button size="sm" variant="ghost" icon="x" onClick={onClose} aria-label={t("close")} />} />
      {d === null ? <div className="px-5 pb-5"><Skeleton className="h-10" /></div> : d.entries.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">{t("costNone")}</p> : (<>
        <div className="grid gap-5 px-5 pb-5 md:grid-cols-2">
          <div>
            <p className="mb-2 text-sm font-medium">{t("costByKind")}</p>
            <ul className="space-y-1.5 text-sm">
              {d.kinds.map((k) => (
                <li key={k.kind} className="flex justify-between gap-3"><span>{kindName(k.kind)} <span className="text-muted">\u00b7 {k.calls}</span></span><span className="num font-medium">{usd(k.cost)}</span></li>))}
            </ul>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">{t("costByDay")}</p>
            <div className="flex h-24 items-end gap-[3px]" role="img" aria-label={t("costByDay")}>
              {d.days.map((x) => <div key={x.day} title={`${x.day}: ${usd(x.cost)}, ${x.calls}`} className="flex-1 rounded-t bg-accent/70" style={{ height: `${Math.max(3, (x.cost / max) * 100)}%` }} />)}
            </div>
            <p className="mt-1 flex justify-between text-xs text-muted"><span>{d.days.at(0)?.day}</span><span>{d.days.at(-1)?.day}</span></p>
          </div>
        </div>
        <TableWrap minWidth={820} maxHeight="max-h-[50vh]">
          <table className="data-table">
            <thead><tr><th>{t("costWhen")}</th><th>{t("costKind")}</th><th>{t("costModel")}</th><th className="r">{t("costTokens")}</th><th className="r">{t("costCost")}</th><th>{t("costEdge")}</th></tr></thead>
            <tbody>
              {d.entries.map((e, i) => (
                <tr key={i}>
                  <td className="text-muted">{when(e.created_at)}</td>
                  <td>{kindName(e.kind)}</td>
                  <td className="text-xs text-muted">{e.model ?? "\u2014"}</td>
                  <td className="r num text-xs">{e.tokens_in != null ? `${e.tokens_in.toLocaleString()} / ${(e.tokens_out ?? 0).toLocaleString()}` : "\u2014"}</td>
                  <td className="r num font-medium">{usd(e.cost_usd)}</td>
                  <td className="text-muted">{e.edge ?? "\u2014"}</td>
                </tr>))}
            </tbody>
          </table>
        </TableWrap></>)}
    </Card>);
}
