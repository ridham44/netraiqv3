// Every text on the screens, and every message of the core, needs its Gujarati in gu.ts. Placeholders must match.
import fs from "node:fs";
import path from "node:path";
const dir = import.meta.dirname, files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : /\.tsx?$/.test(e.name) && e.name !== "gu.ts" ? [path.join(d, e.name)] : []));
const { gu } = await import("./src/gu.ts"), need = new Map(), add = (s, f) => need.set(JSON.parse(`"${s}"`), path.basename(f)), str = '"((?:[^"\\\\]|\\\\.)*)"';
for (const f of files(path.join(dir, "src"))) {
  const s = fs.readFileSync(f, "utf8");
  for (const m of s.matchAll(new RegExp(`\\b(?:t|say)\\(${str}`, "g"))) add(m[1], f);
  for (const m of s.matchAll(new RegExp(`\\? ${str} : ${str}`, "g"))) if (/^[A-Z][a-z]+.* /.test(m[1]) || /^(In|Out)$/.test(m[1])) { add(m[1], f); add(m[2], f); }
  for (const m of s.matchAll(/(?:const (?:WHAT|CONSENT|DAYS|BRANDS|HOW|PAGES)\b)[^;]*;/g)) for (const x of m[0].matchAll(new RegExp(str, "g"))) if (/^[A-Z]/.test(x[1]) && !/^(Dahua|Hikvision)/.test(x[1])) add(x[1], f);
}
for (const f of files(path.join(dir, "../core/src"))) for (const m of fs.readFileSync(f, "utf8").matchAll(new RegExp(`(?:fail|UserError|Refused|#check\\(\\w+,)\\(?\\s*${str}`, "g"))) if (!/^(not found|unknown|bad |verdict|locked)/.test(m[1])) add(m[1], f);
const slots = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join(), missing = [...need].filter(([s]) => !gu[s]), wrong = [...need].filter(([s]) => gu[s] && slots(s) !== slots(gu[s])), extra = Object.keys(gu).filter((s) => !need.has(s));
for (const [s, f] of missing) console.log(`missing (${f}): ${s}`);
for (const [s] of wrong) console.log(`placeholders differ: ${s}`);
if (process.argv.includes("-v")) for (const s of extra) console.log(`not used: ${s}`);
console.log(`${need.size} texts, ${missing.length} without Gujarati`);
process.exitCode = missing.length || wrong.length ? 1 : 0;
