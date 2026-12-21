// Sampling the live AI cameras (port of the sampling part of the original ai_reports.py).
// Only text facts are kept (people, posture, activity, talking, objects, table monitor), in
// data/reports/samples-YYYY-MM-DD.jsonl. No pictures.
import * as fs from "node:fs";
import { fmt, istDayStart, istDate } from "../common/time";
import { Counter, getOr, pyBool, pyFloorDiv, pyInt, pyMax, pyMin, pyOr, pyRound, pySum, pyStr, readText, splitLines, strSort } from "./py";
import { dataFile, httpJson, loadYaml, pcFile, rt } from "./runtime";

export type Dict = Record<string, any>;

/** This device's cameras by local key (with the port of their AI process). */
export function cameras(): { cams: Record<string, Dict> } {
  const cams: Record<string, Dict> = {};
  for (const c of rt.gw?.cams ?? []) cams[c.key] = { key: c.key, id: c.id, name: c.name, port: c.port };
  return { cams };
}

/** get(url): JSON from a local server (camera monitor, gateway), 6 s timeout. */
export const get = (url: string) => httpJson(url, 6000);

export const CATS: [string, string[]][] = [
  ["computer work", ["laptop", "typing", "keyboard", "computer", "monitor", "screen"]],
  ["phone", ["phone"]],
  ["conversation", ["talk", "discuss", "meeting", "group"]],
  ["eating / drinking", ["eat", "drink"]],
  ["reading / writing", ["read", "writ", "book"]],
  ["kitchen task", ["microwave", "sink", "fridge"]],
];

const personText = (p: Dict) =>
  [pyStr(pyOr(p.doing, "")), ...((pyOr(p.near, []) as unknown[]).map(pyStr))].join(" ").toLowerCase();

export function category(p: Dict): string {
  const text = personText(p);
  for (const [name, words] of CATS) {
    if (name === "kitchen task" && ["sitting", "lying"].includes(pyOr(p.posture, "?")))
      continue;                                       // sitting on the floor beside the fridge is not using it
    if (words.some((w) => text.includes(w))) return name;
  }
  if (pyBool(p.talking)) return "conversation";
  return "no task detected";
}

/** Which kitchen task (microwave / sink / fridge), for the lunch report's kitchen section. Only when standing or
 *  bending: people sitting on the floor next to the fridge were counted as 'at fridge' (9 Dec lunch). */
export function kitchenTask(p: Dict): string | null {
  if (["sitting", "lying"].includes(pyOr(p.posture, "?"))) return null;
  const text = personText(p);
  return ["microwave", "sink", "fridge"].find((k) => text.includes(k)) ?? null;
}

export async function takeSample(): Promise<Dict[]> {
  const { cams } = cameras();
  const ai = (rt.gw?.cams ?? []).filter((c) => rt.gw!.aiRunning(c)).map((c) => c.key);
  const now = rt.now();
  const rows: Dict[] = [];
  for (const key of ai) {
    let d: Dict;
    try {
      d = await get(`http://127.0.0.1:${cams[key].port}/api/cabin`);
    } catch {
      continue;
    }
    if (pyBool(d.camera_error)) continue;
    const people = ((pyOr(d.people, []) as Dict[])).filter((p) => (pyOr(p.seen_ago, 0) as number) < 10);
    const tb = await tableSample(cams[key].port);
    rows.push({
      t: pyRound(now), cam: key, room: cams[key].name, fps: d.fps ?? null,
      talk_ok: pyBool((pyOr(d.modules, {}) as Dict).face),
      n: pyInt(pyOr(d.in_cabin, people.length)),
      p: people.map((p) => {
        const k = kitchenTask(p);
        return { no: p.person_no ?? null, post: pyOr(p.posture, "?"), cat: category(p), talk: pyBool(p.talking), ...(k ? { kt: k } : {}) };
      }),
      obj: pyOr((pyOr(d.objects, {}) as Dict).current, {}),
      ...(pyBool(tb) ? { tbl: tb } : {}),
    });
  }
  return rows;
}

/** Table monitor of a lunch camera (config/slot_overrides.yaml): state, seated, eating, food on the table, and
 *  each person number's sitting / meal time so far. Stored only in the local sample file; the AI gets team totals. */
export async function tableSample(port: number): Promise<Dict[] | null> {
  let d: Dict;
  try {
    d = await get(`http://127.0.0.1:${port}/api/tables`);
  } catch {
    return null;
  }
  if (!pyBool(d.enabled)) return null;
  const out: Dict[] = [];
  for (const t of (pyOr(d.tables, []) as Dict[])) {
    if (!pyBool(t.table_id)) continue;               // monitor still starting: no reading yet
    const seats = pyOr(t.seated, []) as Dict[];
    out.push({
      id: t.table_id, name: t.name ?? null, state: t.state ?? null,
      seated: seats.filter((x) => pyBool(x.seated_now)).length, eating: pyInt(pyOr(t.eating_count, 0)),
      food: strSort(new Set(pyOr(t.food_items, []) as string[])), related: strSort(new Set(pyOr(t.food_related, []) as string[])),
      seats: seats.map((x) => ({
        no: x.person_no ?? null, s: pyRound(pyOr(x.total_s, 0)), meals: pyOr(x.meals_today, 0),
        meal_s: pyRound(pyOr((pyOr(x.meal, {}) as Dict).duration_s, 0)),
      })),
    });
  }
  return out;
}

/** day: "YYYY-MM-DD" (IST). */
export const sampleFile = (day: string) => dataFile(`samples-${day}.jsonl`);

/** Rows with t0 <= t < t1 from the daily files (samples by default). */
export function loadSamples(t0: number, t1: number, fileFor: (day: string) => string = sampleFile): Dict[] {
  const out: Dict[] = [];
  const last = istDate(t1);
  for (let d = istDayStart(t0); istDate(d) <= last; d += 86400) {
    const f = fileFor(istDate(d));
    if (!fs.existsSync(f)) continue;
    for (const line of splitLines(readText(f))) {
      let s: Dict;
      try {
        s = JSON.parse(line);
      } catch {
        continue;
      }
      if (t0 <= s.t && s.t < t1) out.push(s);
    }
  }
  return out;
}

export { Counter };
