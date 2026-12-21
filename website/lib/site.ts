import { T } from "./content";

// Main navigation (header and site map). Routes have no .html: the site is a Next.js app.
export const NAV = [
  { href: "/", label: T.navHome },
  { href: "/behaviour", label: T.navBehaviour },
  { href: "/features", label: T.navFeatures },
  { href: "/how-it-works", label: T.navHow },
  { href: "/guide", label: T.navGuide },
  { href: "/privacy", label: T.navPrivacy },
  { href: "/faq", label: T.navFaq },
] as const;

export const ALERTS_HREF = "/features#alerts";

// The demo video on YouTube. Paste the link here (youtu.be/…, youtube.com/watch?v=… or /shorts/…).
// While it is empty, the guide and home pages show a "coming soon" poster instead of the player.
export const DEMO_VIDEO = "https://youtu.be/yigdG2np-SQ";
