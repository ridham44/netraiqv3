import type { NextConfig } from "next";

// Static export: `next build` writes the whole site to out/ (plain HTML, CSS and JS) so any static host works.
// Nothing here needs a server. If that changes, remove `output` and run it with `next start`.
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
