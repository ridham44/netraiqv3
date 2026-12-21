// Builds the app: the main process and preload (esbuild, CommonJS for Electron) and the window's pages (Vite).
import { build } from "esbuild";
import { build as vite } from "vite";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const common = { bundle: true, platform: "node", format: "cjs", target: "node22", sourcemap: false, logLevel: "warning",
  external: ["electron", "better-sqlite3"] };
await build({ ...common, entryPoints: [path.join(root, "src/main/index.ts")], outfile: path.join(root, "dist/main/index.js") });
await build({ ...common, entryPoints: [path.join(root, "src/preload/index.ts")], outfile: path.join(root, "dist/preload/index.js") });
await vite({ configFile: path.join(root, "vite.config.ts"), logLevel: "warn" });
console.log("built: dist/main, dist/preload, dist/renderer");
