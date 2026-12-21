import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as path from "node:path";

// The window's pages, built to dist/renderer and loaded from local files (base "./"), never from a URL.
export default defineConfig({
  root: path.resolve(__dirname, "src/renderer"),
  base: "./",
  publicDir: path.resolve(__dirname, "src/renderer/public"),
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "src/renderer") } },
  build: { outDir: path.resolve(__dirname, "dist/renderer"), emptyOutDir: true, assetsInlineLimit: 0 },
});
