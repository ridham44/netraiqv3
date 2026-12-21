// node dist/cli/cli.js status   what this edge device runs: cameras, pictures, AI
// node dist/cli/cli.js report   one AI report of the last hour now
// node dist/cli/cli.js check    can this device reach the server with its token? lists its cameras
// Starting and stopping is done by the service the installer set up (see deploy/edge/README.md).
import * as fs from "node:fs";
import * as path from "node:path";
import { DATA } from "../common/paths";
import { getConfig, serverMissing } from "../common/server";

async function status() {
  let s: any;
  try { s = JSON.parse(fs.readFileSync(path.join(DATA, "status.json"), "utf8")); } catch { console.log("Not running (no status file)."); return; }
  const age = Math.round((Date.now() - new Date(s.at).getTime()) / 1000);
  if (age > 60) console.log(`Last status ${age}s ago: the edge app is probably stopped.`);
  console.log(`Edge device: ${s.edge?.name ?? "?"} (${s.edge?.profile ?? "?"}), server ${s.server}, pid ${s.pid}, free memory ${s.mem_free_mb} MB`);
  if (s.error) console.log(`Server problem: ${s.error}`);
  for (const c of s.cameras) {
    const pic = c.picture_age_s === null ? `no picture${c.picture_error ? ` (${c.picture_error})` : ""}` : `picture ${c.picture_age_s}s old`;
    console.log(`  ${c.key.padEnd(16)} ${c.name.padEnd(24)} ${pic}${c.ai_wanted ? ` · AI ${c.ai_running ? "running" : "starting"}` : ""}`);
  }
}

async function check() {
  const miss = serverMissing();
  if (miss) { console.log(miss); process.exitCode = 1; return; }
  try {
    const cfg = await getConfig();
    console.log(`OK: connected as "${cfg.edge.name}" (${cfg.edge.profile}) of ${cfg.company.name}; ${cfg.cameras.length} camera(s):`);
    for (const c of cfg.cameras) console.log(`  ${c.name} (${c.kind}${c.channel ? ` ch ${c.channel}` : ""})${c.ai_on ? " [AI]" : ""}`);
  } catch (e) {
    console.log(`Cannot reach the server: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

async function report() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  await require("../reports/reports.service").ReportsService.runNow();
}

const cmd = (process.argv[2] || "status").toLowerCase();
const fn = ({ status, check, report } as Record<string, () => Promise<void>>)[cmd];
if (fn) void fn().catch((e) => { console.error(String(e?.message ?? e)); process.exitCode = 1; });
else console.log("usage: node dist/cli/cli.js status | check | report");
