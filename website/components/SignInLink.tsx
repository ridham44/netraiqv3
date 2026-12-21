"use client";

import { useEffect, useState, type ReactNode } from "react";

// Where "Sign in" goes: NEXT_PUBLIC_DASHBOARD_URL if set; otherwise the dashboard's login page
// (on localhost the dashboard runs on port 3000, elsewhere it is /login on the same host).
const OVERRIDE = process.env.NEXT_PUBLIC_DASHBOARD_URL;
// The old static site shipped these buttons hidden. Set NEXT_PUBLIC_SHOW_SIGN_IN=true to show them.
const VISIBLE = process.env.NEXT_PUBLIC_SHOW_SIGN_IN === "true";

export default function SignInLink({ className, children }: { className: string; children: ReactNode }) {
  const [href, setHref] = useState(OVERRIDE || "/login");
  useEffect(() => {
    if (OVERRIDE) return;
    const h = location.hostname;
    setHref(/^(localhost|127\.0\.0\.1)$/.test(h) ? `http://${h}:3000/login` : "/login");
  }, []);
  return (
    <a className={className} href={href} hidden={!VISIBLE}>
      {children}
    </a>
  );
}
