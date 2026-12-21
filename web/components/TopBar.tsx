"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { ROLE_KEY, useMe } from "@/lib/me";
import Icon from "@/components/ui/Icon";

/** Desktop top bar (top-right): theme switch, language switch and the profile menu with Account and Log out.
 *  Phones and tablets keep the same controls in the slide-out menu. `admin`: the Admin portal (no company account page). */
export default function TopBar({ admin = false }: { admin?: boolean }) {
  const { t, theme, setTheme, lang, setLang } = usePrefs();
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const logout = async () => {
    setBusy(true);
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    window.location.href = admin ? "/admin/login" : "/login";
  };

  const seg = "grid h-7 min-w-9 place-items-center rounded-full px-2.5 text-xs font-semibold transition-colors";
  const segOn = "bg-panel text-accent shadow-sm", segOff = "text-muted hover:text-fg";
  const role = me ? t(ROLE_KEY[me.role]) : "";

  return (
    <header className="fixed top-0 right-0 left-64 z-20 hidden h-14 items-center justify-end gap-2.5 border-b border-line bg-panel/85 px-8 backdrop-blur lg:flex">
      <div role="group" aria-label={t("language")} className="flex gap-0.5 rounded-full bg-tint p-0.5">
        <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")} className={`${seg} ${lang === "en" ? segOn : segOff}`}>EN</button>
        <button type="button" aria-pressed={lang === "gu"} onClick={() => setLang("gu")} className={`${seg} ${lang === "gu" ? segOn : segOff}`}>ગુજ</button>
      </div>

      <button type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        aria-label={`${t("theme")}: ${theme === "dark" ? t("light") : t("dark")}`} title={theme === "dark" ? t("light") : t("dark")}
        className="grid h-9 w-9 place-items-center rounded-full text-muted transition-colors hover:bg-tint hover:text-accent">
        <Icon name={theme === "dark" ? "sun" : "moon"} size={17} />
      </button>

      {me && (
        <div ref={box} className="relative ml-1 border-l border-line pl-3.5">
          <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}
            className="flex items-center gap-2.5 rounded-full py-1 pr-2 pl-1 transition-colors hover:bg-tint">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-grad text-[13px] font-semibold text-white uppercase shadow-brand">{me.username.slice(0, 1)}</span>
            <span className="hidden min-w-0 text-left leading-tight xl:block">
              <span className="block max-w-40 truncate text-[13px] font-semibold">{me.username}</span>
              <span className="block max-w-40 truncate text-[11px] text-muted">{role}</span>
            </span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              className={`text-faint transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          {open && (
            <div role="menu" className="toast-in absolute top-full right-0 z-50 mt-2 w-64 overflow-hidden rounded-2xl border border-line bg-panel shadow-lg">
              <div className="flex items-center gap-3 border-b border-line bg-tint/60 p-3.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-grad text-sm font-semibold text-white uppercase">{me.username.slice(0, 1)}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{me.username}</span>
                  <span className="block truncate text-xs text-muted">{me.company?.name ? `${me.company.name} · ${role}` : role}</span>
                </span>
              </div>
              <div className="p-1.5">
                {!admin && (
                  <Link href="/account" role="menuitem" onClick={() => setOpen(false)}
                    className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-fg transition-colors hover:bg-tint hover:text-accent">
                    <Icon name="user" size={16} className="text-faint" />{t("account")}
                  </Link>
                )}
                <button type="button" role="menuitem" onClick={logout} disabled={busy}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-bad transition-colors hover:bg-bad/10 disabled:opacity-50">
                  <Icon name="logout" size={16} />{busy ? t("signingOut") : t("logout")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
