import type { NextConfig } from "next";

// One app: the pages (app/) and the API (app/api -> server/). Run it as one long-lived Node server (next start or
// the Docker image): the live-video relay keeps frames in memory, so serverless hosting will not work.
const nextConfig: NextConfig = {
  // "standalone" = a self-contained server in .next/standalone; only for the Docker image (npm start needs the normal build)
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  // live video (MJPEG) and pictures go through unchanged
  compress: false,
  // loaded from node_modules at run time, not bundled
  serverExternalPackages: ["pg", "nodemailer"],
  async redirects() {
    return [
      { source: "/tabel", destination: "/table", permanent: false },
      { source: "/live-pc", destination: "/live", permanent: true },
      { source: "/live-pi", destination: "/live", permanent: true },
      { source: "/heatmap", destination: "/", permanent: true },
      { source: "/history", destination: "/", permanent: true },
      { source: "/companies", destination: "/admin/companies", permanent: false },
    ];
  },
};

export default nextConfig;
