// NetraIQ edge app: runs on the office PC or Raspberry Pi next to the cameras. One process:
//   gateway        cameras from the server, snapshots, AI processes per camera, live view, heartbeat
//   notifications  falls / unknown people / fire from the camera AI -> server; enrolled staff -> the AI's face check
//   reports        samples the AI cameras, hourly / lunch AI reports, "Ask the AI" (AI calls go through the website)
// Settings: edge/.env (EDGE_SERVER, EDGE_TOKEN, ...). EDGE_PARTS=gateway,reports (default: both).
import * as fs from "node:fs";
import * as path from "node:path";
import { AlertsService } from "./alerts/alerts.service";
import { fileLog } from "./common/log";
import { DATA, ENV, LOGS, VERSION } from "./common/paths";
import { serverMissing } from "./common/server";
import { Gateway } from "./gateway/gateway.service";
import { ReportsService } from "./reports/reports.service";
import { rt } from "./reports/runtime";

const log = fileLog("edge", path.join(LOGS, "edge.log"));
const PARTS = new Set((ENV.EDGE_PARTS || "gateway,reports").split(",").map((s) => s.trim()));
const STATUS = path.join(DATA, "status.json");

async function main() {
  const miss = serverMissing();
  if (miss) { log.error(miss); process.exit(2); }
  log.info(`NetraIQ edge ${VERSION} starting, server ${ENV.EDGE_SERVER}`);
  const gw = new Gateway();
  rt.gw = gw;
  const alerts = new AlertsService(gw);
  const reports = new ReportsService();
  await gw.start();
  if (PARTS.has("gateway")) alerts.start();
  if (PARTS.has("reports")) reports.start();
  // status for `node dist/cli/cli.js status`
  const writeStatus = () => fs.writeFile(STATUS, JSON.stringify({ at: new Date().toISOString(), pid: process.pid, ...gw.status() }, null, 1), () => undefined);
  writeStatus();
  setInterval(writeStatus, 10_000).unref();

  let stopping = false;
  const stop = async (sig: string) => {
    if (stopping) return;
    stopping = true;
    log.info(`${sig}: stopping`);
    reports.stop();
    alerts.stop();
    await gw.stop();
    fs.rmSync(STATUS, { force: true });
    process.exit(0);
  };
  for (const s of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) process.on(s, () => void stop(s));
}

void main();
