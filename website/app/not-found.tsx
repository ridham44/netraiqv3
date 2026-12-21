import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Page not found · HANA NetraIQ Lite",
  robots: { index: false },
};

// Styled "page not found" (the static export writes it as 404.html for the host's error page). Standalone: no header or footer.
export default function NotFound() {
  return (
    <main className="nf">
      <div className="nf-card">
        <img src="/assets/netraiq-mark-256.png" alt="HANA NetraIQ Lite" />
        <p className="nf-code">404</p>
        <h1>Page not found</h1>
        <p className="nf-sub">This page does not exist. Check the address, or go back to the home page.</p>
        <Link className="nf-btn" href="/">Go to the home page &rarr;</Link>
        <p className="nf-brand">HANA NetraIQ Lite &middot; AI video analytics</p>
      </div>
    </main>
  );
}
