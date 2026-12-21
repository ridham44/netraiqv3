# NetraIQ marketing site

Next.js (App Router, TypeScript) site for HANA NetraIQ Lite. English only. No Tailwind, no UI framework: the styles are one plain stylesheet (`app/globals.css`).

## Run

```
npm install
npm run dev        # http://localhost:3000 (use `npx next dev -p 8080` for another port)
npm run build      # static export into out/
npm run lint
npx tsc --noEmit
```

Node 20.9 or newer.

## Deploy

`next.config.ts` sets `output: "export"` (with `trailingSlash` and unoptimized images), so `npm run build` writes plain files to `out/`. Upload that folder to any static host (nginx, S3, Netlify, GitHub Pages). `out/404.html` is the styled "page not found" page: configure it as the host's error document. Nothing on the site needs a server; if that changes, remove `output` and run `npm start`.

## Structure

- `app/layout.tsx` - root layout: Plus Jakarta Sans (`next/font`), pre-paint theme script, theme provider
- `app/(site)/layout.tsx` - header, footer and icon sprite shared by every page
- `app/(site)/page.tsx`, `behaviour/`, `features/` (alerts at `#alerts`), `how-it-works/`, `privacy/`, `faq/` - pages (server components, each with its own title and description)
- `app/not-found.tsx` - standalone "page not found" page (no header or footer)
- `app/icon.svg`, `app/apple-icon.png`, `app/favicon.ico` - icons (Next.js file convention)
- `app/globals.css` - design tokens (the dashboard's, light and dark), layout, animations, responsive rules
- `components/` - Header, Footer, Reveal (reveal on scroll), BehaviourTabs, AlertsPreview, HeroPreview, OccupancyChart, LivePeople, ThemeToggle, SignInLink and small shared pieces
- `lib/content.ts` - all page text (typed); `lib/theme.tsx` - theme provider and pre-paint script; `lib/site.ts` - navigation
- `public/assets/` - NetraIQ logo and mark, HANA Platform credit logos

## Behaviour notes

- Theme is saved in `localStorage` under the dashboard's key `netraiq-theme`; `?theme=dark` or `?theme=light` in the address forces it. The current page is marked with `aria-current="page"` in the nav.
- "Sign in" goes to `http://<host>:3000/login` on localhost and `/login` elsewhere. Set `NEXT_PUBLIC_DASHBOARD_URL` at build time to override. As in the old static site, the Sign in buttons are hidden; set `NEXT_PUBLIC_SHOW_SIGN_IN=true` at build time to show them.
- The hero dashboard, chart and numbers are illustrative and labelled as such.
