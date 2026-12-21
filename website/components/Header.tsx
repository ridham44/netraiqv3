"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { T } from "@/lib/content";
import { NAV } from "@/lib/site";
import SignInLink from "./SignInLink";
import ThemeToggle from "./ThemeToggle";

export default function Header() {
  const pathname = (usePathname() || "/").replace(/(.)\/$/, "$1");
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(scrollY > 8);
    addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className={`nav${scrolled ? " scrolled" : ""}`} id="nav">
      <div className="wrap nav-in">
        <Link className="brand" href="/" aria-label="HANA NetraIQ Lite">
          <img className="logo-full" src="/assets/netraiq-logo.png" alt="HANA NetraIQ Lite" width={232} height={36} />
          <span className="logo-dark">
            <img src="/assets/netraiq-mark-256.png" alt="" width={36} height={36} />
            <span className="wordmark"><em>HANA</em> NetraIQ<b>Lite</b></span>
          </span>
        </Link>
        <nav id="menu" aria-label="Main" className={open ? "open" : undefined}>
          <div className="links">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} aria-current={pathname === n.href ? "page" : undefined} onClick={() => setOpen(false)}>
                {n.label}
              </Link>
            ))}
          </div>
          <div className="prefs">
            <ThemeToggle />
            <SignInLink className="btn btn-sm">{T.signIn}</SignInLink>
          </div>
        </nav>
        <button type="button" className="burger" id="burger" aria-label={T.menu} aria-expanded={open} aria-controls="menu" onClick={() => setOpen((o) => !o)}>
          <span></span><span></span><span></span>
        </button>
      </div>
    </header>
  );
}
