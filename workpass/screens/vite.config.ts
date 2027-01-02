import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** Development: start the core with a fixed port and token, then open http://localhost:5173/#k=<token>. */
const core = `http://127.0.0.1:${process.env.CORE ?? 8790}`;
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, assetsInlineLimit: 0 },
  server: { proxy: Object.fromEntries(["/api", "/photos", "/live", "/still"].map((p) => [p, core])) },
});
