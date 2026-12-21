"use client";
import { usePrefs } from "@/lib/prefs";
import { useState } from "react";
import Button from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import PlatformWordmark from "@/components/PlatformWordmark";

/** The sign-in screen. portal "admin" = the Admin portal (/admin/login): only the Admin portal login is accepted. */
export default function LoginScreen({ portal }: { portal?: "admin" }) {
  const { t: tr, lang, setLang, theme, setTheme } = usePrefs();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/login", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password, ...(portal ? { portal } : {}) }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(j.error ?? tr("loginFailed")); setBusy(false); return; }
      const home = j.role === "superadmin" ? "/admin" : "/";
      const next = new URLSearchParams(window.location.search).get("next") ?? home;
      const safe = next.startsWith("/") && !next.startsWith("//") ? next : home;            // only same-site paths
      window.location.href = (j.role === "superadmin") === safe.startsWith("/admin") ? safe : home;
    } catch {
      setErr(tr("netError")); setBusy(false);
    }
  };

  const field = "h-11 w-full rounded-[10px] border border-line-strong bg-panel px-3.5 text-[15px] outline-none shadow-sm " +
    "transition hover:border-accent/35 focus:border-accent focus:ring-[3px] focus:ring-[var(--ring)]";

  return (
    <div className="fixed inset-0 z-50 grid overflow-y-auto bg-[var(--bg)] lg:grid-cols-[1.05fr_1fr]">
      {/* HANA brand panel (large screens) */}
      <section aria-hidden className="bg-brand-grad relative hidden overflow-hidden p-12 text-white lg:flex lg:flex-col">
        <div className="bg-brand-dots absolute inset-0" />
        <div className="absolute -top-32 -right-32 size-96 rounded-full bg-fuchsia-400/30 blur-3xl" />
        <div className="absolute -bottom-40 -left-24 size-[28rem] rounded-full bg-violet-400/25 blur-3xl" />
        <div className="relative flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <span className="grid h-12 place-items-center rounded-xl bg-white px-2 shadow-lg"><img src="/netraiq-mark.png" alt="" className="h-8 w-auto" /></span>
          <span className="text-2xl font-semibold tracking-tight"><span className="font-extrabold">HANA</span> NetraIQ Lite</span>
        </div>
        <div className="relative my-auto max-w-lg">
          <h2 className="text-4xl leading-tight font-bold tracking-tight xl:text-5xl">{portal === "admin" ? tr("adminPortal") : tr("brandSub")}</h2>
          <p className="mt-4 text-lg text-white/80">{portal === "admin" ? tr("adminSignInSub") : tr("signInSub")}</p>
        </div>
        <div className="relative flex items-center gap-3 text-xs text-white/80">
          <span>A HANA Platform product</span>
          <PlatformWordmark variant="white" className="h-3 w-auto opacity-90" />
        </div>
      </section>

      <div className="relative grid place-items-center px-4 py-10">
        <div className="absolute right-4 top-4 flex gap-2 text-xs">
          <button type="button" onClick={() => setLang(lang === "en" ? "gu" : "en")} className="rounded-full bg-panel px-3 py-1.5 text-muted shadow-sm ring-1 ring-line hover:text-fg">
            {lang === "en" ? "ગુજરાતી" : "English"}</button>
          <button type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label={tr("theme")}
            className="grid w-8 place-items-center rounded-full bg-panel text-muted shadow-sm ring-1 ring-line hover:text-fg">
            <Icon name={theme === "dark" ? "sun" : "moon"} size={14} /></button>
        </div>
        <div className="fade-up-lg relative w-full max-w-sm">
          <div className="mb-8 flex flex-col items-center text-center lg:hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/netraiq-mark-256.png" alt="HANA NetraIQ Lite" className="h-14 w-auto" />
          </div>
          <div className="mb-6">
            <h1 className="text-2xl font-bold tracking-tight">{portal === "admin" ? tr("adminPortal") : "HANA NetraIQ Lite"}</h1>
            <p className="mt-1 text-sm text-muted">{portal === "admin" ? tr("adminSignInSub") : tr("signInSub")}</p>
          </div>
        <form onSubmit={submit} className="card space-y-4 p-7 shadow-md" noValidate>
          <div className="space-y-1.5">
            <label htmlFor="u" className="text-sm font-medium">{tr("username")}</label>
            <input id="u" name="username" autoComplete="username" autoFocus required value={username}
              onChange={(e) => setUsername(e.target.value)} className={field} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="p" className="text-sm font-medium">{tr("password")}</label>
            <div className="relative">
              <input id="p" name="password" type={show ? "text" : "password"} autoComplete="current-password" required
                value={password} onChange={(e) => setPassword(e.target.value)} className={`${field} pr-11`} />
              <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? tr("hidePw") : tr("showPw")}
                className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted hover:text-fg">
                <Icon name={show ? "eyeOff" : "eye"} size={17} />
              </button>
            </div>
          </div>
          {err && (
            <p role="alert" className="flex items-center gap-2 rounded-lg bg-bad/10 px-3 py-2 text-sm text-bad">
              <Icon name="alert" size={15} />{err}
            </p>
          )}
          <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!username || !password}>
            {tr("signIn")}
          </Button>
        </form>
        <p className="mt-6 text-center text-xs text-faint">{tr("authorised")}</p>
        </div>
      </div>
    </div>
  );
}
