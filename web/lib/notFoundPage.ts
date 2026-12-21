// The "page not found" page the middleware sends for addresses this host does not serve (e.g. the super-admin
// panel's paths on the company site, lib/portal.ts). A complete HTML page with the dashboard's look (logo, light /
// dark theme from the saved choice), so it needs nothing from the app. Edge runtime: no Node-only imports.
import { THEME_KEY } from "./theme";

export function notFoundPage(home: { href: string; label: string }): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Page not found · HANA NetraIQ Lite</title>
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600&family=Noto+Sans+Gujarati:wght@400;600&display=swap" rel="stylesheet">
<script>try{var t=localStorage.getItem("${THEME_KEY}");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t}catch(e){}</script>
<style>
  :root { --bg:#f7f5fb; --panel:#ffffff; --line:#e5e7eb; --fg:#111111; --muted:#4b5563; --accent:#520380; --tint:#f3e8ff; --grad:linear-gradient(135deg,#3b0764 0%,#520380 45%,#7c3aed 100%); --shadow:0 2px 4px rgb(17 12 34 / .04), 0 12px 28px -8px rgb(82 3 128 / .22); color-scheme: light; }
  :root[data-theme="dark"] { --bg:#100e13; --panel:#171717; --line:#2e2e33; --fg:#fafafa; --muted:#a1a1a1; --accent:#e9d5ff; --tint:#2b2433; --grad:linear-gradient(135deg,#2e0553 0%,#3b0764 50%,#6d28d9 100%); --shadow:0 16px 32px -8px rgb(0 0 0 / .6); color-scheme: dark; }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body { background: var(--bg); color: var(--fg); font: 15px/1.5 "Plus Jakarta Sans", "Noto Sans Gujarati", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
         display: grid; place-items: center; padding: 24px; }
  .card { width: 100%; max-width: 440px; background: var(--panel); border: 1px solid var(--line); border-radius: 24px;
          padding: 40px 32px; text-align: center; box-shadow: var(--shadow); }
  img { width: 72px; height: 72px; }
  .code { margin: 16px 0 0; font-size: 13px; font-weight: 700; letter-spacing: .08em; color: var(--accent); }
  h1 { margin: 4px 0 0; font-size: 26px; font-weight: 700; letter-spacing: -.01em; }
  p.sub { margin: 8px auto 0; max-width: 320px; color: var(--muted); font-size: 14px; }
  a.btn { display: inline-flex; align-items: center; gap: 8px; margin-top: 24px; padding: 10px 18px; border-radius: 12px;
          background: var(--grad); color: #fff; font-weight: 600; font-size: 14px; text-decoration: none; box-shadow: 0 6px 20px -6px rgb(82 3 128 / .55); }
  a.btn:hover { filter: brightness(1.12); }
  .brand { margin-top: 28px; font-size: 12px; color: var(--muted); }
</style>
</head>
<body>
  <main class="card">
    <img src="/netraiq-mark-256.png" alt="HANA NetraIQ Lite">
    <p class="code">404</p>
    <h1>Page not found</h1>
    <p class="sub">This page does not exist here. Check the address, or go back to the start.</p>
    <a class="btn" href="${home.href}">${home.label} &rarr;</a>
    <p class="brand">HANA NetraIQ Lite &middot; AI video analytics</p>
  </main>
</body>
</html>`;
}
