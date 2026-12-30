import json, struct, sys, hashlib

NQ_NVR_JS = r'''// --- NVR login: one-time password file, clear error messages, saved password for Setup ---
// An installer or update may leave <data>\nvr-password.pending (plain text). On first use it is encrypted
// for this Windows user (safeStorage), saved for every NVR, and the file is deleted.
var nqPwDone = false;
function nqPendingPw() {
  if (nqPwDone) return;
  const f = path.join(DATA, "nvr-password.pending");
  if (!fs.existsSync(f)) { nqPwDone = true; return; }
  try {
    if (!import_electron2.safeStorage.isEncryptionAvailable()) return;
    const pw = fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "").replace(/[\r\n]+$/, "");
    if (pw) db.prepare("update hubs set password_enc = ?").run(encrypt(pw.slice(0, 200)));
    fs.unlinkSync(f);
    nqPwDone = true;
  } catch {
  }
}
function nqIsAuth(e) {
  return /\b401\b|unauthori[sz]ed/i.test(String(e?.message ?? e));
}
// Plain-language reason for a failed NVR / camera login. Never contains the password.
function nqNetErr(e, src) {
  let m = String(e?.message ?? e);
  const pw = src?.password ?? "";
  if (pw) m = m.split(pw).join("***").split(encodeURIComponent(pw)).join("***");
  const code = String(e?.code ?? "");
  let host = "the NVR";
  try { host = new URL(String(src?.snapshot_url || src?.rtsp_url || "").replace("{password}", "x")).hostname || host; } catch {}
  if (/lock/i.test(m)) return `The NVR has LOCKED this login after too many wrong tries. Wait about 30 minutes (or restart the NVR), then try once.`;
  if (nqIsAuth(e)) return `The NVR refused the login (401): the username or password is wrong, OR the NVR has locked the account after too many failed tries (Dahua locks it for about 30 minutes). If the password is right: wait 30 minutes or restart the NVR, then try once.`;
  if (/\b403\b|forbidden/i.test(m)) return `The NVR blocked this PC (403 Forbidden): its IP filter / blocklist does not allow this PC's IP address. Allow this PC in the NVR's network security (IP filter) settings.`;
  if (/\b(400|404)\b/.test(m)) return `The NVR has no picture for this channel (${m.match(/\b(400|404)\b/)[1]}): is a camera connected to it? If not, switch this channel off.`;
  if (code === "ECONNREFUSED" || /refused/i.test(m)) return `${host} refused the connection: wrong port or HTTPS setting, or the NVR is blocking this PC's IP address (IP filter).`;
  if (code === "ECONNRESET" || /reset|hang up/i.test(m)) return `${host} cut the connection: usually the NVR's IP filter blocking this PC's IP address, or the wrong HTTPS setting.`;
  if (/timed out|timeout|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|no route|unreachable/i.test(m + " " + code)) return `Cannot reach ${host}: this PC is not on the NVR's network, the address is wrong, or a firewall / the NVR is blocking this PC's IP address.`;
  return m;
}
route("GET /api/manage/hubs/:id/password", ({ params }) => {
  const h = db.prepare("select password_enc from hubs where id = ?").get(params.id) ?? fail("not found", 404);
  return { password: decrypt(h.password_enc) ?? "" };
});
'''

NQ_PDF_JS = r'''// --- Department report as PDF: same data as the report page, whole report for the chosen view ---
const nqEsc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const nqHm = (m) => m == null ? "–" : m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`;
const nqHh = (h) => h == null ? "–" : String(h).padStart(2, "0") + ":00";
const nqTm = (x) => x ? String(x).slice(11, 16) : "–";
const nqDt = (x) => x ? String(x).slice(5, 16) : "–";
const nqDayName = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
const nqPeriod = (r) => r.from === r.to ? r.from : `${r.from} to ${r.to}`;
const NQ_CSS = `
@page { size: A4; margin: 14mm 14mm 16mm; }
* { box-sizing: border-box; }
body { font-family: 'Segoe UI', Arial, sans-serif; color: #1f2937; font-size: 10.5pt; margin: 0; }
.top { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid #0f766e; padding-bottom: 8px; margin-bottom: 12px; }
.brand { color: #0f766e; font-weight: 700; letter-spacing: .5px; font-size: 10pt; }
h1 { margin: 2px 0 0; font-size: 22pt; }
.meta { text-align: right; color: #6b7280; font-size: 9.5pt; }
.demo { margin: 0 0 14px; background: #fef3c7; border: 1px solid #f59e0b; color: #92400e; padding: 6px 10px; border-radius: 6px; font-size: 9pt; }
.tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px; }
.tiles.t5 { grid-template-columns: repeat(5, 1fr); }
.tile { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 10px; background: #f9fafb; }
.tile b { display: block; font-size: 15pt; color: #111827; }
.tile span { font-size: 8.5pt; color: #6b7280; text-transform: uppercase; letter-spacing: .4px; }
h2 { font-size: 12pt; margin: 16px 0 6px; color: #0f766e; }
h3 { font-size: 16pt; margin: 0 0 10px; padding-bottom: 6px; border-bottom: 2px solid #99f6e4; }
.new { page-break-before: always; }
table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
th { text-align: left; background: #f3f4f6; color: #374151; font-weight: 600; padding: 5px 7px; border-bottom: 1px solid #d1d5db; }
td { padding: 4px 7px; border-bottom: 1px solid #eef0f2; }
tr { page-break-inside: avoid; }
.num { text-align: right; }
.rank { color: #0f766e; font-weight: 700; }
.bar { background: #e5e7eb; border-radius: 3px; height: 9px; width: 130px; display: inline-block; vertical-align: middle; }
.bar i { display: block; height: 9px; border-radius: 3px; background: #14b8a6; }
.day td { background: #f0fdfa; font-weight: 600; border-top: 1px solid #99f6e4; }
.tag { font-size: 8.5pt; padding: 1px 6px; border-radius: 10px; background: #e5e7eb; color: #374151; white-space: nowrap; }
.tag.auto { background: #dbeafe; color: #1e40af; } .tag.open { background: #fee2e2; color: #991b1b; } .tag.now { background: #dcfce7; color: #166534; }
.hours { display: flex; align-items: flex-end; gap: 4px; height: 110px; border-bottom: 1px solid #d1d5db; padding-top: 14px; }
.hours div { flex: 1; background: #14b8a6; border-radius: 3px 3px 0 0; position: relative; }
.hours div b { position: absolute; top: -14px; width: 100%; text-align: center; font-size: 8pt; font-weight: 600; color: #374151; }
.hl { display: flex; gap: 4px; font-size: 8pt; color: #6b7280; } .hl span { flex: 1; text-align: center; }
.muted { color: #6b7280; }
.foot { margin-top: 18px; color: #9ca3af; font-size: 8pt; border-top: 1px solid #e5e7eb; padding-top: 6px; }`;
const nqTiles = (items, cls = "") => `<div class="tiles ${cls}">` + items.map(([k, v]) => `<div class="tile"><b>${nqEsc(v)}</b><span>${nqEsc(k)}</span></div>`).join("") + "</div>";
const nqBar = (v, mx) => `<span class="bar"><i style="width:${Math.round((v || 0) * 100 / (mx || 1))}%"></i></span>`;
const nqTag = (how) => `<span class="tag ${how.startsWith("auto-exit") ? "auto" : how === "inside now" ? "now" : /day end|not seen/.test(how) ? "open" : ""}">${nqEsc(how)}</span>`;
function nqHoursChart(hours) {
  const on = hours.map((v, h) => v ? h : -1).filter((h) => h >= 0);
  if (!on.length) return `<p class="muted">Nobody came in during this period.</p>`;
  const hs = hours.slice(on[0], on[on.length - 1] + 1), mx = Math.max(...hs);
  return `<div class="hours">${hs.map((v) => `<div style="height:${Math.round(v * 100 / mx)}%">${v ? `<b>${v}</b>` : ""}</div>`).join("")}</div>` +
    `<div class="hl">${hs.map((_, k) => `<span>${String(on[0] + k).padStart(2, "0")}</span>`).join("")}</div>`;
}
function nqDeptBody(D) {
  const pm = Math.max(1, ...D.people.map((p) => p.minutes));
  return nqTiles([["Visits", D.visits], ["Known people", D.people_count], ["Unknown people", D.unknown], ["Average stay", nqHm(D.avg)]]) +
    `<p><b>Busiest hour:</b> ${nqHh(D.busiest)} &nbsp;&middot;&nbsp; <b>Inside now:</b> ${nqEsc(D.inside.join(", ") || "nobody")}</p>` +
    `<h2>People coming in by hour</h2>${nqHoursChart(D.hours)}` +
    `<h2>Who visited</h2>` + (D.people.length || D.unknown ? `<table><tr><th>Person</th><th class="num">Visits</th><th class="num">Time</th><th></th><th>First in</th><th>Last out</th></tr>` +
      D.people.map((p) => `<tr><td>${nqEsc(p.name)}</td><td class="num">${p.visits}</td><td class="num">${nqHm(p.minutes)}</td><td>${nqBar(p.minutes, pm)}</td><td>${nqDt(p.first_in)}</td><td>${nqDt(p.last_out)}</td></tr>`).join("") +
      `<tr><td><i>Unknown people</i></td><td class="num">${D.unknown}</td><td colspan="4"></td></tr></table>` : `<p class="muted">No visits in this period.</p>`);
}
function nqPersonBody(P) {
  const vs = P.visits, total = vs.reduce((a, v) => a + (v.minutes ?? 0), 0), days = [...new Set(vs.map((v) => v.day))];
  if (!vs.length) return `<p class="muted">No department visits in this period.</p>`;
  const done = vs.filter((v) => v.how === "left" || v.how.startsWith("auto-exit")), avg = done.length ? Math.round(done.reduce((a, v) => a + v.minutes, 0) / done.length) : null;
  const sm = [...P.summary].sort((a, b) => b.minutes - a.minutes), mx = Math.max(1, ...sm.map((s) => s.minutes));
  let rows = "";
  for (const d of days) {
    const dv = vs.filter((v) => v.day === d), last = dv[dv.length - 1].out;
    rows += `<tr class="day"><td colspan="3">${nqDayName(d)}</td><td class="num">${nqHm(dv.reduce((a, v) => a + (v.minutes ?? 0), 0))}</td><td>first in ${nqTm(dv.find((v) => v.in)?.in)} &middot; ${last ? "last out " + nqTm(last) : "still inside"}</td></tr>` +
      dv.map((v) => `<tr><td style="padding-left:16px">${nqEsc(v.dept)}</td><td>${nqTm(v.in)}</td><td>${nqTm(v.out)}</td><td class="num">${nqHm(v.minutes)}</td><td>${nqTag(v.how)}</td></tr>`).join("");
  }
  return nqTiles([["Visits", vs.length], ["Time in departments", nqHm(total)], ["Days present", days.length], ["Most time in", sm[0]?.dept ?? "–"], ["Average stay", nqHm(avg)]], "t5") +
    `<h2>Time by department</h2><table><tr><th>Department</th><th class="num">Visits</th><th class="num">Time</th><th>Share</th><th>First in</th><th>Last out</th></tr>` +
    sm.map((s) => `<tr><td>${nqEsc(s.dept)}</td><td class="num">${s.visits}</td><td class="num">${nqHm(s.minutes)}</td><td>${nqBar(s.minutes, mx)}</td><td>${nqDt(s.first_in)}</td><td>${nqDt(s.last_out)}</td></tr>`).join("") + "</table>" +
    `<h2>Day by day</h2><table><tr><th>Department</th><th>In</th><th>Out</th><th class="num">Time</th><th>How the visit ended</th></tr>${rows}</table>`;
}
function nqPeopleSummary(q) {
  const { from, to, demo } = nqRange(q), { deps, ev } = nqEvents(from, to, demo), out = [];
  for (const [name, list] of Object.entries(nqByName(ev))) {
    const vs = nqVisits(list, deps), by = {};
    if (!vs.length) continue;
    for (const v of vs) by[v.dept] = (by[v.dept] ?? 0) + 1;
    out.push({ name, visits: vs.length, minutes: vs.reduce((a, v) => a + (v.minutes ?? 0), 0), top: Object.entries(by).sort((a, b) => b[1] - a[1])[0][0], depts: Object.keys(by).join(", ") });
  }
  return out.sort((a, b) => b.minutes - a.minutes);
}
function nqReportHtml(q) {
  const person = String(q.get("person") ?? ""), dept = String(q.get("dept") ?? "");
  let title, sub, body, name, r;
  if (person) {
    r = nqPerson(q);
    title = person; sub = "Person report" + (r.dept_name ? ` · ${r.dept_name} only` : " · all departments"); body = nqPersonBody(r);
    name = `Person report - ${person}${r.dept_name ? " - " + r.dept_name : ""}`;
  } else if (dept) {
    r = nqDetail(q);
    title = r.dept; sub = "Department report"; body = nqDeptBody(r); name = `Department report - ${r.dept}`;
  } else {
    r = nqOverview(q);
    const deps = r.departments, mx = Math.max(1, ...deps.map((d) => d.visits)), ppl = nqPeopleSummary(q), pm = Math.max(1, ...ppl.map((p) => p.minutes));
    title = "All departments"; sub = "Department visits report"; name = "Department report - All departments";
    body = !deps.length ? `<p class="muted">No departments yet.</p>` :
      nqTiles([["Visits", r.totals.visits], ["Known people", r.totals.people], ["Unknown people", r.totals.unknown], ["Most visited", deps[0].visits ? deps[0].dept : "–"]]) +
      `<h2>Departments ranked by visits</h2><table><tr><th>#</th><th>Department</th><th class="num">Visits</th><th></th><th class="num">Known</th><th class="num">Unknown</th><th class="num">Total time</th><th class="num">Avg stay</th><th>Busiest hour</th><th class="num">Inside now</th></tr>` +
      deps.map((d, i) => `<tr><td class="rank">${i + 1}</td><td><b>${nqEsc(d.dept)}</b></td><td class="num">${d.visits}</td><td>${nqBar(d.visits, mx)}</td><td class="num">${d.people}</td><td class="num">${d.unknown}</td><td class="num">${nqHm(d.minutes)}</td><td class="num">${nqHm(d.avg)}</td><td>${nqHh(d.busiest)}</td><td class="num">${d.inside}</td></tr>`).join("") + "</table>" +
      (ppl.length ? `<h2>People</h2><table><tr><th>Person</th><th class="num">Visits</th><th class="num">Time</th><th></th><th>Most visited</th><th>Departments visited</th></tr>` +
        ppl.map((p) => `<tr><td><b>${nqEsc(p.name)}</b></td><td class="num">${p.visits}</td><td class="num">${nqHm(p.minutes)}</td><td>${nqBar(p.minutes, pm)}</td><td>${nqEsc(p.top)}</td><td class="muted" style="font-size:8.5pt">${nqEsc(p.depts)}</td></tr>`).join("") + "</table>" : "") +
      deps.map((d) => { const q2 = new URLSearchParams(q); q2.set("dept", d.dept_id); return `<div class="new"><h3>${nqEsc(d.dept)}</h3>${nqDeptBody(nqDetail(q2))}</div>`; }).join("");
  }
  const demo = q.get("demo") === "1";
  name += ` ${nqPeriod(r)}${demo ? " (demo)" : ""}`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${nqEsc(name)}</title><style>${NQ_CSS}</style></head><body>` +
    `<div class="top"><div><div class="brand">NETRAIQ &middot; WORK24</div><h1>${nqEsc(title)}</h1><div>${nqEsc(sub)}</div></div><div class="meta">Period<br><b style="color:#111827">${nqEsc(nqPeriod(r))}</b><br>Made ${nqEsc(nqNow().slice(0, 16))}</div></div>` +
    (demo ? `<div class="demo">DEMO REPORT: made-up data to show what the report looks like. Not real attendance.</div>` : "") + body +
    `<div class="foot">Known people = recognised staff. Unknown people = faces not matched to staff, counted per visit. "auto-exit" = exit not seen; the visit ended when the person was seen at another department. "still inside at day end" = no exit seen that day. Average stay uses finished visits only.</div></body></html>`;
  return { html, name: name.replace(/[\\/:*?"<>|]/g, "-") };
}
route("POST /api/report-pdf", async ({ body: b }) => {
  const q = new URLSearchParams({ from: String(b.from ?? ""), to: String(b.to ?? ""), demo: b.demo ? "1" : "0", dept: String(b.dept ?? ""), person: String(b.person ?? "") });
  const { html, name } = nqReportHtml(q);
  const auto = process.env.NETRAIQ_PDF_DIR;
  const r = auto ? { filePath: path5.join(auto, name + ".pdf") } : await import_electron3.dialog.showSaveDialog(win(), { title: "Save report as PDF", defaultPath: path5.join(import_electron3.app.getPath("documents"), name + ".pdf"), filters: [{ name: "PDF", extensions: ["pdf"] }] });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  const tmp = path5.join(import_electron3.app.getPath("temp"), `netraiq-report-${Date.now()}.html`);
  const w = new import_electron3.BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
  try {
    fs5.writeFileSync(tmp, html, "utf8");
    await w.loadFile(tmp);
    fs5.writeFileSync(r.filePath, await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true }));
  } finally {
    w.destroy();
    try { fs5.unlinkSync(tmp); } catch {}
  }
  if (!auto) void import_electron3.shell.openPath(r.filePath);
  return { ok: true, path: r.filePath };
});
'''

src, dst = sys.argv[1], sys.argv[2]
TARGET = ["dist", "renderer", "assets", "index-BzumLYlf.js"]
MAIN = ["dist", "main", "index.js"]

data = open(src, "rb").read()
(header_total,) = struct.unpack("<I", data[4:8])
(json_len,) = struct.unpack("<I", data[12:16])
header = json.loads(data[16:16 + json_len].decode("utf-8"))
base = 8 + header_total


def one(s, old, new):
    n = s.count(old)
    if n != 1:
        raise SystemExit(f"expected 1 match, found {n}: {old[:80]!r}")
    return s.replace(old, new)


GRID_UI = 'function NqRepBtn({cam:c,dept:dp}){let[D]=d(`/api/departments`,1e4),id=dp??D?.cams?.[c]?.dept_id;return w.jsx(j,{variant:`outline`,icon:`file`,title:id||dp===``?void 0:`This camera has no department yet: the report of all departments opens`,onClick:()=>p(id?`/deptreport?dept=${encodeURIComponent(id)}`:`/deptreport`),children:`See detail report`})}function NqGridTable({people:P,who:W,onWho:sw}){let hm=m=>m==null?`–`:m<60?`${m} min`:`${Math.floor(m/60)} h ${m%60} min`,tm=x=>x?String(x).slice(11,16):`–`,cell={padding:`8px 16px 8px 0`,textAlign:`left`,whiteSpace:`nowrap`};return P.length?w.jsx(`div`,{style:{maxHeight:`222px`,overflow:`auto`},children:w.jsxs(`table`,{className:`w-full text-sm`,children:[w.jsx(`thead`,{children:w.jsx(`tr`,{className:`text-xs text-muted`,children:[`Person`,`Visits`,`Total time`,`First in`,`Last out`].map(h=>w.jsx(`th`,{className:`font-medium bg-panel`,style:{...cell,position:`sticky`,top:0,zIndex:1},children:h},h))})}),w.jsx(`tbody`,{children:P.map(x=>w.jsx(`tr`,{className:`border-t border-line`,style:{cursor:`pointer`,background:W===x.name?`color-mix(in srgb, #7c3aed 18%, transparent)`:void 0},onClick:()=>sw(W===x.name?null:x.name),children:[x.name,x.visits,hm(x.minutes),tm(x.first_in),tm(x.last_out)].map((v,k)=>w.jsx(`td`,{className:k?`num`:`font-semibold`,style:cell,children:v},k))},x.name))})]})}):w.jsx(`p`,{className:`text-sm text-muted`,children:`No known people yet today.`})}function NqGridDept({dep:D,live:h,staff:g,tx:tx,onBig:B,reload:R,slow:sl,nonce:NK,single:SG}){let[flt,setFlt]=r.useState(`all`),[who,setWho]=r.useState(null),col=c=>{let isIn=c.door===`in`,L=h?.cameras?.find(x=>x.id===c.id)?.live,inc=isIn?L?.incoming??[]:[],tone=isIn?`#257de0`:`#f59e0b`;return w.jsxs(`div`,{className:`space-y-3`,style:{minWidth:0},children:[w.jsxs(`div`,{className:`flex items-center gap-2`,children:[w.jsx(`span`,{style:{background:tone,color:`#fff`,fontSize:`11px`,fontWeight:700,padding:`2px 8px`,borderRadius:`999px`},children:isIn?`IN`:`OUT`}),w.jsx(`span`,{className:`truncate font-semibold`,children:c.name}),!c.ai&&w.jsx(`span`,{className:`text-xs text-warn`,children:c.ai_on?`AI is starting`:`AI is off: turn it on in All cameras`}),w.jsx(`span`,{style:{marginLeft:`auto`,flexShrink:0},children:w.jsx(j,{size:`sm`,variant:`outline`,icon:`edit`,onClick:()=>p(`/counter/lines?cam=${c.id}&from=grid`),children:c.count_lines.length?`Edit line`:`Draw line`})})]}),w.jsx(rn,{cam:c,tx:tx,slow:sl,nonce:NK}),!c.count_lines.length&&w.jsx(`p`,{className:`text-xs text-warn`,children:`No counting line on this camera yet, so nobody is counted. Click Draw line.`}),w.jsx(on,{label:isIn?`Came in`:`Came out`,value:(isIn?c.totals.in+inc.length:c.totals.out),icon:isIn?`arrowRight`:`logout`,tone}),w.jsx(NqLast,{cam:c,tx:tx,onBig:B,staff:g,onChanged:R,incoming:inc,dir:c.door})]},c.id)},none=x=>w.jsx(`div`,{className:`card grid place-items-center p-6 text-sm text-muted`,style:{minHeight:`160px`,textAlign:`center`},children:`No ${x} camera in this department. Choose one in All cameras.`},x),ins=D.cams.filter(c=>c.door===`in`),outs=D.cams.filter(c=>c.door===`out`),W=who&&(D.people.some(x=>x.name===who)||D.entries.some(x=>x.name===who))?who:null,E=D.entries.filter(x=>(flt===`all`||x.dir===flt)&&(!W||x.name===W)),names=[...new Set([...D.people.map(x=>x.name),...D.entries.map(x=>x.name).filter(Boolean)])].sort((a,b)=>a.localeCompare(b));if(!D.cams.length)return w.jsxs(`section`,{className:`flex flex-wrap items-center gap-3`,children:[w.jsx(`h2`,{className:`text-lg font-bold`,children:D.name}),w.jsx(`p`,{className:`text-sm text-muted`,children:`No In or Out camera in this department yet. Set them in All cameras.`})]});return w.jsxs(`section`,{className:`space-y-4`,children:[!SG&&w.jsxs(`div`,{className:`flex flex-wrap items-center gap-3`,children:[w.jsx(`h2`,{className:`text-lg font-bold`,style:{flex:`1 1 auto`},children:D.name}),w.jsx(NqRepBtn,{dept:D.id})]}),w.jsxs(`div`,{style:{display:`grid`,gap:`20px`,gridTemplateColumns:`repeat(auto-fit,minmax(min(100%,340px),1fr))`,alignItems:`start`},children:[...(ins.length?ins.map(col):[none(`In`)]),...(outs.length?outs.map(col):[none(`Out`)])]}),w.jsxs(F,{children:[w.jsx(I,{icon:`users`,title:`Known people today`,description:`Click a person to see only their came in and came out below.`,count:D.people.length}),w.jsx(we,{children:w.jsx(NqGridTable,{people:D.people,who:W,onWho:setWho})})]}),w.jsxs(F,{children:[w.jsx(I,{icon:`users`,title:`People`,description:D.entries.length>=200?`The latest 200 who came in or out today, newest first.`:`Who came in and who came out today, newest first.`,count:E.length,actions:w.jsxs(`div`,{className:`flex flex-wrap items-center gap-2`,children:[w.jsxs(`select`,{className:`field h-8 w-48 text-sm`,value:W??``,onChange:x=>setWho(x.target.value||null),"aria-label":`Person`,children:[w.jsx(`option`,{value:``,children:`All people`}),names.map(n=>w.jsx(`option`,{value:n,children:n},n))]}),w.jsx(me,{value:flt,onChange:setFlt,options:[{value:`all`,label:`All`},{value:`in`,label:`Came in`},{value:`out`,label:`Came out`}]})]})}),w.jsx(we,{children:E.length?w.jsx(`div`,{className:`grid grid-cols-1 gap-3`,style:{maxHeight:`640px`,overflowY:`auto`},children:E.map(x=>w.jsx(an,{e:x,camName:x._cam,staff:g,tx:tx,onBig:B,onChanged:R},x.id))}):w.jsx(`p`,{className:`text-sm text-muted`,children:W||flt!==`all`?`Nothing to show for this choice today.`:`Nobody yet today.`})})]})]})}function NqGrid(){let tx=(k,n={})=>Object.entries(n).reduce((s,[a,b])=>s.replace(`{${a}}`,String(b)),St.en[k]??k),[sel,setSel]=r.useState(()=>localStorage.getItem(`nq-grid-dept`)??``),[RK,sRK]=r.useState(0),[G,R]=d(`/api/camgrid?dept=${encodeURIComponent(sel)}`,3e3),[h]=d(`/api/live`,1e3),[g,sg]=r.useState([]),[v,y]=r.useState(null),S=()=>l(`/api/staff`).then(e=>e&&sg(e.staff.sort((a,b)=>a.name.localeCompare(b.name))));r.useEffect(()=>{S()},[]);let deps=G?.departments??[],cur=deps.some(x=>x.id===sel)?sel:``,show=cur?deps.filter(x=>x.id===cur):[...deps.filter(x=>x.cams.length),...deps.filter(x=>!x.cams.length)],ncam=show.reduce((s,x)=>s+x.cams.length,0),pick=id=>{setSel(id);localStorage.setItem(`nq-grid-dept`,id)};return w.jsxs(`div`,{className:`space-y-6`,children:[w.jsxs(`div`,{style:{display:`flex`,flexWrap:`wrap`,alignItems:`flex-end`,justifyContent:`space-between`,gap:`16px 24px`},children:[w.jsx(`div`,{style:{flex:`1 1 300px`,maxWidth:`520px`,minWidth:0},children:w.jsx(ie,{noRefresh:!0,eyebrow:`Departments`,icon:`grid`,title:`Camera grid`,description:`The In and Out cameras of each department side by side, with who came in and who came out today.`})}),w.jsxs(`div`,{style:{display:`flex`,alignItems:`center`,gap:`8px`,flexShrink:0},children:[w.jsxs(`select`,{className:`field h-10 text-sm`,style:{width:`180px`},value:cur,onChange:x=>pick(x.target.value),"aria-label":`Department`,children:[w.jsx(`option`,{value:``,children:`All departments`}),deps.map(q=>w.jsx(`option`,{value:q.id,children:q.name},q.id))]}),w.jsx(j,{variant:`outline`,icon:`refresh`,onClick:()=>{R();S();sRK(k=>k+1)},children:`Refresh`}),w.jsx(NqRepBtn,{dept:cur})]})]}),!G?w.jsx(`p`,{className:`text-sm text-muted`,children:`Loading…`}):!deps.length?w.jsx(F,{children:w.jsx(we,{children:w.jsx(Ee,{icon:`grid`,title:`No departments yet`,description:`Create a department, then set its In and Out cameras in All cameras.`,action:w.jsx(j,{icon:`plus`,onClick:()=>p(`/depts`),children:`Departments`})})})}):show.map((x,k)=>w.jsxs(r.Fragment,{children:[k>0&&w.jsx(`hr`,{className:`border-t-2 border-line`,"aria-hidden":`true`}),w.jsx(NqGridDept,{dep:x,live:h,staff:g,tx:tx,onBig:y,reload:k=>{R(),k&&S()},slow:ncam>2?ncam*120:0,nonce:RK,single:!!cur})]},x.id)),v&&w.jsxs(`div`,{className:`fixed inset-0 z-50 grid place-items-center bg-black/80 p-6`,onClick:()=>y(null),role:`dialog`,children:[w.jsx(`img`,{src:v,alt:``,className:`max-h-full max-w-full rounded-xl`}),w.jsx(j,{className:`absolute right-6 top-6`,variant:`outline`,icon:`x`,onClick:()=>y(null),children:`Close`})]})]})}'


def patch_js(js):
    # 1) video component: reconnect when no frame arrives, accept a nonce to force a fresh connection
    js = one(js,
        "function ue({src:e,alt:t,className:n}){let[i,a]=r.useState(0),[o,s]=r.useState(!1);return r.useEffect(()=>{a(0),s(!1)},[e]),",
        # AI video: poll the latest annotated picture and draw it on a canvas (never blank, retries on its own);
        # other streams (plain live view) keep the MJPEG <img> below, renamed NqMjpeg
        "function ue(p){return p.src.includes(`/ai/`)&&p.src.includes(`/video`)?w.jsx(NqPoll,p):w.jsx(NqMjpeg,p)}"
        "function NqPoll({src:e,alt:t,className:n,nonce:N}){let c=r.useRef(null),[k,K]=r.useState(!1);r.useEffect(()=>{"
        "let A=!0,T=0,W=0,q=0,F=0,v=e.replace(`/video`,`/view.jpg`),go=()=>{let im=new Image,t0=Date.now(),done=x=>{"
        "if(!A)return;clearTimeout(W);im.onload=im.onerror=null;if(x){F=0;let cv=c.current;if(cv){"
        "if(cv.width!==im.naturalWidth)cv.width=im.naturalWidth;if(cv.height!==im.naturalHeight)cv.height=im.naturalHeight;"
        "cv.getContext(`2d`).drawImage(im,0,0);K(!0)}T=setTimeout(go,Math.max(30,110-(Date.now()-t0)))}"
        "else{F++;T=setTimeout(go,F>5?2e3:400)}};im.onload=()=>done(!0);im.onerror=()=>done(!1);"
        "W=setTimeout(()=>{im.src=``;done(!1)},4e3);im.src=`${v}${v.includes(`?`)?`&`:`?`}n=${Date.now()}_${q++}`};"
        "go();return()=>{A=!1;clearTimeout(T);clearTimeout(W)}},[e,N]);"
        "return w.jsxs(w.Fragment,{children:[w.jsx(`canvas`,{ref:c,role:`img`,\"aria-label\":t,className:n}),"
        "!k&&w.jsx(`div`,{className:`${n??``} grid place-items-center text-xs text-white/60`,children:`…`})]})}"
        "function NqMjpeg({src:e,alt:t,className:n,nonce:N}){let[i,a]=r.useState(0),[o,s]=r.useState(!1),R=r.useRef(null);return r.useEffect(()=>{a(0),s(!1)},[e,N]),"
        "r.useEffect(()=>{if(o)return;let t=setTimeout(()=>{R.current&&R.current.naturalWidth>0||s(!0)},8e3);return()=>clearTimeout(t)},[e,i,o,N]),")
    js = one(js,
        "w.jsx(`img`,{src:i?`${e}${e.includes(`?`)?`&`:`?`}r=${i}`:e,alt:t,className:n,onError:()=>s(!0)},i)}",
        "w.jsx(`img`,{ref:R,src:i||N?`${e}${e.includes(`?`)?`&`:`?`}r=${i}_${N||0}`:e,alt:t,className:n,onError:()=>s(!0)},`${i}_${N||0}`)}")
    # 2) camera-selection video box: take the nonce
    js = one(js, "function rn({cam:e,tx:t}){", "function rn({cam:e,tx:t,nonce:N}){")
    js = one(js, "},[e.id,e.ai]);let[a,o]=r.useState(0);", "},[e.id,e.ai,N]);let[a,o]=r.useState(0);")
    js = one(js,
        "w.jsx(ue,{src:s(`/ai/${e.id}/video`),alt:e.name,className:`absolute inset-0 h-full w-full object-fill`},e.id)",
        "w.jsx(ue,{src:s(`/ai/${e.id}/video`),alt:e.name,nonce:N,className:`absolute inset-0 h-full w-full object-fill`},e.id)")
    js = one(js, "w.jsx(`img`,{src:s(`/snap/${e.id}.jpg?t=${a}`),alt:e.name,className:`absolute inset-0 h-full w-full object-fill`})",
                 "w.jsx(`img`,{src:s(`/snap/${e.id}.jpg?t=${a}_${N||0}`),alt:e.name,className:`absolute inset-0 h-full w-full object-fill`})")
    # 3) camera-selection page: Refresh button + nonce state
    js = one(js, "[b,x]=r.useState(!1),S=()=>l(`/api/staff`)", "[b,x]=r.useState(!1),[RK,sRK]=r.useState(0),S=()=>l(`/api/staff`)")
    js = one(js,
        "}):w.jsxs(`div`,{className:`space-y-6`,children:[w.jsx(ie,{eyebrow:e(`title`),",
        "}):w.jsxs(`div`,{className:`space-y-6`,children:[w.jsxs(`div`,{style:{display:`flex`,alignItems:`flex-start`,justifyContent:`space-between`,gap:`32px`,position:`relative`,zIndex:40},children:[w.jsx(`div`,{style:{flex:`1 1 auto`,minWidth:0},children:w.jsx(ie,{eyebrow:e(`title`),")
    js = one(js, "actions:f&&C?w.jsx(nn,{cams:f.cameras,current:C.id,onPick:T,tx:e}):null}),",
        "actions:null})}),f&&C&&w.jsxs(`div`,{style:{flexShrink:0,display:`flex`,flexDirection:`column`,alignItems:`flex-end`,gap:`10px`},"
        "children:[w.jsx(j,{variant:`outline`,icon:`refresh`,onClick:()=>{sRK(e=>e+1),m()},children:e(`refresh`)}),w.jsx(nn,{cams:f.cameras,current:C.id,onPick:T,tx:e})]})]}),")
    js = one(js, "w.jsx(rn,{cam:C,tx:e})", "w.jsx(rn,{cam:C,tx:e,nonce:RK})")
    # labels: St has an en and a gu dictionary, each with switchCam
    en = "switchCam:`Switch camera`,"
    js = one(js, "var St={en:{title:`Camera selection`,",
             "var St={en:{refresh:`Refresh`,lastEntry:`Last entry`,noEntryYet:`Nobody came in yet today`,"
             "liveIn:`Coming in now`,identifying:`Identifying…`,saving:`Saving… name and photo follow in a few seconds`,title:`Camera selection`,")
    # 9) English only: ignore a saved Gujarati choice, make the language fixed, drop the English / Gujarati switch
    js = one(js, "(localStorage.getItem(`netraiq-lang`)??localStorage.getItem(`reports-lang`))===`gu`&&n(`gu`)",
                 "localStorage.removeItem(`netraiq-lang`),localStorage.removeItem(`reports-lang`)")
    js = one(js, "o=r.useCallback(e=>{n(e);try{localStorage.setItem(S,e)}catch{}},[])", "o=r.useCallback(()=>{},[])")
    js = one(js, ",w.jsxs(`div`,{role:`group`,\"aria-label\":e(`language`),className:`flex gap-0.5 rounded-[10px] border border-line bg-subtle p-0.5`,"
                 "children:[w.jsxs(`button`,{type:`button`,\"aria-pressed\":r===`en`,onClick:()=>i(`en`),className:`${a} ${r===`en`?o:s}`,"
                 "children:[w.jsx(O,{name:`globe`,size:13}),`English`]}),w.jsx(`button`,{type:`button`,\"aria-pressed\":r===`gu`,"
                 "onClick:()=>i(`gu`),className:`${a} ${r===`gu`?o:s}`,children:`ગુજરાતી`})]})", "")
    # 7) Entry page: "Last entry" card under the count tiles (newest person who came in today)
    css = (".nq-last>div{flex-direction:column;align-items:stretch}"
           ".nq-last>div>button:first-child{width:100%!important;height:200px!important}"
           ".nq-last>div>button:first-child img{object-fit:contain!important}"
           ".nq-last>div>div{padding-right:0!important}"
           ".nq-last .w-64{width:100%!important}"
           ".nq-card{container-type:inline-size}"
           ".nq-live>div:first-child{height:200px!important}"
           "@container (min-width:520px){"
           ".nq-last>div{flex-direction:row!important;align-items:flex-start!important}"
           ".nq-last>div>button:first-child{width:200px!important;flex-shrink:0}"
           ".nq-last>div>div{flex:1 1 0!important}"
           ".nq-live{flex-direction:row!important;align-items:flex-start!important}"
           ".nq-live>div:first-child{width:200px;flex-shrink:0}"
           ".nq-live>div:last-child{flex:1 1 0}}")
    js = one(js, "function nn({cams:e,current:t,onPick:n,tx:i}){",
        "function NqLast({cam:c,tx:t,onBig:b,staff:g,onChanged:o,incoming:L,dir:DR}){let[q,R]=d(`/api/camview?cam=${c.id}&day=${wt(new Date)}&dir=${DR??`in`}`,2e3),e=q?.entries?.[0],"
        "P=r.useRef(null),li=(L??[]).slice().sort((x,y)=>y.t-x.t)[0];li&&(P.current=li);"
        # keep the live card until the saved entry has arrived (no flash back to the previous person)
        "let lv=li||(P.current&&Date.now()/1e3-P.current.t<30&&(!e||Date.parse(e.at.replace(` `,`T`))<P.current.t*1e3-1e3)?P.current:null);"
        "return w.jsxs(`div`,{className:`card nq-card p-4`,children:[w.jsx(`style`,{children:`" + css + "`}),"
        "w.jsxs(`div`,{className:`flex items-center gap-3`,children:["
        "w.jsx(`span`,{className:`grid h-10 w-10 shrink-0 place-items-center rounded-xl`,style:{background:`color-mix(in srgb, #22c55e 14%, var(--tint))`,color:`#22c55e`},children:w.jsx(O,{name:`userCheck`,size:18})}),"
        "w.jsx(`p`,{className:`text-xs font-medium text-muted`,children:DR===`out`?`Last exit`:t(`lastEntry`)})]}),"
        "lv?w.jsxs(`div`,{className:`nq-live mt-3 flex flex-col gap-3 rounded-xl bg-subtle/50 p-2 ring-1 ring-line`,children:["
        "w.jsxs(`div`,{className:`relative overflow-hidden rounded-lg bg-black`,style:{height:`260px`},children:["
        "lv.photo?w.jsx(`img`,{src:s(`/ai/${c.id}/incoming/${lv.id}.jpg`),alt:``,className:`h-full w-full`,style:{objectFit:`contain`},onError:x=>{x.currentTarget.style.visibility=`hidden`}}):null,"
        "w.jsxs(`span`,{className:`absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-semibold text-white`,"
        "children:[w.jsx(`span`,{className:`h-2 w-2 animate-pulse rounded-full`,style:{background:`#338ced`}}),t(`liveIn`)]})]}),"
        "w.jsxs(`div`,{style:{padding:`0 4px`},children:[w.jsxs(`div`,{className:`flex items-baseline gap-3`,children:["
        "w.jsx(`span`,{className:`truncate font-semibold ${lv.name?``:`text-muted`}`,children:lv.name??t(`identifying`)}),"
        "w.jsx(`span`,{className:`num shrink-0 text-xs text-muted`,children:lv.at})]}),"
        "w.jsx(`p`,{className:`truncate text-xs text-muted`,children:c.name+(lv.line_name?` · ${lv.line_name}`:``)}),"
        "w.jsx(`p`,{className:`text-[11px] text-muted`,style:{marginTop:`4px`},children:t(`saving`)})]})]})"
        ":e?w.jsx(`div`,{className:`nq-last mt-3`,children:w.jsx(an,{e:e,camName:c.name,staff:g,tx:t,onBig:b,onChanged:x=>{R(),o(x)}},e.id)})"
        ":w.jsx(`p`,{className:`mt-3 text-sm text-muted`,children:DR===`out`?`Nobody went out yet today`:t(`noEntryYet`)})]})}"
        "function nn({cams:e,current:t,onPick:n,tx:i}){")
    js = one(js, "w.jsx(on,{label:e(`cameIn`),value:f?.totals.in??0,icon:`arrowRight`,tone:`#257de0`})",
                 "w.jsx(on,{label:e(`cameIn`),value:(f?.totals.in??0)+(s===O?IN.length:0),icon:`arrowRight`,tone:`#257de0`}),"
                 "w.jsx(NqLast,{cam:C,tx:e,onBig:y,staff:g,onChanged:e=>{m(),e&&S()},incoming:IN})")
    # live status every 1 s, saved data every 2 s (was 3 s / 8 s); IN = came in, not saved yet
    js = one(js, "[f,m]=d(`/api/camview?cam=${n??``}&day=${s}&dir=${a}`,8e3),[h]=d(`/api/live`,3e3)",
                 "[f,m]=d(`/api/camview?cam=${n??``}&day=${s}&dir=${a}`,2e3),[h]=d(`/api/live`,1e3)")
    js = one(js, "D=h?.cameras?.find(e=>e.id===C?.id)?.live?.in_cabin,",
                 "D=h?.cameras?.find(e=>e.id===C?.id)?.live?.in_cabin,IN=h?.cameras?.find(e=>e.id===C?.id)?.live?.incoming??[],")
    # 5) people list: one compact row per person (small picture left, details right); click picture = big view
    js = one(js, "w.jsx(`div`,{className:`grid grid-cols-1 gap-4 sm:grid-cols-2`,children:f.entries.map(",
                 "w.jsx(`div`,{className:`grid grid-cols-1 gap-3`,children:f.entries.map(")
    js = one(js,
        "w.jsxs(`div`,{className:`flex flex-col overflow-hidden rounded-xl bg-subtle/50 ring-1 ring-line`,children:[w.jsxs(`button`,{type:`button`,className:`relative block h-80 w-full bg-black`,",
        "w.jsxs(`div`,{className:`relative flex items-center gap-3 overflow-hidden rounded-xl bg-subtle/50 p-2 ring-1 ring-line`,children:[w.jsxs(`button`,{type:`button`,className:`relative block shrink-0 overflow-hidden rounded-lg bg-black`,style:{width:`72px`,height:`90px`},")
    js = one(js, "className:`h-full w-full object-contain`,loading:`lazy`}):w.jsx(`span`,{className:`grid h-full place-items-center text-xs text-white/60`,children:i(`noPhoto`)",
                 "className:`h-full w-full object-cover`,loading:`lazy`}):w.jsx(`span`,{className:`grid h-full place-items-center text-xs text-white/60`,children:i(`noPhoto`)")
    js = one(js, "w.jsxs(`div`,{className:`space-y-2.5 p-3`,children:[w.jsxs(`div`,{className:`flex items-baseline justify-between gap-2`,children:[",
                 "w.jsxs(`div`,{className:`min-w-0 flex-1 flex flex-wrap items-center py-1`,style:{columnGap:`24px`,rowGap:`8px`,paddingRight:`40px`},children:[w.jsxs(`div`,{style:{minWidth:`160px`},children:[w.jsxs(`div`,{className:`flex items-baseline gap-3`,children:[")
    js = one(js, "onClick:te,title:i(`del`),\"aria-label\":i(`del`),className:",
                 "onClick:te,title:i(`del`),\"aria-label\":i(`del`),style:{position:`absolute`,top:`8px`,right:`8px`},className:")
    js = one(js, "w.jsxs(`p`,{className:`truncate text-xs text-muted`,children:[t,e.line_name?` · ${e.line_name}`:``]}),",
                 "w.jsxs(`p`,{className:`truncate text-xs text-muted`,children:[t,e.line_name?` · ${e.line_name}`:``]})]}),")
    js = one(js, "w.jsxs(`div`,{className:`grid gap-2 pt-1 [&>button]:w-full`,children:[",
                 "w.jsxs(`div`,{className:`flex flex-wrap gap-2 pt-1`,children:[")
    js = one(js, "re&&w.jsxs(`div`,{className:`space-y-2 rounded-lg border border-line bg-panel p-2.5`,children:[",
                 "re&&w.jsxs(`div`,{className:`flex flex-wrap items-center gap-2 rounded-lg border border-line bg-panel p-2`,children:[")
    js = one(js, "w.jsxs(`select`,{className:`field h-9 w-full text-sm`,value:f,", "w.jsxs(`select`,{className:`field h-9 w-64 text-sm`,value:f,")
    js = one(js, "w.jsx(`input`,{className:`field h-9 w-full text-sm`,placeholder:i(`name`),", "w.jsx(`input`,{className:`field h-9 w-64 text-sm`,placeholder:i(`name`),")
    js = one(js, "w.jsx(`input`,{className:`field h-9 w-full text-sm`,placeholder:i(`role`),", "w.jsx(`input`,{className:`field h-9 w-64 text-sm`,placeholder:i(`role`),")
    js = one(js, "w.jsxs(`label`,{className:`flex items-start gap-2 text-[11px] text-muted`,children:[w.jsx(`input`,{type:`checkbox`",
                 "w.jsxs(`label`,{className:`flex w-full items-start gap-2 text-[11px] text-muted`,children:[w.jsx(`input`,{type:`checkbox`")
    # 8) Entry page people list: no "Went out" filter (only people coming in are recorded)
    js = one(js, ",{value:`in`,label:e(`in`)},{value:`out`,label:e(`out`)}]", ",{value:`in`,label:e(`in`)}]")
    # 6) Entry page: drop the "Went out" count tile
    js = one(js, ",w.jsx(on,{label:e(`wentOut`),value:f?.totals.out??0,icon:`logout`,tone:`#f47230`})", "")
    js = one(js, "w.jsxs(`div`,{className:`grid grid-cols-3 gap-3 xl:grid-cols-1 xl:content-start`,children:[w.jsx(on,{label:e(`peopleNow`)",
                 "w.jsxs(`div`,{className:`grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-1 xl:content-start`,children:[w.jsx(on,{label:e(`peopleNow`)")
    # 10) Camera analysis cards: people who came in (no computer / sitting / standing / phone / eating / talking any more)
    js = one(js, "w.jsxs(`div`,{className:`space-y-2`,children:[w.jsx(`p`,{className:`text-xs font-semibold text-muted`,children:e(`lvToday`)}),"
                 "w.jsx(P,{label:e(`lvWorking`),pct:r.working_pct,tone:`bg-accent`}),w.jsx(P,{label:e(`lvSitting`),pct:r.sitting_pct,tone:`bg-good`}),"
                 "w.jsx(P,{label:e(`lvStanding`),pct:r.standing_pct,tone:`bg-warn`}),w.jsxs(`p`,{className:`text-[11px] text-muted`,"
                 "children:[e(`lvShareNote`).replace(`{n}`,String(r.samples)),` · `,e(`lvPhone`),` `,r.phone_pct,`% · `,e(`lvEating`),` `,"
                 "r.eating_pct,`% · `,e(`lvTalking`),` `,r.talking_pct,`%`]})]})",
                 "w.jsxs(`div`,{className:`space-y-2`,children:[w.jsx(`p`,{className:`text-xs font-semibold text-muted`,children:`Today: people who came in`}),"
                 "w.jsxs(`div`,{className:`grid grid-cols-3 gap-2`,children:[w.jsx(Se,{label:`Came in`,value:String(t.entries?.in??0)}),"
                 "w.jsx(Se,{label:`Staff`,value:String(t.entries?.staff??0)}),"
                 "w.jsx(Se,{label:`Unknown`,value:String((t.entries?.in??0)-(t.entries?.staff??0))})]}),"
                 "(t.entries?.last??[]).length>0&&w.jsx(`ul`,{className:`space-y-2 text-xs`,children:t.entries.last.map((x,k)=>"
                 "w.jsxs(`li`,{className:`flex justify-between gap-2`,children:[w.jsx(`span`,{className:`truncate ${x.name?``:`text-muted`}`,"
                 "children:x.name??`Unknown`}),w.jsx(`span`,{className:`num text-muted`,children:String(x.at).slice(11,19)})]},k))})]})")
    js = one(js, "children:[xe(n.posture),xe(n.doing||n.action),n.talking?e(`lvTalking`):``,n.idle?e(`lvIdle`):``].filter(Boolean).join(` · `)||`—`}",
                 "children:`${n.minutes??0} min in view`}")
    # 11) Camera analysis: one camera card per row (full width), people in view one per row
    js = one(js, "w.jsx(`div`,{className:`grid gap-5 2xl:grid-cols-2`,children:c.map(", "w.jsx(`div`,{className:`grid gap-5`,children:c.map(")
    js = one(js, "w.jsx(`ul`,{className:`grid gap-2 sm:grid-cols-2`,children:n.people.map(", "w.jsx(`ul`,{className:`grid gap-2`,children:n.people.map(")
    # 12) Device health: out of Setup, into the sidebar (compact, updates every 4 s)
    a = js.index("w.jsxs(F,{children:[w.jsx(I,{title:e(`stHealth`),icon:`cpu`")
    end_s = "w.jsx(Te,{className:`h-24`})})]}),"
    b = js.index(end_s, a) + len(end_s)
    js = js[:a] + js[b:]
    js = one(js, "function cn(){",
        "function NqHealth(){let[a]=d(`/api/health`,4e3);if(!a)return null;"
        "let mp=Math.round(100*(a.mem_total_mb-a.mem_free_mb)/a.mem_total_mb),bar=(l,v,x)=>w.jsxs(`div`,{children:["
        "w.jsxs(`div`,{className:`flex justify-between text-[11px] text-muted`,children:[w.jsx(`span`,{children:l}),w.jsx(`span`,{className:`num`,children:x})]}),"
        "w.jsx(`div`,{className:`overflow-hidden rounded-full`,style:{height:`5px`,marginTop:`3px`,background:`rgba(127,127,127,.25)`},"
        "children:w.jsx(`div`,{className:`h-full rounded-full`,style:{width:`${Math.min(100,v)}%`,background:v>85?`#ef4444`:v>65?`#f59e0b`:`#22c55e`}})})]});"
        "return w.jsxs(`div`,{className:`space-y-2 rounded-xl border border-line bg-subtle/60 p-3`,children:["
        "w.jsxs(`div`,{className:`flex items-center gap-2 text-xs font-semibold`,children:[w.jsx(O,{name:`cpu`,size:14}),`Device health`]}),"
        "bar(`Processor`,a.cpu_pct,`${a.cpu_pct}% · ${a.cpus} threads`),"
        "bar(`Memory`,mp,`${mp}% · ${Math.round(a.mem_free_mb/102.4)/10} GB free`),"
        "a.temp_c!=null&&w.jsx(`p`,{className:`text-[11px] text-muted`,children:`Temperature ${a.temp_c} °C`}),"
        "(a.ai??[]).map(c=>w.jsxs(`p`,{className:`flex justify-between text-[11px] text-muted`,children:["
        "w.jsx(`span`,{className:`truncate`,children:`AI · ${c.name}`}),"
        "w.jsx(`span`,{className:`num`,children:c.error?`camera error`:c.fps==null?`starting`:`${c.fps} fps`})]},c.id))]})}"
        "function cn(){")
    js = one(js, "w.jsxs(`div`,{className:`space-y-3 p-4`,children:[w.jsxs(`div`,{className:`flex items-center gap-2 rounded-xl border border-line bg-subtle/60 p-3 text-xs text-muted`,children:[w.jsx(O,{name:`wifiOff`",
                 "w.jsxs(`div`,{className:`space-y-3 p-4`,children:[w.jsx(NqHealth,{}),w.jsxs(`div`,{className:`flex items-center gap-2 rounded-xl border border-line bg-subtle/60 p-3 text-xs text-muted`,children:[w.jsx(O,{name:`wifiOff`")
    # 13) Refresh button on every page header (reloads the page's data and video); the Entry page has its own
    js = one(js, "function ie({title:e,description:t,actions:n,meta:r,eyebrow:i,icon:a}){",
                 "function ie({title:e,description:t,actions:n,meta:r,eyebrow:i,icon:a,noRefresh:NR}){")
    js = one(js, "n&&w.jsx(`div`,{className:`flex flex-wrap items-center gap-2`,children:n})",
                 "w.jsxs(`div`,{className:`flex flex-wrap items-center gap-2`,children:[n,!NR&&w.jsx(j,{variant:`outline`,icon:`refresh`,onClick:async()=>{try{await fetch(`/api/snapshots/refresh`,{method:`POST`,body:`{}`})}catch{}location.reload()},children:`Refresh`})]})")
    js = one(js, "i=t.snap_age==null||t.snap_age>30,", "i=t.snap_age==null||t.snap_age>120,")
    js = one(js, "children:w.jsx(ie,{eyebrow:e(`title`),", "children:w.jsx(ie,{noRefresh:!0,eyebrow:e(`title`),")
    # 14) Entry page People list: "Delete all" (what the list shows: this day and filter) + up-to-date description
    js = one(js, "actions:w.jsxs(`div`,{className:`flex flex-wrap items-center gap-2`,children:[w.jsx(me,{value:a,onChange:o,",
                 "actions:w.jsxs(`div`,{className:`flex flex-wrap items-center gap-2`,children:[FE.length?w.jsx(j,{size:`sm`,variant:`outline`,icon:`trash`,"
                 "onClick:async()=>{if(!confirm(`Delete all ${FE.length} entries shown here? They are also removed from the counts. This cannot be undone.`))return;"
                 "let r=await u(`POST`,`/api/counter/delete-all`,{ids:FE.map(x=>x.id)});r.ok?t(`success`,`Deleted ${r.data.deleted}`):t(`error`,r.data.error??`Error`);m()},"
                 "children:`Delete all`}):null,w.jsx(me,{value:a,onChange:o,")
    js = one(js, "listDesc:`Everyone the camera saw (Seen) and who crossed the line (Came in / Went out), with a picture and the time. Say who they are to teach the AI.`",
                 "listDesc:`Everyone who came in (and people seen inside without crossing the line), with a picture and the time. Say who they are to teach the AI.`")
    # 15) person card: choose several face photos (drop faces of a different person), train with all selected
    js = one(js, "[b,x]=r.useState(0),[S,C]=r.useState(!1)",
                 "[b,x]=r.useState(0),[SEL,setSel]=r.useState(null),AF=e.faces.map((_,k)=>k),SE=(SEL??AF).filter(k=>k<e.faces.length),[S,C]=r.useState(!1)")
    js = one(js, "let s=await en(e,b);if(!s){c(`error`,i(`noTrain`));return}let l=await u(`POST`,`/api/identify`,{photo:s,...t});"
                 "if(!l.ok){c(`error`,l.data.error??`Error`);return}let f=l.data.identified?.name??r;",
                 "let ix=e.faces.length?SE:[b];if(!ix.length){c(`info`,`Select at least one face photo`);return}"
                 "let s=await en(e,ix[0]);if(!s){c(`error`,i(`noTrain`));return}let l=await u(`POST`,`/api/identify`,{photo:s,...t});"
                 "if(!l.ok){c(`error`,l.data.error??`Error`);return}let sid=l.data.identified?.staff_id;"
                 "for(const k of ix.slice(1)){let p2=await en(e,k);p2&&sid&&await u(`POST`,`/api/identify`,{photo:p2,staff_id:sid})}"
                 "let f=l.data.identified?.name??r;")
    js = one(js, "w.jsx(`p`,{className:`mb-1 text-[11px] text-muted`,children:i(`facesUsed`)})",
                 "w.jsx(`p`,{className:`mb-1 text-[11px] text-muted`,children:`Faces to train with: ${SE.length} of ${e.faces.length} selected. Tap a face to remove it (e.g. a different person).`})")
    js = one(js, "onClick:()=>x(t),\"aria-pressed\":b===t,className:`h-12 w-12 overflow-hidden rounded-lg ring-2 ${b===t?`ring-accent`:`ring-transparent opacity-70 hover:opacity-100`}`",
                 "onClick:()=>{setSel(s=>{let cur=(s??AF).filter(k=>k<AF.length);return cur.includes(t)?cur.filter(k=>k!==t):[...cur,t].sort((p,q)=>p-q)});x(t)},"
                 "\"aria-pressed\":SE.includes(t),style:{opacity:SE.includes(t)?1:.35},"
                 "className:`h-12 w-12 overflow-hidden rounded-lg ring-2 ${SE.includes(t)?`ring-accent`:`ring-transparent`}`")
    # 16) In / Out page: one IN camera (people coming in) + one OUT camera (people going out), side by side
    js = one(js, "function nn({cams:e,current:t,onPick:n,tx:i}){",
        "function NqInOut(){let tx=(k,n={})=>Object.entries(n).reduce((s,[a,b])=>s.replace(`{${a}}`,String(b)),St.en[k]??k),t=fe(),"
        "[selDep,setSelDep]=r.useState(null),[io]=d(`/api/inout`,5e3),[DP]=d(`/api/departments`,5e3),deps=DP?.departments??[],"
        "dep=(x=>x&&deps.some(q=>q.id===x)?x:null)(selDep??io?.dept),depCams=Object.entries(DP?.cams??{}).filter(([,v])=>v.dept_id===dep);"
        "let[list]=d(`/api/camview`,1e4),cams=list?.cameras??[],ok=x=>x&&cams.some(c=>c.id===x),"
        "inId=(x=>ok(x)?x:null)(depCams.find(([,v])=>v.door===`in`)?.[0]),outId=(x=>ok(x)?x:null)(depCams.find(([,v])=>v.door===`out`)?.[0]),day=wt(new Date),"
        "[fi,mi]=d(`/api/camview?cam=${inId??``}&day=${day}&dir=in`,2e3),[fo,mo]=d(`/api/camview?cam=${outId??``}&day=${day}&dir=out`,2e3),[h]=d(`/api/live`,1e3),"
        "[g,_]=r.useState([]),S=()=>l(`/api/staff`).then(e=>e&&_(e.staff.sort((a,b)=>a.name.localeCompare(b.name))));r.useEffect(()=>{S()},[]);"
        "let[v,y]=r.useState(null),[flt,setFlt]=r.useState(`all`),"
        "pickDep=async id=>{setSelDep(id||null);if(!id)return;let res=await u(`POST`,`/api/inout-dept`,{dept:id});res.ok||t(`error`,res.data.error??`Error`)},"
        "camName=id=>cams.find(c=>c.id===id)?.name,"
        "live=id=>h?.cameras?.find(c=>c.id===id)?.live,"
        "col=(role,id,f,m)=>{let cam=id&&f?.cam?.id===id?f.cam:null,L=live(id),isIn=role===`in`,tone=isIn?`#257de0`:`#f47230`;"
        "return w.jsxs(`div`,{className:`space-y-4`,children:["
        "w.jsxs(`div`,{className:`card flex flex-wrap items-center gap-3 p-4`,children:["
        "w.jsx(`span`,{className:`grid h-10 w-10 shrink-0 place-items-center rounded-xl`,style:{background:`color-mix(in srgb, ${tone} 14%, var(--tint))`,color:tone},children:w.jsx(O,{name:isIn?`arrowRight`:`logout`,size:18})}),"
        "w.jsxs(`div`,{className:`min-w-0 flex-1`,children:[w.jsx(`p`,{className:`text-xs font-semibold text-muted`,style:{marginBottom:`4px`},children:isIn?`IN camera: people coming in`:`OUT camera: people going out`}),"
        "id?w.jsxs(`p`,{className:`text-base font-semibold`,children:[camName(id),cams.find(c=>c.id===id)?.ai?null:w.jsx(`span`,{className:`text-xs font-normal text-warn`,children:`  AI is off: turn it on in All cameras`})]})"
        ":w.jsx(`p`,{className:`text-sm text-muted`,children:dep?`No ${isIn?`In`:`Out`} camera in this department: set one in All cameras (Department + ${isIn?`In`:`Out`}).`:`Choose a department above.`})]})]}),"
        "cam?w.jsx(rn,{cam:cam,tx:tx}):w.jsx(`div`,{className:`card grid aspect-video place-items-center text-sm text-muted`,children:id?`Loading…`:dep?`No ${isIn?`In`:`Out`} camera`:`Choose a department`}),"
        "cam&&w.jsxs(`div`,{className:`flex flex-wrap items-center gap-2`,children:[w.jsx(j,{size:`sm`,variant:`outline`,icon:`edit`,onClick:()=>p(`/counter/lines?cam=${cam.id}`),children:cam.count_lines.length?`Edit line`:`Draw line`}),"
        "!cam.count_lines.length&&w.jsx(`span`,{className:`text-xs text-warn`,children:`Draw the counting line, arrow pointing inside.`})]}),"
        "w.jsxs(`div`,{className:`grid grid-cols-1 gap-3 sm:grid-cols-2`,children:["
        "w.jsx(on,{label:`People now`,value:cam&&cam.ai?L?.in_cabin??`–`:`–`,icon:`users`}),"
        "w.jsx(on,{label:isIn?`Came in`:`Went out`,value:(isIn?f?.totals.in??0:f?.totals.out??0)+(isIn&&cam?(L?.incoming??[]).length:0),icon:isIn?`arrowRight`:`logout`,tone})]}),"
        "cam&&w.jsx(NqLast,{cam:cam,tx:tx,onBig:y,staff:g,onChanged:x=>{m(),x&&S()},incoming:isIn?L?.incoming??[]:[],dir:role},cam.id+role)]})},"
        "ents=[...(inId&&fi?.cam?.id===inId?fi.entries.map(x=>({...x,_cam:fi.cam.name})):[]),...(outId&&fo?.cam?.id===outId?fo.entries.map(x=>({...x,_cam:fo.cam.name})):[])]"
        ".filter(x=>flt===`all`||x.dir===flt).sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:0);"
        "return w.jsxs(`div`,{className:`space-y-6`,children:["
        "w.jsx(ie,{eyebrow:`Department`,icon:`door`,title:`In / Out`,description:`Choose a department: its In camera counts people coming in, its Out camera people going out (set in All cameras). Draw each counting line with the arrow pointing inside.`,"
        "actions:w.jsxs(`select`,{className:`field h-10 w-64 text-sm`,value:dep??``,onChange:x=>pickDep(x.target.value),\"aria-label\":`Department`,children:["
        "w.jsx(`option`,{value:``,children:deps.length?`Choose a department…`:`No departments yet`}),deps.map(q=>w.jsx(`option`,{value:q.id,children:q.name},q.id))]})}),"
        "DP&&!deps.length&&w.jsxs(`p`,{className:`text-sm text-warn`,children:[`No departments yet. `,w.jsx(`a`,{href:`#/depts`,className:`underline`,children:`Create one in Departments`}),`, then set its In and Out cameras in All cameras.`]}),"
        "w.jsxs(`div`,{className:`grid grid-cols-1 gap-6 2xl:grid-cols-2`,children:[col(`in`,inId,fi,mi),col(`out`,outId,fo,mo)]}),"
        "w.jsx(`hr`,{className:`border-t-2 border-line`,\"aria-hidden\":`true`}),"
        "w.jsxs(F,{children:[w.jsx(I,{icon:`users`,title:`People`,description:`Who came in (IN camera) and who went out (OUT camera) today, newest first. Say who they are to teach the AI.`,count:ents.length,"
        "actions:w.jsx(me,{value:flt,onChange:setFlt,options:[{value:`all`,label:`All`},{value:`in`,label:`Came in`},{value:`out`,label:`Went out`}]})}),"
        "w.jsx(we,{children:ents.length?w.jsx(`div`,{className:`grid grid-cols-1 gap-3`,children:ents.map(x=>w.jsx(an,{e:x,camName:x._cam,staff:g,tx:tx,onBig:y,onChanged:k=>{mi(),mo(),k&&S()}},x.id))})"
        ":w.jsx(`p`,{className:`text-sm text-muted`,children:`Nobody yet today.`})})]}),"
        "v&&w.jsxs(`div`,{className:`fixed inset-0 z-50 grid place-items-center bg-black/80 p-6`,onClick:()=>y(null),role:`dialog`,children:["
        "w.jsx(`img`,{src:v,alt:``,className:`max-h-full max-w-full rounded-xl`}),w.jsx(j,{className:`absolute right-6 top-6`,variant:`outline`,icon:`x`,onClick:()=>y(null),children:`Close`})]})]})}"
        "function nn({cams:e,current:t,onPick:n,tx:i}){")
    # 17) Departments: camera department + door dropdowns, Departments page, Department report page
    js = one(js, "function nn({cams:e,current:t,onPick:n,tx:i}){",
        # dropdowns under each camera on All cameras
        "function NqCamDept({cam:c}){let t=fe(),[D,R]=d(`/api/departments`,1e4),id=c.id??c.key,cur=D?.cams?.[id]??{},"
        "set=async(k,v)=>{let n={dept_id:cur.dept_id??null,door:cur.door??null,[k]:v&&v!==`none`?v:null};let res=await u(`POST`,`/api/camera-dept`,{cam:id,...n});"
        "res.ok?(t(`success`,n.dept_id?`Saved. The AI restarts on this camera (about 10 s).`:`Department removed`),R()):t(`error`,res.data.error??`Error`)};"
        "return w.jsxs(`div`,{className:`border-t border-line px-4 py-3`,style:{display:`grid`,gridTemplateColumns:`minmax(0,1fr) minmax(0,1fr)`,gap:`8px`},children:["
        "w.jsxs(`select`,{className:`field h-9 w-full text-sm`,value:cur.dept_id??``,onChange:x=>set(`dept_id`,x.target.value),\"aria-label\":`Department`,children:["
        "w.jsx(`option`,{value:``,children:`No department`}),(D?.departments??[]).map(x=>w.jsx(`option`,{value:x.id,children:x.name},x.id))]}),"
        "w.jsxs(`select`,{className:`field h-9 w-full text-sm`,value:cur.dept_id&&(cur.door===`in`||cur.door===`out`)?cur.door:`none`,disabled:!cur.dept_id,onChange:x=>set(`door`,x.target.value),\"aria-label\":`In or out`,children:["
        "w.jsx(`option`,{value:`none`,children:`None`}),w.jsx(`option`,{value:`in`,children:`In`}),w.jsx(`option`,{value:`out`,children:`Out`})]})]})}"
        # Departments page
        "function NqDepts(){let t=fe(),[D,R]=d(`/api/departments`,5e3),[nm,setNm]=r.useState(``),[ed,setEd]=r.useState(null),[en,setEn]=r.useState(``),"
        "add=async()=>{if(!nm.trim())return;let x=await u(`POST`,`/api/departments`,{name:nm.trim()});x.ok?(setNm(``),R(),t(`success`,`Department added`)):t(`error`,x.data.error??`Error`)},"
        "ren=async id=>{let x=await u(`PUT`,`/api/departments/${id}`,{name:en.trim()});x.ok?(setEd(null),R()):t(`error`,x.data.error??`Error`)},"
        "del=async(id,name)=>{if(!confirm(`Delete department ${name}? Its cameras lose this department; past reports keep their visits.`))return;let x=await u(`DELETE`,`/api/departments/${id}`);x.ok?R():t(`error`,x.data.error??`Error`)},"
        "nc=id=>Object.values(D?.cams??{}).filter(c=>c.dept_id===id).length;"
        "return w.jsxs(`div`,{className:`space-y-6`,children:[w.jsx(ie,{eyebrow:`Departments`,icon:`grid`,title:`Departments`,description:`Create departments, then in All cameras choose each door camera's department and whether it watches people coming in or going out.`}),"
        "w.jsxs(F,{children:[w.jsx(I,{icon:`plus`,title:`Add a department`}),w.jsx(we,{children:w.jsxs(`div`,{className:`flex flex-wrap items-center gap-2`,children:["
        "w.jsx(`input`,{className:`field h-9 w-64 text-sm`,placeholder:`Department name, e.g. Accounts`,value:nm,maxLength:60,onChange:x=>setNm(x.target.value),onKeyDown:x=>x.key===`Enter`&&add()}),"
        "w.jsx(j,{size:`sm`,icon:`plus`,onClick:add,children:`Add`})]})})]}),"
        "w.jsxs(F,{children:[w.jsx(I,{icon:`grid`,title:`Departments`,count:D?.departments?.length}),w.jsx(we,{children:D?.departments?.length?w.jsx(`div`,{className:`grid grid-cols-1 gap-2`,children:D.departments.map(x=>"
        "w.jsxs(`div`,{className:`flex flex-wrap items-center gap-3 rounded-xl bg-subtle/50 p-3 ring-1 ring-line`,children:["
        "ed===x.id?w.jsx(`input`,{className:`field h-9 w-64 text-sm`,value:en,maxLength:60,autoFocus:!0,onChange:y=>setEn(y.target.value),onKeyDown:y=>y.key===`Enter`&&ren(x.id)}):w.jsx(`span`,{className:`flex-1 font-semibold`,children:x.name}),"
        "w.jsx(`span`,{className:`text-xs text-muted`,children:`${nc(x.id)} camera${nc(x.id)===1?``:`s`}`}),"
        "ed===x.id?w.jsx(j,{size:`sm`,icon:`check`,onClick:()=>ren(x.id),children:`Save`}):w.jsx(j,{size:`sm`,variant:`outline`,icon:`edit`,onClick:()=>{setEd(x.id);setEn(x.name)},children:`Rename`}),"
        "w.jsx(j,{size:`sm`,variant:`ghost`,icon:`trash`,onClick:()=>del(x.id,x.name),children:`Delete`})]},x.id))}):w.jsx(`p`,{className:`text-sm text-muted`,children:`No departments yet. Add one above.`})})]})]})}"
        # Department report page
        "function NqDeptReport(){let tt=fe(),[busy,setBusy]=r.useState(!1),today=wt(new Date),[demo,setDemo]=r.useState(!1),[from,setFrom]=r.useState(today),[to,setTo]=r.useState(today),[dep,setDep]=r.useState(``),[who,setWho]=r.useState(``),mode=who?`person`:dep?`dept`:`all`,"
        "qs=`from=${from}&to=${to}${demo?`&demo=1`:``}`,[P]=d(`/api/dept-people${demo?`?demo=1`:``}`,15e3),[OVr]=d(`/api/dept-overview?${qs}`,1e4),"
        "[DT]=d(mode===`dept`&&dep?`/api/dept-detail?dept=${encodeURIComponent(dep)}&${qs}`:`/api/dept-overview?${qs}`,1e4),"
        "[PR]=d(mode===`person`&&who?`/api/dept-report?person=${encodeURIComponent(who)}&${qs}`:`/api/dept-overview?${qs}`,1e4),"
        "OV=OVr&&OVr.demo===demo?OVr:null,deps=OV?.departments??[],D=mode===`dept`&&DT?.dept_id===dep&&DT.demo===demo?DT:null,R=mode===`person`&&PR?.person===who&&PR?.visits?PR:null,"
        "hm=m=>m==null?`–`:m<60?`${m} min`:`${Math.floor(m/60)} h ${m%60} min`,tm=x=>x?String(x).slice(11,16):`–`,hh=h=>h==null?`–`:`${String(h).padStart(2,`0`)}:00`,"
        "cell={padding:`8px 16px 8px 0`,textAlign:`left`},"
        "dl=(name,rows)=>{let bl=new Blob([rows.map(q=>q.map(c=>`\"${String(c??``).replace(/\"/g,`\"\"`)}\"`).join(`,`)).join(`\\n`)],{type:`text/csv`});let a=document.createElement(`a`);a.href=URL.createObjectURL(bl);a.download=`${name}.csv`;a.click()},"
        "csvBtn=(name,rows)=>w.jsx(j,{size:`sm`,variant:`outline`,icon:`download`,onClick:()=>dl(name,rows),children:`Export CSV`}),"
        "Tbl=(heads,rows,onRow)=>w.jsx(`div`,{style:{overflowX:`auto`},children:w.jsxs(`table`,{className:`w-full text-sm`,children:[w.jsx(`thead`,{children:w.jsx(`tr`,{className:`text-xs text-muted`,children:heads.map(h=>w.jsx(`th`,{className:`font-medium`,style:cell,children:h},h))})}),"
        "w.jsx(`tbody`,{children:rows.map((rw,k)=>w.jsx(`tr`,{className:`border-t border-line`,style:onRow?{cursor:`pointer`}:void 0,onClick:onRow?()=>onRow(k):void 0,children:rw.map((c,jj)=>w.jsx(`td`,{className:jj===0?`font-semibold`:`num`,style:cell,children:c},jj))},k))})]})}),"
        "Bars=(vals,labels)=>{let mx=Math.max(1,...vals);return w.jsx(`div`,{className:`grid gap-2`,children:vals.map((v,k)=>w.jsxs(`div`,{className:`flex items-center gap-3 text-sm`,children:[w.jsx(`span`,{className:`truncate`,style:{width:`140px`},children:labels[k]}),"
        "w.jsx(`div`,{className:`flex-1 overflow-hidden rounded-full`,style:{height:`12px`,background:`rgba(127,127,127,.2)`},children:w.jsx(`div`,{className:`h-full rounded-full`,style:{width:`${v/mx*100}%`,background:`#7c3aed`}})}),w.jsx(`span`,{className:`num`,style:{width:`44px`,textAlign:`right`},children:v})]},k))})},"
        "Hours=hs=>{let mx=Math.max(1,...hs);return w.jsxs(`div`,{children:[w.jsx(`div`,{className:`flex items-end gap-1`,style:{height:`120px`},children:hs.map((v,h)=>w.jsx(`div`,{title:`${hh(h)}: ${v}`,style:{flex:1,height:`${v/mx*100}%`,minHeight:v?`3px`:`0`,background:`#7c3aed`,borderRadius:`3px 3px 0 0`}},h))}),"
        "w.jsx(`div`,{className:`flex gap-1 text-[10px] text-muted`,style:{marginTop:`4px`},children:hs.map((v,h)=>w.jsx(`span`,{style:{flex:1,textAlign:`center`},children:h%3===0?String(h).padStart(2,`0`):``},h))})]})},"
        "tiles=items=>w.jsx(`div`,{className:`grid gap-3`,style:{gridTemplateColumns:`repeat(auto-fit,minmax(180px,1fr))`},children:items.map(([l,v,ic])=>w.jsx(on,{label:l,value:v,icon:ic??`users`},l))}),"
        "pdf=async()=>{setBusy(!0);let x=await u(`POST`,`/api/report-pdf`,{from,to,demo,dept:dep,person:who});setBusy(!1);x.ok&&x.data.ok?tt(`success`,`PDF saved`,x.data.path):x.data?.canceled||tt(`error`,String(x.data?.error??`Could not make the PDF`))},msg=x=>w.jsx(`p`,{className:`text-sm text-muted`,children:x}),lab=(l,el)=>w.jsxs(`label`,{className:`grid gap-1 text-xs text-muted`,children:[l,el]}),"
        "Rv=R?(dep?R.visits.filter(v=>v.dept_id===dep):R.visits):[],Rs=R?(dep?R.summary.filter(s=>s.dept===deps.find(x=>x.dept_id===dep)?.dept):R.summary):[],days=[...new Set(Rv.map(v=>v.day))];"
        "return w.jsxs(`div`,{className:`space-y-6`,children:[w.jsx(ie,{eyebrow:`Report`,icon:`file`,title:`Department report`,description:`All departments at a glance, one department, or one person: visits, people, unknown visitors and time spent.`}),"
        "w.jsx(F,{children:w.jsx(we,{children:w.jsxs(`div`,{className:`flex flex-wrap items-end gap-3`,children:["
        "lab(`Department`,w.jsxs(`select`,{className:`field h-9 w-64 text-sm`,value:dep,onChange:x=>setDep(x.target.value),children:[w.jsx(`option`,{value:``,children:`All departments`}),deps.map(x=>w.jsx(`option`,{value:x.dept_id,children:x.dept},x.dept_id))]})),"
        "lab(`Person`,w.jsxs(`select`,{className:`field h-9 w-64 text-sm`,value:who,onChange:x=>setWho(x.target.value),children:[w.jsx(`option`,{value:``,children:`All people`}),(P?.people??[]).map(n=>w.jsx(`option`,{value:n,children:n},n))]})),"
        "lab(`From`,w.jsx(`input`,{type:`date`,className:`field h-9 text-sm`,value:from,max:today,onChange:x=>x.target.value&&setFrom(x.target.value)})),"
        "lab(`To`,w.jsx(`input`,{type:`date`,className:`field h-9 text-sm`,value:to,max:today,onChange:x=>x.target.value&&setTo(x.target.value)})),"
        "w.jsx(j,{size:`sm`,icon:`download`,disabled:busy,onClick:pdf,children:busy?`Making PDF…`:`Download PDF`})]})})}),"
        "demo&&w.jsx(`p`,{className:`text-sm text-warn`,children:`Showing made-up demo data (5 departments, 12 people, unknown visitors). Nothing is saved. Untick Demo data to see your real data.`}),"
        # All departments
        "mode===`all`?(!OV?msg(`Loading…`):!deps.length?msg(`No departments yet. Create them in Departments, then set each door camera to In or Out in All cameras.`):w.jsxs(w.Fragment,{children:["
        "tiles([[`Visits`,OV.totals.visits,`arrowRight`],[`Known people`,OV.totals.people],[`Unknown people`,OV.totals.unknown],[`Most visited`,deps[0].visits?deps[0].dept:`–`,`grid`]]),"
        "w.jsxs(F,{children:[w.jsx(I,{icon:`grid`,title:`Most visited departments`,description:OV.from===OV.to?OV.from:`${OV.from} to ${OV.to}`}),w.jsx(we,{children:Bars(deps.map(x=>x.visits),deps.map(x=>x.dept))})]}),"
        "w.jsxs(F,{children:[w.jsx(I,{icon:`grid`,title:`All departments`,description:`Click a department to see who visited it.`,"
        "actions:csvBtn(`Departments ${OV.from} to ${OV.to}`,[[`Department`,`Visits`,`Known people`,`Unknown people`,`Total minutes`,`Avg minutes per visit`,`Busiest hour`,`Inside now`],...deps.map(x=>[x.dept,x.visits,x.people,x.unknown,x.minutes,x.avg??``,hh(x.busiest),x.inside])])}),"
        "w.jsx(we,{children:Tbl([`Department`,`Visits`,`Known people`,`Unknown people`,`Total time`,`Avg per visit`,`Busiest hour`,`Inside now`],deps.map(x=>[x.dept,x.visits,x.people,x.unknown,hm(x.minutes),hm(x.avg),hh(x.busiest),x.inside]),k=>setDep(deps[k].dept_id))})]})]}))"
        # One department
        ":mode===`dept`?(!dep?msg(`Choose a department.`):!D?msg(`Loading…`):w.jsxs(w.Fragment,{children:["
        "tiles([[`Visits`,D.visits,`arrowRight`],[`Known people`,D.people_count],[`Unknown people`,D.unknown],[`Avg per visit`,hm(D.avg),`activity`],[`Busiest hour`,hh(D.busiest),`activity`],[`Inside now`,D.inside.length]]),"
        "w.jsxs(F,{children:[w.jsx(I,{icon:`activity`,title:`People coming in by hour`,description:`${D.dept} · ${D.from===D.to?D.from:`${D.from} to ${D.to}`}`}),w.jsx(we,{children:Hours(D.hours)})]}),"
        "w.jsxs(F,{children:[w.jsx(I,{icon:`users`,title:`Who visited ${D.dept}`,description:D.unknown?`Plus ${D.unknown} unknown ${D.unknown===1?`person`:`people`} (not recognised by face). Click a person for their report.`:`Click a person for their report.`,count:D.people.length,"
        "actions:csvBtn(`${D.dept} ${D.from} to ${D.to}`,[[`Person`,`Visits`,`Total minutes`,`First in`,`Last out`],...D.people.map(x=>[x.name,x.visits,x.minutes,tm(x.first_in),tm(x.last_out)]),[`Unknown people`,D.unknown,``,``,``]])}),"
        "w.jsx(we,{children:D.people.length?Tbl([`Person`,`Visits`,`Total time`,`First in`,`Last out`],D.people.map(x=>[x.name,x.visits,hm(x.minutes),tm(x.first_in),tm(x.last_out)]),k=>setWho(D.people[k].name)):msg(`No known people in this period.`)})]}),"
        "D.inside.length>0&&w.jsxs(F,{children:[w.jsx(I,{icon:`users`,title:`Inside now`,count:D.inside.length}),w.jsx(we,{children:msg(D.inside.join(`, `))})]})]}))"
        # One person
        ":(!R?msg(`Loading…`):!Rv.length?msg(`No department visits for ${who} in this period.`):w.jsxs(w.Fragment,{children:["
        "w.jsxs(F,{children:[w.jsx(I,{icon:`grid`,title:`Summary`,description:`${who} · ${R.from===R.to?R.from:`${R.from} to ${R.to}`}`,"
        "actions:csvBtn(`${who} ${R.from} to ${R.to}`,[[`Date`,`Department`,`In`,`Out`,`Minutes`,`How it ended`],...Rv.map(v=>[v.day,v.dept,tm(v.in),tm(v.out),v.minutes??``,v.how])])}),"
        "w.jsx(we,{children:w.jsx(`div`,{className:`grid gap-3`,style:{gridTemplateColumns:`repeat(auto-fit,minmax(220px,1fr))`},children:Rs.map(s=>w.jsxs(`div`,{className:`rounded-xl bg-subtle/50 p-4 ring-1 ring-line`,children:["
        "w.jsx(`p`,{className:`font-semibold`,children:s.dept}),w.jsx(`p`,{className:`num text-2xl font-bold`,children:hm(s.minutes)}),"
        "w.jsx(`p`,{className:`text-xs text-muted`,children:`${s.visits} visit${s.visits===1?``:`s`} · first in ${tm(s.first_in)} · last out ${tm(s.last_out)}`})]},s.dept))})})]}),"
        "days.map(dy=>w.jsxs(F,{children:[w.jsx(I,{icon:`users`,title:dy,count:Rv.filter(v=>v.day===dy).length}),w.jsx(we,{children:Tbl([`Department`,`In`,`Out`,`Time spent`,`How it ended`],Rv.filter(v=>v.day===dy).map(v=>[v.dept,tm(v.in),tm(v.out),hm(v.minutes),v.how]))})]},dy))]}))]})}"
        "function nn({cams:e,current:t,onPick:n,tx:i}){")
    js = one(js, "label:`AI ${t.name}`})]})]},t.key)", "label:`AI ${t.name}`})]}),w.jsx(NqCamDept,{cam:t})]},t.key)")
    js = one(js, "{href:`/camsel`,label:`camSelect`,hint:`camSelectHint`,icon:`camera`},",
                 "{href:`/camsel`,label:`camSelect`,hint:`camSelectHint`,icon:`camera`},"
                 "{href:`/depts`,label:`depts`,hint:`deptsHint`,icon:`grid`},{href:`/deptreport`,label:`deptReport`,hint:`deptReportHint`,icon:`file`},")
    # 19) camera video: do not draw the counting line over it (still counts; Edit line shows and changes it)
    js = one(js, "n&&e.count_lines.length>0&&w.jsx(`svg`,{viewBox:", "!1&&n&&e.count_lines.length>0&&w.jsx(`svg`,{viewBox:")
    # 18) sidebar: hide In / Out, People counter and Camera analysis (pages stay; the line editor lives under /counter)
    js = one(js, "{href:`/live`,label:`liveAnalysis`,hint:`liveAnalysisHint`,icon:`activity`},{href:`/counter`,label:`counter`,hint:`counterHint`,icon:`door`},", "")
    js = one(js, "t.startsWith(`/camsel`)?w.jsx(tn,{}):",
                 "t.startsWith(`/inout`)?w.jsx(NqInOut,{}):t.startsWith(`/deptreport`)?w.jsx(NqDeptReport,{}):t.startsWith(`/depts`)?w.jsx(NqDepts,{}):t.startsWith(`/camsel`)?w.jsx(tn,{}):")
    js = one(js, "b={en:{offlineBadge:", "b={en:{inOut:`In / Out`,inOutHint:`Two cameras: who comes in, who goes out`,depts:`Departments`,deptsHint:`Departments and their door cameras`,"
                 "deptReport:`Department report`,deptReportHint:`Where a person was, from when to when`,offlineBadge:")
    # 20) Camera selection People list: All / Known / Unknown (by name) instead of All / Seen / Came in; no Today / Yesterday
    js = one(js, "[f,m]=d(`/api/camview?cam=${n??``}&day=${s}&dir=${a}`,2e3)", "[f,m]=d(`/api/camview?cam=${n??``}&day=${s}&dir=all`,2e3)")
    js = one(js, "IN=h?.cameras?.find(e=>e.id===C?.id)?.live?.incoming??[],",
                 "IN=h?.cameras?.find(e=>e.id===C?.id)?.live?.incoming??[],FE=(f?.entries??[]).filter(x=>a===`all`||(a===`known`?!!x.name:!x.name)),")
    js = one(js, "options:[{value:`all`,label:e(`all`)},{value:`seen`,label:e(`seen`)},{value:`in`,label:e(`in`)}]",
                 "options:[{value:`all`,label:`All`},{value:`known`,label:`Known`},{value:`unknown`,label:`Unknown`}]")
    js = one(js, "w.jsx(me,{value:s===O?`t`:s===Tt(O,-1)?`y`:`x`,onChange:e=>e!==`x`&&c(e===`t`?O:Tt(O,-1)),options:[{value:`t`,label:e(`today`)},{value:`y`,label:e(`yesterday`)}]}),", "")
    js = one(js, "count:f?.entries.length,", "count:FE.length,")
    js = one(js, "w.jsx(we,{children:f?.entries.length?w.jsx(`div`,{className:`grid grid-cols-1 gap-3`,children:f.entries.map(",
                 "w.jsx(we,{children:FE.length?w.jsx(`div`,{className:`grid grid-cols-1 gap-3`,children:FE.map(")
    # 21) person cards: the photo badge just says "Seen" (Went out stays for an OUT camera)
    js = one(js, "w.jsx(`span`,{className:`h-2 w-2 rounded-full`,style:{background:e.dir===`in`?`#338ced`:e.dir===`out`?`#e76624`:`#a1a1aa`}}),i(e.dir)]",
                 "w.jsx(`span`,{className:`h-2 w-2 rounded-full`,style:{background:e.dir===`out`?`#e76624`:`#a1a1aa`}}),e.dir===`out`?i(`out`):`Seen`]")
    # 4) page header above the content below it, so open menus are not covered by the video
    js = one(js, "w.jsxs(`header`,{className:`fade-up-lg relative`,children:",
                 "w.jsxs(`header`,{className:`fade-up-lg relative`,style:{zIndex:30},children:")
    # 25) Edit NVR: Show / Hide the password (shows the saved one when the box is empty)
    js = one(js, "function nn({cams:e,current:t,onPick:n,tx:i}){",
             "function NqPw({cls,hub,value,set}){let[show,setShow]=r.useState(!1),[busy,setBusy]=r.useState(!1),"
             "tog=async()=>{if(!show&&hub&&!value){setBusy(!0);let x=await u(`GET`,`/api/manage/hubs/${hub}/password`);setBusy(!1);x.ok&&x.data?.password&&set(x.data.password)}setShow(!show)};"
             "return w.jsxs(`div`,{className:`flex items-center gap-2`,children:[w.jsx(`input`,{className:cls,style:{flex:1,minWidth:0},type:show?`text`:`password`,value,onChange:e=>set(e.target.value),autoComplete:`new-password`}),"
             "w.jsx(`button`,{type:`button`,className:`h-9 shrink-0 rounded-lg px-3 text-sm font-medium ring-1 ring-line hover:bg-subtle`,disabled:busy,onClick:tog,children:busy?`…`:show?`Hide`:`Show`})]})}"
             "function nn({cams:e,current:t,onPick:n,tx:i}){")
    js = one(js, "hint:o.id?e(`suPasswordKeep`):void 0,children:w.jsx(`input`,{className:x,type:`password`,value:o.form.password,onChange:e=>b(`password`,e.target.value),autoComplete:`new-password`})})",
             "hint:o.id?`Leave empty to keep the saved password. Show reveals it.`:void 0,children:w.jsx(NqPw,{cls:x,hub:o.id,value:o.form.password,set:v=>b(`password`,v)})})")
    # 26) up to 100 training photos per person: add up to 100 at once (was 5), limits and messages say 100 (was 40)
    js = one(js, "S(a.slice(0,40))", "S(a.slice(0,100))")
    for old, new in (("at most 40 per person`", "at most 100 per person`"),):
        assert js.count(old) >= 1, old
        js = js.replace(old, new)
    # 27) faces page: "This is..." starts on the suggested person (Looks like X); choosing only selects; Save saves
    js = one(js, "ee=r.useCallback(async()=>{let e=await fetch(`/api/staff/faces`)",
             "[nqSel,setNqSel]=r.useState({}),nqV=g=>nqSel[g.key]??((i??[]).find(s=>s.name===g.guess?.name)?.id??``),"
             "ee=r.useCallback(async()=>{let e=await fetch(`/api/staff/faces`)")
    js = one(js, "w.jsxs(`select`,{className:`field min-w-0 flex-1 !py-1.5 text-sm`,value:``,disabled:C===n.key,onChange:e=>e.target.value&&ne(n,e.target.value),",
             "w.jsxs(`select`,{className:`field min-w-0 flex-1 !py-1.5 text-sm`,value:nqV(n),disabled:C===n.key,onChange:e=>{let v=e.target.value;setNqSel(s=>({...s,[n.key]:v}))},")
    js = one(js, "w.jsx(`option`,{value:`hide`,children:e(`fHide`)})]}),w.jsx(j,{variant:`outline`,size:`sm`,icon:`trash`,onClick:()=>ae(n),",
             "w.jsx(`option`,{value:`hide`,children:e(`fHide`)})]}),"
             "w.jsx(j,{size:`sm`,icon:`check`,disabled:!nqV(n)||!!C,loading:C===n.key,onClick:()=>ne(n,nqV(n)),className:`shrink-0`,children:`Save`}),"
             "w.jsx(j,{variant:`outline`,size:`sm`,icon:`trash`,onClick:()=>ae(n),")
    # 28) Staff: click a face photo to see it big (click anywhere or Esc closes); label says up to 100
    js = one(js, "function NqPw({cls,hub,value,set}){",
             "function nqZoom(src){let o=document.createElement(`div`);o.style.cssText=`position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;cursor:zoom-out;padding:24px`;"
             "let im=document.createElement(`img`);im.src=src;im.style.cssText=`max-width:92vw;max-height:92vh;min-width:min(420px,92vw);object-fit:contain;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.6);background:#222`;o.appendChild(im);"
             "let k=e=>{e.key===`Escape`&&c()},c=()=>{o.remove();window.removeEventListener(`keydown`,k)};o.onclick=c;window.addEventListener(`keydown`,k);document.body.appendChild(o)}"
             "function NqPw({cls,hub,value,set}){")
    js = one(js, "w.jsx(`img`,{src:s(`/staff/${n}`),alt:``,className:`h-14 w-14 rounded-lg object-cover ring-1 ring-line`})",
             "w.jsx(`img`,{src:s(`/staff/${n}`),alt:``,title:`Click to see it big`,onClick:()=>nqZoom(s(`/staff/${n}`)),className:`h-14 w-14 cursor-zoom-in rounded-lg object-cover ring-1 ring-line hover:ring-2 hover:ring-accent`})")
    js = one(js, "d.map((t,n)=>w.jsxs(`span`,{className:`relative`,children:[w.jsx(`img`,{src:t,alt:``,className:`h-16 w-16 rounded-lg object-cover ring-1 ring-line`})",
             "d.map((t,n)=>w.jsxs(`span`,{className:`relative`,children:[w.jsx(`img`,{src:t,alt:``,title:`Click to see it big`,onClick:()=>nqZoom(t),className:`h-16 w-16 cursor-zoom-in rounded-lg object-cover ring-1 ring-line hover:ring-2 hover:ring-accent`})")
    js = one(js, "w.jsx(`img`,{src:s(`/staff/${n.photos[0]}`),alt:n.name,className:`h-12 w-12 rounded-full object-cover ring-1 ring-line`})",
             "w.jsx(`img`,{src:s(`/staff/${n.photos[0]}`),alt:n.name,title:`Click to see it big`,onClick:()=>nqZoom(s(`/staff/${n.photos[0]}`)),className:`h-12 w-12 cursor-zoom-in rounded-full object-cover ring-1 ring-line`})")
    js = one(js, "sPhotos:`Face photos (1–5, clear front view)`", "sPhotos:`Face photos (1–5, clear front view). Up to 100 in total: add more from the camera faces below.`")
    # 29) camera card: name and channel on one row ("Conference · Channel 7")
    js = one(js, "w.jsxs(`div`,{className:`min-w-0 flex-1`,children:[w.jsx(`p`,{className:`truncate text-sm font-bold`,children:t.name}),w.jsx(`p`,{className:`truncate text-xs text-muted`,children:t.ai_on&&!t.ai?e(`aiStarting`):t.hint})]})",
             "w.jsx(`div`,{className:`min-w-0 flex-1`,children:w.jsxs(`p`,{className:`truncate text-sm font-bold`,title:[t.name,t.hint].filter(Boolean).join(` · `),children:[t.name,"
             "(h=>h?w.jsx(`span`,{className:`text-xs font-normal text-muted`,children:` · ${h}`}):null)(t.ai_on&&!t.ai?e(`aiStarting`):t.hint)]})})")
    # zoom-in cursor as an inline style (the app's stylesheet has no cursor-zoom-in class)
    js = js.replace("title:`Click to see it big`,", "title:`Click to see it big`,style:{cursor:`zoom-in`},")
    # 30) rename "Camera selection" to "Camera view" (menu and page title)
    js = one(js, "camSelect:`Camera selection`", "camSelect:`Camera view`")
    js = one(js, "title:`Camera selection`", "title:`Camera view`")
    # 31) tagline: Visual Intelligence (was AI video analytics)
    js = one(js, "brandSub:`AI video analytics`", "brandSub:`Visual Intelligence`")
    js = one(js, "signInSub:`AI video analytics · sign in to your dashboard`", "signInSub:`Visual Intelligence · sign in to your dashboard`")
    # 33) shown name NetraIQ WorkPass: page title, sidebar logo text, PIN lock screen
    js = one(js, "try{let e=localStorage.getItem(x);document.documentElement.dataset.theme=",
             "document.title=`NetraIQ WorkPass`;try{let e=localStorage.getItem(x);document.documentElement.dataset.theme=")
    js = one(js, "className:`block text-[15px] font-extrabold tracking-tight`,children:`NetraIQ Offline`}",
             "className:`block text-[15px] font-extrabold tracking-tight`,children:`NetraIQ WorkPass`}")
    js = one(js, "w.jsx(`h1`,{className:`text-lg font-bold`,children:`NetraIQ Offline`})", "w.jsx(`h1`,{className:`text-lg font-bold`,children:`NetraIQ WorkPass`})")
    js = one(js, "lkEnter:`Enter the PIN to open NetraIQ Offline.`", "lkEnter:`Enter the PIN to open NetraIQ WorkPass.`")
    # 36) Device health: temperature as a coloured bar like Processor and Memory (amber from 65, red from 85 C)
    js = one(js, "a.temp_c!=null&&w.jsx(`p`,{className:`text-[11px] text-muted`,children:`Temperature ${a.temp_c} °C`})",
             "a.temp_c!=null&&bar(`Temperature`,a.temp_c,`${a.temp_c} °C`)")
    # 37) Setup: camera stream for AI (main / sub) and the folder where person photos are saved
    js = one(js, "w.jsx(`option`,{value:`full`,children:e(`stFull`)})]})})]}),",
             "w.jsx(`option`,{value:`full`,children:e(`stFull`)})]})})]}),"
             "w.jsxs(`div`,{className:`grid gap-4 sm:grid-cols-2`,children:["
             "w.jsx(L,{label:`Camera stream for AI`,hint:(h.stream??`main`)===`sub`?`Sub-stream: lighter, for a slow network or a busy computer.`:`Main stream: full detail, best for faces and counting (default).`,"
             "children:w.jsxs(`select`,{className:x,value:h.stream??`main`,onChange:e=>g({...h,stream:e.target.value}),children:["
             "w.jsx(`option`,{value:`main`,children:`Main stream (best detail)`}),w.jsx(`option`,{value:`sub`,children:`Sub-stream (lighter)`})]})}),"
             "w.jsx(L,{label:`Person photos are saved in`,hint:`Staff photos (staff), face pictures from the cameras (faces) and entry pictures (crossings).`,"
             "children:w.jsxs(`div`,{className:`flex gap-2`,children:[w.jsx(`input`,{className:x,readOnly:!0,value:h.photos_dir??``,title:h.photos_dir??``,onFocus:e=>e.target.select()}),"
             "w.jsx(j,{size:`sm`,variant:`ghost`,onClick:()=>u(`POST`,`/api/open-photos`),children:`Open`})]})})]}),")
    js = one(js, "onClick:()=>re({max_ai:h.max_ai,ai_level:h.ai_level,office:h.office,retention_days:h.retention_days})",
             "onClick:()=>re({max_ai:h.max_ai,ai_level:h.ai_level,office:h.office,retention_days:h.retention_days,stream:h.stream??`main`})")
    # 38) Camera view of the OUT camera: "Came out" count and "Last exit" (who went out last) instead of came in
    js = one(js, "w.jsx(on,{label:e(`cameIn`),value:(f?.totals.in??0)+(s===O?IN.length:0),icon:`arrowRight`,tone:`#257de0`}),"
                 "w.jsx(NqLast,{cam:C,tx:e,onBig:y,staff:g,onChanged:e=>{m(),e&&S()},incoming:IN})",
                 "C?.door===`out`?w.jsx(on,{label:`Came out`,value:f?.totals.out??0,icon:`arrowRight`,tone:`#f59e0b`}):"
                 "w.jsx(on,{label:e(`cameIn`),value:(f?.totals.in??0)+(s===O?IN.length:0),icon:`arrowRight`,tone:`#257de0`}),"
                 "w.jsx(NqLast,{cam:C,tx:e,onBig:y,staff:g,onChanged:e=>{m(),e&&S()},incoming:C?.door===`out`?[]:IN,dir:C?.door===`out`?`out`:`in`},(C?.id??``)+(C?.door??``))")
    # 39) department report page: going out by hour in orange beside coming in
    js = one(js, "Hours=hs=>{let mx=Math.max(1,...hs);return w.jsxs(`div`,{children:[w.jsx(`div`,{className:`flex items-end gap-1`,style:{height:`120px`},children:hs.map((v,h)=>",
             "Hours=(hs,ho)=>{let mx=Math.max(1,...hs,...(ho??[]));return w.jsxs(`div`,{children:[ho?w.jsxs(`div`,{className:`flex gap-4 text-xs text-muted`,style:{marginBottom:`8px`},children:["
             "w.jsxs(`span`,{className:`inline-flex items-center gap-1.5`,children:[w.jsx(`span`,{style:{width:`10px`,height:`10px`,borderRadius:`2px`,background:`#7c3aed`}}),`Coming in`]}),"
             "w.jsxs(`span`,{className:`inline-flex items-center gap-1.5`,children:[w.jsx(`span`,{style:{width:`10px`,height:`10px`,borderRadius:`2px`,background:`#f97316`}}),`Going out`]})]}):null,"
             "w.jsx(`div`,{className:`flex items-end gap-1`,style:{height:`120px`},children:hs.map((v,h)=>ho?w.jsxs(`div`,{style:{flex:1,display:`flex`,alignItems:`flex-end`,gap:`1px`,height:`100%`},children:["
             "w.jsx(`div`,{title:`${hh(h)}: ${v} came in`,style:{flex:1,height:`${v/mx*100}%`,minHeight:v?`3px`:`0`,background:`#7c3aed`,borderRadius:`3px 3px 0 0`}}),"
             "w.jsx(`div`,{title:`${hh(h)}: ${ho[h]} went out`,style:{flex:1,height:`${ho[h]/mx*100}%`,minHeight:ho[h]?`3px`:`0`,background:`#f97316`,borderRadius:`3px 3px 0 0`}})]},h):")
    js = one(js, "title:`People coming in by hour`", "title:`People coming in and going out by hour`")
    js = one(js, "Hours(D.hours)", "Hours(D.hours,D.hours_out??Array(24).fill(0))")
    # 40) People list: "Yes, correct (don't train)" confirms the name without adding photos to training
    js = one(js, "w.jsx(j,{size:`sm`,variant:`secondary`,icon:`check`,loading:S,onClick:A,children:i(`same`)}),",
             "w.jsx(j,{size:`sm`,variant:`secondary`,icon:`check`,loading:S,onClick:A,children:i(`same`)}),"
             "w.jsx(j,{size:`sm`,variant:`ghost`,icon:`checkCircle`,onClick:async()=>{let sid=n.find(t=>t.name===e.name)?.id;if(!sid){c(`error`,`${e.name} is not in Staff any more`);return}let t=await u(`POST`,`/api/counter/confirm`,{id:e.id,staff_id:sid,faces:(e.faces.length?SE:[]).map(k=>e.faces[k]).filter(Boolean)});"
             "t.ok?(c(`success`,`Confirmed: ${e.name}. The AI will now recognise them more surely (no training photo added).`),o(!1)):c(`error`,t.data.error??`Error`)},children:`Yes, correct (don't train)`}),")
    # 42) People list: '+ New person / someone else' on every entry with a photo, even when the AI already named it
    #     or it was confirmed (before, the New person choice showed only on Unknown entries)
    js = one(js, "re=T&&(!e.name||l)&&e.checked!==`named`", "re=T&&(!e.name||l)")
    js = one(js, "!T&&w.jsx(`p`,{className:`text-xs text-muted`,children:i(`noTrain`)}),",
             "!T&&w.jsx(`p`,{className:`text-xs text-muted`,children:i(`noTrain`)}),"
             "T&&!re&&w.jsx(`div`,{className:`pt-1`,children:w.jsx(j,{size:`sm`,variant:`ghost`,icon:`plus`,onClick:()=>{p(``);d(!0)},children:`Someone else / + New person`})}),")
    # 43) Camera grid page: In + Out cameras of every department, latest came in / came out, known people, People list
    js = one(js, "function nn({cams:e,current:t,onPick:n,tx:i}){", GRID_UI + "function nn({cams:e,current:t,onPick:n,tx:i}){")
    js = one(js, "t.startsWith(`/inout`)?w.jsx(NqInOut,{}):", "t.startsWith(`/camgrid`)?w.jsx(NqGrid,{}):t.startsWith(`/inout`)?w.jsx(NqInOut,{}):")
    js = one(js, "{href:`/depts`,label:`depts`,hint:`deptsHint`,icon:`grid`},",
                 "{href:`/camgrid`,label:`camGrid`,hint:`camGridHint`,icon:`layers`},{href:`/depts`,label:`depts`,hint:`deptsHint`,icon:`grid`},")
    js = one(js, "b={en:{inOut:`In / Out`,", "b={en:{camGrid:`Camera grid`,camGridHint:`In and Out cameras by department`,inOut:`In / Out`,")
    #     many cameras at once: fewer pictures per second each (slow = ms between pictures)
    js = one(js, "function rn({cam:e,tx:t,nonce:N}){", "function rn({cam:e,tx:t,nonce:N,slow:SL}){")
    js = one(js, "w.jsx(ue,{src:s(`/ai/${e.id}/video`),alt:e.name,nonce:N,", "w.jsx(ue,{src:s(`/ai/${e.id}/video`),alt:e.name,nonce:N,slow:SL,")
    js = one(js, "function NqPoll({src:e,alt:t,className:n,nonce:N}){", "function NqPoll({src:e,alt:t,className:n,nonce:N,slow:SL}){")
    js = one(js, "Math.max(30,110-(Date.now()-t0))", "Math.max(30,(SL||110)-(Date.now()-t0))")
    js = one(js, "clearTimeout(T);clearTimeout(W)}},[e,N]);", "clearTimeout(T);clearTimeout(W)}},[e,N,SL]);")
    # 44) "See detail report" on Camera view (and Camera grid): opens the report on that camera's department
    js = one(js, "w.jsx(j,{variant:`outline`,icon:`refresh`,onClick:()=>{sRK(e=>e+1),m()},children:e(`refresh`)}),",
                 "w.jsxs(`div`,{className:`flex flex-wrap items-center justify-end gap-2`,children:[w.jsx(NqRepBtn,{cam:C.id}),"
                 "w.jsx(j,{variant:`outline`,icon:`refresh`,onClick:()=>{sRK(e=>e+1),m()},children:e(`refresh`)})]}),")
    js = one(js, "[dep,setDep]=r.useState(``),[who,setWho]=r.useState(``),mode=",
                 "[dep,setDep]=r.useState(()=>new URLSearchParams(location.hash.split(`?`)[1]??``).get(`dept`)??``),[who,setWho]=r.useState(``),mode=")
    # 45) cards and badges say "Came in" / "Came out" ("Seen" only for people who did not cross the line)
    js = one(js, "e.dir===`out`?i(`out`):`Seen`]", "e.dir===`out`?`Came out`:e.dir===`in`?`Came in`:`Seen`]")
    js = one(js, "style:{background:e.dir===`out`?`#e76624`:`#a1a1aa`}", "style:{background:e.dir===`out`?`#f59e0b`:e.dir===`in`?`#338ced`:`#a1a1aa`}")
    js = one(js, "children:DR===`out`?`Last exit`:t(`lastEntry`)", "children:DR===`out`?`Latest came out`:`Latest came in`")
    js = one(js, "DR===`out`?`Nobody went out yet today`:", "DR===`out`?`Nobody came out yet today`:")
    #     the badge fits the small picture; both videos on Camera grid are the same height (cameras are 16:9)
    js = one(js, "font-semibold text-white`,children:[w.jsx(`span`,{className:`h-2 w-2 rounded-full`,style:{background:e.dir===`out`?",
                 "font-semibold text-white`,style:{whiteSpace:`nowrap`,left:`4px`,top:`4px`,padding:`1px 5px`,fontSize:`10px`,gap:`3px`},children:[w.jsx(`span`,{className:`h-2 w-2 rounded-full`,style:{background:e.dir===`out`?")
    js = one(js, "aspectRatio:`${c} / ${l}`", "aspectRatio:SL!==void 0?`16 / 9`:`${c} / ${l}`")
    # 46) sidebar Device health: graphics card use, and where each camera's AI runs (GPU / CPU)
    js = one(js, "bar(`Memory`,mp,", "a.gpu_pct!=null&&bar(`Graphics card`,a.gpu_pct,`${a.gpu_pct}%`),bar(`Memory`,mp,")
    js = one(js, "`starting`:`${c.fps} fps`})]},c.id))", "`starting`:`${c.dev?c.dev+` · `:``}${c.fps} fps`})]},c.id))")
    # 47) Staff, Seen by the cameras: "+ New person" tile after the photos opens a small form in the same card
    js = one(js, "function rt(){let{t:e,lang:t}=E(),",
             "function NqNewP({faces:F0,onDone:od,onClose:oc}){let t=fe(),[n,sn]=r.useState(``),[ro,sr]=r.useState(``),[ok,so]=r.useState(!1),[b,sb]=r.useState(!1),B0=r.useRef(!1),"
             "save=async()=>{if(B0.current)return;if(!F0.length)return t(`info`,`Tick at least one photo`);if(!n.trim())return t(`info`,`Type the name of this person`);"
             "if(!ok)return t(`info`,`Tick that this person agreed`);B0.current=!0;sb(!0);let x=await u(`POST`,`/api/staff`,{name:n.trim(),role:ro.trim(),consent:!0,photos:[],faces:F0.slice(0,100)});B0.current=!1;sb(!1);"
             "x.ok?(t(`success`,`New person added`,n.trim()),oc(),od()):t(`error`,x.data.error??`Error`)};"
             "return w.jsxs(`div`,{className:`rounded-xl bg-subtle/60 p-3 ring-1 ring-line`,style:{display:`grid`,gap:`10px`},onKeyDown:x=>{x.key===`Escape`?oc():x.key===`Enter`&&x.target.type===`text`&&save()},children:["
             "w.jsx(`p`,{className:`text-sm font-semibold`,children:`Add as a new person with ${F0.length} photo${F0.length===1?``:`s`}`}),"
             "w.jsxs(`div`,{style:{display:`grid`,gap:`8px`,gridTemplateColumns:`repeat(auto-fit,minmax(150px,1fr))`},children:["
             "w.jsx(`input`,{type:`text`,className:`field h-9 w-full text-sm`,placeholder:`Name`,value:n,maxLength:80,autoFocus:!0,onChange:x=>sn(x.target.value)}),"
             "w.jsx(`input`,{type:`text`,className:`field h-9 w-full text-sm`,placeholder:`Role or team (optional)`,value:ro,maxLength:80,onChange:x=>sr(x.target.value)})]}),"
             "w.jsxs(`label`,{className:`flex items-start gap-2 text-xs text-muted`,children:[w.jsx(`input`,{type:`checkbox`,checked:ok,onChange:x=>so(x.target.checked)}),St.en.consent]}),"
             "w.jsxs(`div`,{className:`flex items-center gap-2`,children:[w.jsx(j,{size:`sm`,icon:`check`,loading:b,onClick:save,children:`Save new person`}),w.jsx(j,{size:`sm`,variant:`ghost`,onClick:oc,children:`Cancel`})]})]})}"
             "function rt(){let{t:e,lang:t}=E(),[NP,sNP]=r.useState(null),")
    js = one(js, "children:w.jsx(O,{name:`trash`,size:12})})]},t.path)})}),w.jsxs(`div`,{className:`flex items-center gap-2`,children:[",
             "children:w.jsx(O,{name:`trash`,size:12})})]},t.path)}).concat(w.jsxs(`button`,{type:`button`,disabled:!!C,onClick:()=>sNP(k=>k===n.key?null:n.key),\"aria-expanded\":NP===n.key,"
             "className:`grid aspect-square w-full place-items-center rounded-lg border border-dashed border-line-strong text-muted transition hover:text-fg`,style:{alignContent:`center`,gap:`4px`,fontSize:`11px`,fontWeight:600,lineHeight:1.2},"
             "children:[w.jsx(O,{name:`plus`,size:18}),`New person`]},`nq-new`))}),NP===n.key&&w.jsx(NqNewP,{faces:te(n),onClose:()=>sNP(null),onDone:()=>{A(),ee()}}),w.jsxs(`div`,{className:`flex items-center gap-2`,children:[")
    # 48) Camera grid: small "Latest came in / came out" cards
    js = one(js, "onChanged:o,incoming:L,dir:DR}){", "onChanged:o,incoming:L,dir:DR,small:SM}){")
    js = one(js, "className:`card nq-card p-4`", "className:`card nq-card p-4 ${SM?`nq-small`:``}`")
    js = one(js, ".nq-live>div:last-child{flex:1 1 0}}`", ".nq-live>div:last-child{flex:1 1 0}}"
             ".nq-small{padding:10px 12px!important}.nq-small>div:nth-child(2)>span{width:24px!important;height:24px!important;border-radius:7px}"
             ".nq-small>div:nth-child(2)>span svg{width:13px;height:13px}.nq-small>div:nth-child(2){gap:8px}"
             ".nq-small .nq-last,.nq-small .nq-live{margin-top:8px!important}.nq-small .nq-last>div,.nq-small .nq-live{flex-direction:row!important;align-items:flex-start!important;gap:10px}"
             ".nq-small .nq-last>div>button:first-child{width:92px!important;height:92px!important;flex-shrink:0}"
             ".nq-small .nq-live>div:first-child{width:92px!important;height:92px!important;flex-shrink:0}"
             ".nq-small .nq-last>div>div{flex:1 1 0!important;row-gap:5px!important;padding:0!important}"
             ".nq-small .nq-last p.mb-1{display:none}.nq-small .nq-last .h-12{width:32px!important;height:32px!important}"
             ".nq-small .nq-last .bg-panel{border:0;padding:0;background:none;gap:6px}.nq-small .nq-last .w-64{width:auto!important;flex:1 1 130px;min-width:0;height:30px;padding-top:0;padding-bottom:0;font-size:12px}`")
    js = one(js, "incoming:inc,dir:c.door})]},c.id)}", "incoming:inc,dir:c.door,small:!0})]},c.id)}")
    # 49) Camera view hidden from the sidebar for now (the page still works at #/camsel; drop this edit to show it again);
    #     the line editor opened from Camera grid has a way back
    js = one(js, "{href:`/camsel`,label:`camSelect`,hint:`camSelectHint`,icon:`camera`},", "")
    js = one(js, "actions:w.jsx(me,{value:t,onChange:e=>p(e===`lines`?`/counter/lines`:`/counter`),",
                 "actions:location.hash.includes(`from=grid`)?w.jsx(j,{variant:`outline`,icon:`layers`,onClick:()=>p(`/camgrid`),children:`Back to Camera grid`}):w.jsx(me,{value:t,onChange:e=>p(e===`lines`?`/counter/lines`:`/counter`),")
    # 50) clicking an entry's photo opens that same photo, large (it used to open the whole camera scene, which is still
    #     saved and is used only when there is no photo of the person); small photos are enlarged to fill the screen
    js = one(js, "onClick:()=>e.frame?a(s(`/crossings/${e.frame}`)):ne&&a(ne),title:i(`view`)",
                 "onClick:()=>ne?a(ne):e.frame&&a(s(`/crossings/${e.frame}`)),title:i(`view`)")
    big = "w.jsx(`img`,{src:v,alt:``,className:`max-h-full max-w-full rounded-xl`})"
    assert js.count(big) == 3, js.count(big)
    js = js.replace(big, "w.jsx(`img`,{src:v,alt:``,className:`rounded-xl`,style:{height:`86vh`,maxWidth:`92vw`,objectFit:`contain`}})")
    # 51) clicking a photo opens the whole camera picture of the moment that very photo was taken (<face>_f.jpg next to a
    #     face photo, ..._w.jpg next to a person photo). Older entries have none: they open the photo itself, larger.
    js = one(js, "onClick:()=>ne?a(ne):e.frame&&a(s(`/crossings/${e.frame}`)),title:i(`view`)",
                 "onClick:()=>{let sc=e.faces[b]?s(`/faces/${e.faces[b].replace(/\\.jpg$/,`_f.jpg`)}`):/_w\\.jpg$/.test(e.frame??``)?s(`/crossings/${e.frame}`):null,"
                 "bk=ne??(e.frame?s(`/crossings/${e.frame}`):null);if(!sc)return bk&&a(bk);let im=new Image;im.onload=()=>a(sc);im.onerror=()=>bk&&a(bk);im.src=sc},title:i(`view`)")
    # 53) check lines in the line editor (red, beside the yellow line) and on the camera picture
    js = one(js, "function xt({l:e,W:t,H:n,n:r,tx:i,onGrab:a}){",
                 "function nqAddCheck(l,W,H){let o=Math.max(W,H)*.05,ax=l.a[0]*W,ay=l.a[1]*H,bx=l.b[0]*W,by=l.b[1]*H,q=Math.hypot(bx-ax,by-ay)||1,nx=(by-ay)/q*l.in,ny=-(bx-ax)/q*l.in,ck=l.checks??[],"
                 "at=k=>[[(ax+nx*o*k)/W,(ay+ny*o*k)/H],[(bx+nx*o*k)/W,(by+ny*o*k)/H]],ok=q=>q.every(z=>z.every(v=>v>=-.15&&v<=1.15)),cl=z=>z.map(v=>Math.min(1,Math.max(0,v))),"
                 "free=q=>!ck.some(c=>Math.hypot((c.a[0]+c.b[0]-q[0][0]-q[1][0])*W/2,(c.a[1]+c.b[1]-q[0][1]-q[1][1])*H/2)<o*.5),"
                 "room=g=>{let x=(ax+bx)/2,y=(ay+by)/2,k=0;for(;k<200&&x>=0&&x<=W&&y>=0&&y<=H;k++)x+=nx*g*o/4,y+=ny*g*o/4;return k},g=room(1)>=room(-1)?1:-1,ks=[g,2*g,3*g,4*g,-g,-2*g,-3*g,-4*g],k=ks.find(k=>ok(at(k))&&free(at(k)))??ks.find(k=>free(at(k)))??g,P=at(k);return{...l,checks:[...ck,{a:cl(P[0]),b:cl(P[1])}]}}"
                 "function NqChecks({l:e,W:t,H:n,onGrab:a}){let o=Math.max(t,n)/100;return(e.checks??[]).map((c,k)=>w.jsxs(`g`,{children:[w.jsx(`line`,{x1:c.a[0]*t,y1:c.a[1]*n,x2:c.b[0]*t,y2:c.b[1]*n,stroke:`#000`,strokeOpacity:.5,strokeWidth:1*o,strokeLinecap:`round`}),"
                 "w.jsx(`line`,{x1:c.a[0]*t,y1:c.a[1]*n,x2:c.b[0]*t,y2:c.b[1]*n,stroke:`#ef4444`,strokeWidth:.5*o,strokeLinecap:`round`}),"
                 "...(a?[`a`,`b`]:[]).map(z=>w.jsx(`circle`,{cx:c[z][0]*t,cy:c[z][1]*n,r:1.3*o,fill:`#ef4444`,stroke:`#000`,strokeWidth:.3*o,className:`cursor-grab`,onPointerDown:a({c:k,z})},z))]},`c${k}`))}"
                 "function xt({l:e,W:t,H:n,n:r,tx:i,onGrab:a}){")
    js = one(js, "return w.jsxs(`g`,{children:[w.jsx(`line`,{x1:s,y1:c,x2:l,y2:u,stroke:`#000`,strokeOpacity:.5,strokeWidth:1.1*o,strokeLinecap:`round`}),",
                 "return w.jsxs(`g`,{children:[w.jsx(NqChecks,{l:e,W:t,H:n,onGrab:a}),w.jsx(`line`,{x1:s,y1:c,x2:l,y2:u,stroke:`#000`,strokeOpacity:.5,strokeWidth:1.1*o,strokeLinecap:`round`}),")
    js = one(js, "ie(m.map((e,r)=>r===t.i?{...e,[t.end]:n}:e))",
                 "ie(m.map((e,r)=>r!==t.i?e:t.end.z?{...e,checks:e.checks.map((c,k)=>k===t.end.c?{...c,[t.end.z]:n}:c)}:{...e,[t.end]:n}))")
    js = one(js, "children:e(`swap`)}),w.jsx(j,{size:`sm`,variant:`ghost`,icon:`trash`,onClick:()=>ie(m.filter((e,t)=>t!==n)),children:e(`del`)})]},t.id))",
                 "children:e(`swap`)}),w.jsx(j,{size:`sm`,variant:`outline`,icon:`plus`,disabled:!D||(t.checks?.length??0)>=4,onClick:()=>ie(m.map((e,r)=>r===n?nqAddCheck(e,te,ne):e)),children:`Add check line`}),"
                 "t.checks?.length?w.jsx(j,{size:`sm`,variant:`outline`,icon:`x`,onClick:()=>ie(m.map((e,r)=>r===n?{...e,checks:e.checks.slice(0,-1)}:e)),children:`Remove check line`}):null,"
                 "w.jsx(j,{size:`sm`,variant:`ghost`,icon:`trash`,onClick:()=>ie(m.filter((e,t)=>t!==n)),children:e(`del`)}),"
                 "w.jsx(`p`,{className:`w-full text-xs text-muted`,children:t.checks?.length?`Counted only when a person crosses all ${t.checks.length+1} lines, the yellow one and the red ones. Turning back half way is not counted. Keep all lines where people are already visible before the first line and still visible after the last one.`:`Wrong In or Out counts? Add 2 or 3 check lines: a person then counts only after crossing all of them.`})]},t.id))")
    # 54) entries from before 51 (no scene of the photo's own moment): open the whole camera picture saved at the line, not
    #     a zoomed face; the photo itself only when that picture is gone too
    js = one(js, "bk=ne??(e.frame?s(`/crossings/${e.frame}`):null);if(!sc)return bk&&a(bk);let im=new Image;im.onload=()=>a(sc);im.onerror=()=>bk&&a(bk);im.src=sc}",
                 "go=l=>{if(!l.length)return ne&&a(ne);let im=new Image;im.onload=()=>a(l[0]);im.onerror=()=>go(l.slice(1));im.src=l[0]};"
                 "go([sc,e.frame?s(`/crossings/${e.frame}`):null].filter(Boolean))}")
    # 55) line editor: on an OUT camera the arrow is orange and points the way people leave (that is what it saves), with a
    #     note; a line drawn again keeps the direction of the one before it (it used to depend on which end was clicked first)
    js = one(js, "function xt({l:e,W:t,H:n,n:r,tx:i,onGrab:a}){let o=",
                 "function nqSide(l,a,b,W,H){if(!l)return 1;let n=(p,q)=>[-(q[1]-p[1])*H,(q[0]-p[0])*W],u=n(l.a,l.b),v=n(a,b);return(u[0]*v[0]+u[1]*v[1])*l.in>=0?1:-1}"
                 "function xt({l:e,W:t,H:n,n:r,tx:i,onGrab:a,door:nd}){let no=nd===`out`,nc=no?`#f97316`:`#22c55e`;no&&(e={...e,in:-e.in});let o=")
    js = one(js, "x2:v[0],y2:v[1],stroke:`#22c55e`,strokeWidth:.6*o,strokeLinecap:`round`}),w.jsx(`polygon`,{points:`${v[0]},${v[1]} ${b(1)} ${b(-1)}`,fill:`#22c55e`}),"
                 "x(g+m*10*o,_+h*10*o,i(`inside`),`#4ade80`),x(g-m*6*o,_-h*6*o,i(`outside`),`#fca5a5`),",
                 "x2:v[0],y2:v[1],stroke:nc,strokeWidth:.6*o,strokeLinecap:`round`}),w.jsx(`polygon`,{points:`${v[0]},${v[1]} ${b(1)} ${b(-1)}`,fill:nc}),"
                 "x(g+m*10*o,_+h*10*o,i(no?`outside`:`inside`),no?`#fdba74`:`#4ade80`),x(g-m*6*o,_-h*6*o,i(no?`inside`:`outside`),no?`#86efac`:`#fca5a5`),")
    js = one(js, "k=r.useRef(null),A=r.useRef(null);r.useEffect(()=>{c&&(O(null),y(null),_(!1),l(`/api/counter/lines/${c}`).then(e=>{e&&(h(e.lines),p({name:e.name,ai_on:e.ai_on,ai:e.ai}))}))},[c])",
                 "k=r.useRef(null),A=r.useRef(null),nqL=r.useRef(null);r.useEffect(()=>{c&&(nqL.current=null,O(null),y(null),_(!1),l(`/api/counter/lines/${c}`).then(e=>{e&&(nqL.current=e.lines[0]??null,h(e.lines),p({name:e.name,ai_on:e.ai_on,ai:e.ai,door:e.door}))}))},[c])")
    js = one(js, "name:e(`lineN`,{n:r}),a:v.a,b:n,in:1}", "name:e(`lineN`,{n:r}),a:v.a,b:n,in:nqSide(m[0]??nqL.current,v.a,n,te,ne)}")
    js = one(js, "w.jsx(xt,{l:t,W:te,H:ne,n:n+1,tx:e,onGrab:", "w.jsx(xt,{l:t,W:te,H:ne,n:n+1,tx:e,door:f?.door,onGrab:")
    js = one(js, "icon:`trash`,onClick:()=>ie(m.filter((e,t)=>t!==n)),children:e(`del`)}),", "icon:`trash`,onClick:()=>{nqL.current=t;ie(m.filter((e,t)=>t!==n))},children:e(`del`)}),")
    js = one(js, "title:e(`linesOf`,{n:f?.name??``}),description:e(`linesHelp`),",
                 "title:e(`linesOf`,{n:f?.name??``}),description:f?.door===`out`?`Click two points to draw a line across the door or passage, where people's feet are visible. The orange arrow points to the outside: people walking that way are counted as coming out.`:e(`linesHelp`),")
    js = one(js, "children:v.a?e(`clickB`):e(`clickA`)}),",
                 "children:v.a?e(`clickB`):e(`clickA`)}),!v&&m.length>0&&f?.door&&w.jsx(et,{tone:`info`,icon:`info`,children:f.door===`out`?"
                 "`This is an OUT camera. Only people who walk the way the orange arrow points are saved, as Came out. If people leave the other way, click ${e(`swap`)}, then ${e(`save`)}.`:"
                 "`This is an IN camera. Only people who walk the way the green arrow points are saved, as Came in. If people come in the other way, click ${e(`swap`)}, then ${e(`save`)}.`}),")
    # 56) sidebar: a camera without pictures says so (it kept showing the last speed, "9 fps", for hours)
    js = one(js, "children:c.error?`camera error`:c.fps==null?", "children:c.lost?`reconnecting…`:c.error?`camera error`:c.fps==null?")
    # 57) Camera grid: choose a day. A past day shows that day's counts, latest, known people and People list; live video
    #     and Edit line only today. The report button opens the same day.
    js = one(js, "[G,R]=d(`/api/camgrid?dept=${encodeURIComponent(sel)}`,3e3),",
                 "[day,setDay]=r.useState(``),td=wt(new Date),nqDl=x=>new Date(x+`T12:00:00`).toLocaleDateString(`en-GB`,{weekday:`short`,day:`numeric`,month:`short`,year:`numeric`}),"
                 "toDay=v=>setDay(v&&v<td?v:``),shift=n=>{let x=new Date((day||td)+`T12:00:00`);x.setDate(x.getDate()+n);toDay(wt(x))},"
                 "[G,R]=d(`/api/camgrid?dept=${encodeURIComponent(sel)}&day=${day}`,day?2e4:3e3),")
    js = one(js, "title:`Camera grid`,description:`The In and Out cameras of each department side by side, with who came in and who came out today.`",
                 "title:`Camera grid`,description:day?`Who came in and who came out on ${nqDl(day)}. Live video is shown only for today.${G?.day===day&&G.nodept?` ${G.nodept} ${G.nodept===1?`person`:`people`} that day had no department set, so they are not counted here.`:``}`:`The In and Out cameras of each department side by side, with who came in and who came out today.`")
    js = one(js, "w.jsxs(`div`,{style:{display:`flex`,alignItems:`center`,gap:`8px`,flexShrink:0},children:[w.jsxs(`select`,{className:`field h-10 text-sm`,style:{width:`180px`},value:cur,",
                 "w.jsxs(`div`,{style:{display:`flex`,flexWrap:`wrap`,alignItems:`center`,gap:`8px`,maxWidth:`100%`},children:["
                 "w.jsxs(`div`,{role:`group`,\"aria-label\":`Day`,style:{display:`flex`,alignItems:`center`,gap:`4px`},children:["
                 "w.jsx(`button`,{type:`button`,className:`field h-10 text-sm`,style:{width:`32px`,padding:0},title:`Previous day`,\"aria-label\":`Previous day`,onClick:()=>shift(-1),children:`‹`}),"
                 "w.jsx(`input`,{type:`date`,className:`field h-10 text-sm`,style:{width:`140px`},\"aria-label\":`Date`,value:day||td,max:td,onChange:x=>toDay(x.target.value)}),"
                 "w.jsx(`button`,{type:`button`,className:`field h-10 text-sm`,style:{width:`32px`,padding:0,opacity:day?1:.4},disabled:!day,title:`Next day`,\"aria-label\":`Next day`,onClick:()=>shift(1),children:`›`}),"
                 "day?w.jsx(j,{variant:`outline`,onClick:()=>setDay(``),children:`Today`}):null]}),"
                 "w.jsxs(`select`,{className:`field h-10 text-sm`,style:{width:`160px`},value:cur,")
    js = one(js, "children:`Refresh`}),w.jsx(NqRepBtn,{dept:cur})]})]}),!G?", "children:`Refresh`}),cur?w.jsx(NqRepBtn,{dept:cur,day}):null]})]}),!G||G.day!==(day||G.today)?")
    js = one(js, "slow:ncam>2?ncam*120:0,nonce:RK,single:!!cur})", "slow:ncam>2?ncam*120:0,nonce:RK,single:!!cur,day,dayName:day?nqDl(day):``})")
    js = one(js, "function NqRepBtn({cam:c,dept:dp}){", "function NqRepBtn({cam:c,dept:dp,day:dy}){")
    js = one(js, "onClick:()=>p(id?`/deptreport?dept=${encodeURIComponent(id)}`:`/deptreport`),", "onClick:()=>p(`/deptreport?dept=${encodeURIComponent(id||``)}${dy?`&day=${dy}`:``}`),")
    js = one(js, "[from,setFrom]=r.useState(today),[to,setTo]=r.useState(today),[dep,setDep]=r.useState(()=>new URLSearchParams(",
                 "nqD0=()=>{let x=new URLSearchParams(location.hash.split(`?`)[1]??``).get(`day`);return/^\\d{4}-\\d\\d-\\d\\d$/.test(x??``)&&x<today?x:today},[from,setFrom]=r.useState(nqD0),[to,setTo]=r.useState(nqD0),[dep,setDep]=r.useState(()=>new URLSearchParams(")
    js = one(js, "function NqGridDept({dep:D,live:h,staff:g,tx:tx,onBig:B,reload:R,slow:sl,nonce:NK,single:SG}){", "function NqGridDept({dep:D,live:h,staff:g,tx:tx,onBig:B,reload:R,slow:sl,nonce:NK,single:SG,day:dy,dayName:dn}){")
    js = one(js, "inc=isIn?L?.incoming??[]:[],", "inc=isIn&&!dy?L?.incoming??[]:[],")
    js = one(js, "children:c.name}),!c.ai&&w.jsx(`span`,{className:`text-xs text-warn`,children:c.ai_on?`AI is starting`:`AI is off: turn it on in All cameras`}),w.jsx(`span`,{style:{marginLeft:`auto`",
                 "children:c.name}),!dy&&!c.ai&&w.jsx(`span`,{className:`text-xs text-warn`,children:c.ai_on?`AI is starting`:`AI is off: turn it on in All cameras`}),!dy&&w.jsx(`span`,{style:{marginLeft:`auto`")
    js = one(js, "w.jsx(rn,{cam:c,tx:tx,slow:sl,nonce:NK}),!c.count_lines.length&&", "!dy&&w.jsx(rn,{cam:c,tx:tx,slow:sl,nonce:NK}),!dy&&!c.count_lines.length&&")
    js = one(js, "dir:c.door,small:!0})]},c.id)}", "dir:c.door,small:!0})]},c.id+c.door)}")
    js = one(js, "w.jsx(NqLast,{cam:c,tx:tx,onBig:B,staff:g,onChanged:R,incoming:inc,dir:c.door", "w.jsx(NqLast,{key:`last${dy}`,day:dy,last:c.last,cam:c,tx:tx,onBig:B,staff:g,onChanged:R,incoming:inc,dir:c.door")
    js = one(js, "w.jsx(NqRepBtn,{dept:D.id})", "w.jsx(NqRepBtn,{dept:D.id,day:dy})")
    js = one(js, "title:`Known people today`,", "title:dy?`Known people on ${dn}`:`Known people today`,")
    js = one(js, "w.jsx(NqGridTable,{people:D.people,", "w.jsx(NqGridTable,{day:dy,people:D.people,")
    js = one(js, "function NqGridTable({people:P,", "function NqGridTable({day:dy,people:P,")
    js = one(js, "children:`No known people yet today.`", "children:dy?`No known people on this day.`:`No known people yet today.`")
    js = one(js, "description:D.entries.length>=200?`The latest 200 who came in or out today, newest first.`:`Who came in and who came out today, newest first.`,",
                 "description:`${D.entries.length>=200?`The latest 200 who came in or out`:`Who came in and who came out`} ${dy?`on ${dn}`:`today`}, newest first.`,")
    js = one(js, "children:W||flt!==`all`?`Nothing to show for this choice today.`:`Nobody yet today.`", "children:W||flt!==`all`?`Nothing to show for this choice${dy?``:` today`}.`:dy?`Nobody came in or out on this day.`:`Nobody yet today.`")
    js = one(js, "function NqLast({cam:c,", "function NqLast({day:dy,last:PE,cam:c,")
    js = one(js, "dir:DR,small:SM}){let[q,R]=", "dir:DR,small:SM}){let[q0,R]=")
    js = one(js, ",e=q?.entries?.[0],P=r.useRef(null),li=(L??[])", ",q=dy?null:q0,e=dy?PE:q?.entries?.[0],P=r.useRef(null),li=(L??[])")
    js = one(js, "children:DR===`out`?`Nobody came out yet today`:t(`noEntryYet`)})]})}function NqInOut(", "children:dy?(DR===`out`?`Nobody came out on this day`:`Nobody came in on this day`):DR===`out`?`Nobody came out yet today`:t(`noEntryYet`)})]})}function NqInOut(")
    js = one(js, "d(`/api/camview?cam=${c.id}&day=${wt(new Date)}&dir=${DR??`in`}`,2e3)", "d(`/api/camview?cam=${c.id}&day=${dy||wt(new Date)}&dir=${DR??`in`}`,dy?2e4:2e3)")
    # 58) Department report over more than one day: the graph shows the totals of each date, the people list the totals of
    #     each person with the average first in, last out and time per day (also in the CSV and the summary of one person)
    js = one(js, "tiles=items=>w.jsx(`div`,{className:`grid gap-3`,style:{gridTemplateColumns:`repeat(auto-fit,minmax(180px,1fr))`},",
                 "Days=L=>{let mx=Math.max(1,...L.map(x=>Math.max(x.in,x.out))),few=L.length<=16,sum=k=>L.reduce((a,x)=>a+x[k],0),dt=(x,o)=>new Date(x+`T12:00:00`).toLocaleDateString(`en-GB`,o),"
                 "key=(c,t)=>w.jsxs(`span`,{className:`inline-flex items-center gap-1.5`,children:[w.jsx(`span`,{style:{width:`10px`,height:`10px`,borderRadius:`2px`,background:c}}),t]}),"
                 "bar=(v,c)=>w.jsxs(`div`,{style:{flex:`0 1 28px`,minWidth:0,height:`100%`,display:`flex`,flexDirection:`column`,justifyContent:`flex-end`,alignItems:`center`},children:[few&&v?w.jsx(`span`,{className:`num text-xs font-semibold`,children:v}):null,w.jsx(`div`,{style:{width:`100%`,height:`${v/mx*130}px`,minHeight:v?`3px`:0,background:c,borderRadius:`4px 4px 0 0`}})]});"
                 "return w.jsxs(`div`,{children:[w.jsxs(`div`,{className:`flex gap-4 text-xs text-muted`,style:{marginBottom:`8px`},children:[key(`#7c3aed`,`Coming in: ${sum(`in`)}`),key(`#f97316`,`Going out: ${sum(`out`)}`)]}),"
                 "w.jsx(`div`,{style:{overflowX:`auto`},children:w.jsx(`div`,{style:{display:`flex`,gap:few?`8px`:`4px`},children:L.map((x,k)=>w.jsxs(`div`,{title:`${dt(x.day,{weekday:`short`,day:`numeric`,month:`short`,year:`numeric`})}: ${x.in} came in, ${x.out} went out`,style:{flex:1,minWidth:few?`48px`:`26px`},children:["
                 "w.jsxs(`div`,{className:`border-b border-line`,style:{height:`150px`,display:`flex`,justifyContent:`center`,alignItems:`flex-end`,gap:`2px`},children:[bar(x.in,`#7c3aed`),bar(x.out,`#f97316`)]}),"
                 "w.jsxs(`div`,{className:`text-xs text-muted`,style:{textAlign:`center`,marginTop:`4px`,whiteSpace:`nowrap`},children:[w.jsx(`div`,{children:few?dt(x.day,{weekday:`short`}):Number(x.day.slice(8))}),w.jsx(`div`,{children:few?dt(x.day,{day:`numeric`,month:`short`}):!k||x.day.endsWith(`-01`)?dt(x.day,{month:`short`}):`\\xA0`})]})]},x.day))})})]})},"
                 "nqOf=(v,n,all)=>v==null?`–`:n<all?w.jsxs(`span`,{children:[v,w.jsx(`span`,{className:`text-xs text-muted`,children:` (${n} of ${all} days)`})]}):v,"
                 "tiles=items=>w.jsx(`div`,{className:`grid gap-3`,style:{gridTemplateColumns:`repeat(auto-fit,minmax(180px,1fr))`},")
    js = one(js, "title:`People coming in and going out by hour`,", "title:D.by_day?`People coming in and going out by date`:`People coming in and going out by hour`,")
    js = one(js, "children:Hours(D.hours,D.hours_out??Array(24).fill(0))", "children:D.by_day?(D.by_day.some(x=>x.in||x.out)?Days(D.by_day):msg(`Nobody came in or went out in this period.`)):Hours(D.hours,D.hours_out??Array(24).fill(0))")
    js = one(js, "(not recognised by face). Click a person for their report.`:`Click a person for their report.`,",
                 "(not recognised by face). Click a person for their report.${D.by_day?nqAvgNote:``}`:`Click a person for their report.${D.by_day?nqAvgNote:``}`,")
    js = one(js, "nqOf=(v,n,all)=>", "nqAvgNote=` Averages are taken over each day’s first in and last out. “–” means the person was not recognised at that door.`,nqOf=(v,n,all)=>")
    js = one(js, "[[`Person`,`Visits`,`Total minutes`,`First in`,`Last out`],...D.people.map(x=>[x.name,x.visits,x.minutes,tm(x.first_in),tm(x.last_out)]),[`Unknown people`,D.unknown,``,``,``]]",
                 "D.by_day?[[`Person`,`Days came`,`Total visits`,`Total minutes`,`Avg minutes per day`,`Avg first in`,`Avg last out`,`Days with last out`],...D.people.map(x=>[x.name,x.avg.days,x.visits,x.avg.min_days?x.minutes:``,x.avg.min??``,x.avg.in??``,x.avg.out??``,x.avg.out_days]),[`Unknown people`,``,D.unknown,``,``,``,``,``],[],[`Date`,`Came in`,`Went out`],...D.by_day.map(x=>[x.day,x.in,x.out])]"
                 ":[[`Person`,`Visits`,`Total minutes`,`First in`,`Last out`],...D.people.map(x=>[x.name,x.visits,x.minutes,tm(x.first_in),tm(x.last_out)]),[`Unknown people`,D.unknown,``,``,``]]")
    js = one(js, "D.people.length?Tbl([`Person`,`Visits`,`Total time`,`First in`,`Last out`],",
                 "D.people.length?D.by_day?Tbl([`Person`,`Days came`,`Total visits`,`Total time`,`Avg time per day`,`Avg first in`,`Avg last out`],D.people.map(({avg:a,...x})=>[x.name,a.days,x.visits,a.min_days?hm(x.minutes):`–`,nqOf(a.min==null?null:hm(a.min),a.min_days,a.days),nqOf(a.in,a.in_days,a.days),nqOf(a.out,a.out_days,a.days)]),k=>setWho(D.people[k].name)):Tbl([`Person`,`Visits`,`Total time`,`First in`,`Last out`],")
    js = one(js, "children:`${s.visits} visit${s.visits===1?``:`s`} · first in ${tm(s.first_in)} · last out ${tm(s.last_out)}`",
                 "children:R.from===R.to?`${s.visits} visit${s.visits===1?``:`s`} · first in ${tm(s.first_in)} · last out ${tm(s.last_out)}`:`${s.visits} visit${s.visits===1?``:`s`} on ${s.avg.days} day${s.avg.days===1?``:`s`} · avg first in ${s.avg.in??`–`} · avg last out ${s.avg.out??`–`} · avg per day ${hm(s.avg.min)}`")
    # 59) Department report: the people list scrolls inside its card (about 8 people at a time), the headings stay in view
    js = one(js, "Tbl=(heads,rows,onRow)=>w.jsx(`div`,{style:{overflowX:`auto`},", "Tbl=(heads,rows,onRow,mh)=>w.jsx(`div`,{style:mh?{maxHeight:mh,overflow:`auto`}:{overflowX:`auto`},")
    js = one(js, "children:heads.map(h=>w.jsx(`th`,{className:`font-medium`,style:cell,children:h},h))", "children:heads.map(h=>w.jsx(`th`,{className:mh?`font-medium bg-panel`:`font-medium`,style:mh?{...cell,position:`sticky`,top:0,zIndex:1}:cell,children:h},h))")
    js = one(js, "nqOf(a.out,a.out_days,a.days)]),k=>setWho(D.people[k].name))", "nqOf(a.out,a.out_days,a.days)]),k=>setWho(D.people[k].name),`340px`)")
    js = one(js, "D.people.map(x=>[x.name,x.visits,hm(x.minutes),tm(x.first_in),tm(x.last_out)]),k=>setWho(D.people[k].name))", "D.people.map(x=>[x.name,x.visits,hm(x.minutes),tm(x.first_in),tm(x.last_out)]),k=>setWho(D.people[k].name),`340px`)")
    js = one(js, "w.jsx(I,{icon:`users`,title:`Inside now`,count:D.inside.length}),w.jsx(we,{children:msg(D.inside.join(`, `))})",
                 "w.jsx(I,{icon:`users`,title:`Inside now`,description:`Known people who came in today and have not been seen going out. Click a person for their report.`,count:D.inside.length}),"
                 "w.jsx(we,{children:Tbl([`Person`,`Came in`,`Inside for`],D.inside_list.map(x=>[x.name,tm(x.in),hm(x.minutes)]),k=>setWho(D.inside_list[k].name),`340px`)})")
    return js


def patch_main(js):
    # background pictures from the NVR only for AI cameras (not every camera every 5 s)
    # pictures of cameras without AI: every 5 s while someone views them (page asks for /snap/), else once a minute
    js = one(js, 'if (p[0] === "snap" && /^[\\w-]{1,64}\\.jpg$/.test(p[1] ?? "")) {',
                 'if (p[0] === "snap" && /^[\\w-]{1,64}\\.jpg$/.test(p[1] ?? "")) {\n      engines.snapViewed = Date.now();')
    js = one(js, "if (Date.now() - s.t < (s.jpg ? 5e3 : 15e3) && s.t) return;",
                 "if (Date.now() - s.t < (s.jpg ? (Date.now() - (this.snapViewed ?? 0) < 3e4 ? 1e4 : 6e4) : 15e3) && s.t) return;")
    # the NVR answers ~1 snapshot at a time (~2 s each): 2 at once, 12 s allowed (was 3 at once, 8 s -> timeouts)
    js = one(js, "for (let i = 0; i < list.length; i += 3) await Promise.all(list.slice(i, i + 3).map((c) => this.snapOne(c)));",
                 "for (let i = 0; i < list.length; i += 2) await Promise.all(list.slice(i, i + 2).map((c) => this.snapOne(c)));")
    js = one(js, 'return cl.fetch(s.snapshot_url.replace("{password}", encodeURIComponent(s.password ?? "")), 8e3);',
                 'return cl.fetch(s.snapshot_url.replace("{password}", encodeURIComponent(s.password ?? "")), 12e3);')
    # People counter, "All cameras": came in only from the IN camera, went out only from the OUT camera (once set)
    js = one(js, '  return cam && cam !== "all" ? { sql: " and camera_id = ?", args: [cam] } : { sql: "", args: [] };',
             '  if (cam && cam !== "all") return { sql: " and camera_id = ?", args: [cam] };\n'
             '  const io = getSettings().inout;\n'
             '  if (io && io.dept) { nqDept(); return { sql: " and dept_id = ?", args: [io.dept] }; }\n'
             '  if (io && (io.in || io.out)) return { sql: " and ((dir = \'in\' and camera_id = ?) or (dir = \'out\' and camera_id = ?))", args: [io.in ?? "", io.out ?? ""] };\n'
             '  return { sql: "", args: [] };')
    # Departments: list / add / rename / delete, camera -> department + door, and the per-person visit report
    js = one(js, 'route("POST /api/identify", ({ body: b }) => {',
             'var nqDeptDb = null;\n'
             'function nqDept() {\n'
             '  if (nqDeptDb === db) return;\n'
             '  db.exec("create table if not exists departments (id text primary key, name text not null, created_at text not null default (datetime(\'now\')))");\n'
             '  try { db.exec("alter table crossings add column dept_id text"); } catch {}\n'
             '  db.exec("create table if not exists dept_doors (camera_id text not null, dept_id text not null, door text not null, from_at text not null, to_at text)");\n'
             '  db.exec("create view if not exists persons as select id as person_id, name, role, \'staff\' as type, created_at from staff");\n'
             '  db.exec("create view if not exists sightings as select c.id as sighting_id, c.camera_id, s.id as person_id, c.name as person_name, c.at as seen_at, c.dir, c.dept_id, c.photo from crossings c left join staff s on s.name = c.name");\n'
             '  nqDeptDb = db;\n'
             '  if (!db.prepare("select 1 from dept_doors limit 1").get())\n'
             '    for (const c of cams()) if (c.settings?.dept_id && (c.settings.door === "in" || c.settings.door === "out"))\n'
             '      db.prepare("insert into dept_doors (camera_id, dept_id, door, from_at) values (?, ?, ?, ?)").run(c.id, c.settings.dept_id, c.settings.door, nqNow());\n'
             '}\n'
             'function nqNow() { const d = new Date(Date.now() - (/* @__PURE__ */ new Date()).getTimezoneOffset() * 6e4); return d.toISOString().slice(0, 19).replace("T", " "); }\n'
             'route("GET /api/departments", () => {\n'
             '  nqDept();\n'
             '  const camsMap = {};\n'
             '  for (const c of cams()) if (c.settings?.dept_id) camsMap[c.id] = { dept_id: c.settings.dept_id, door: c.settings.door ?? null };\n'
             '  return { departments: db.prepare("select id, name from departments order by name collate nocase").all(), cams: camsMap };\n'
             '});\n'
             'route("POST /api/departments", ({ body: b }) => {\n'
             '  nqDept();\n'
             '  const name = str(b.name, 60) || fail("Write a department name.");\n'
             '  if (db.prepare("select 1 from departments where name = ? collate nocase").get(name)) fail("A department with that name already exists.");\n'
             '  const id = "dep-" + (0, import_node_crypto.randomBytes)(5).toString("hex");\n'
             '  db.prepare("insert into departments (id, name) values (?, ?)").run(id, name);\n'
             '  return { ok: true, id };\n'
             '});\n'
             'route("PUT /api/departments/:id", ({ params, body: b }) => {\n'
             '  nqDept();\n'
             '  const name = str(b.name, 60) || fail("Write a department name.");\n'
             '  if (!db.prepare("update departments set name = ? where id = ?").run(name, params.id).changes) fail("not found", 404);\n'
             '  return { ok: true };\n'
             '});\n'
             'route("DELETE /api/departments/:id", async ({ params }) => {\n'
             '  nqDept();\n'
             '  db.prepare("delete from departments where id = ?").run(params.id);\n'
             '  db.prepare("update dept_doors set to_at = ? where dept_id = ? and to_at is null").run(nqNow(), params.id);\n'
             '  for (const r of db.prepare("select id, settings from cameras").all()) {\n'
             '    const s = JSON.parse(r.settings || "{}");\n'
             '    if (s.dept_id !== params.id) continue;\n'
             '    delete s.dept_id; delete s.door;\n'
             '    if (s.ai) { delete s.ai.count_in; delete s.ai.count_out; delete s.ai.seen; if (!Object.keys(s.ai).length) delete s.ai; }\n'
             '    db.prepare("update cameras set settings = ? where id = ?").run(JSON.stringify(s), r.id);\n'
             '  }\n'
             '  await engines.apply();\n'
             '  return { ok: true };\n'
             '});\n'
             'route("POST /api/camera-dept", async ({ body: b }) => {\n'
             '  nqDept();\n'
             '  const cam = String(b.cam ?? "");\n'
             '  const row = db.prepare("select settings from cameras where id = ?").get(cam) ?? fail("not found", 404);\n'
             '  const s = JSON.parse(row.settings || "{}"), ai = s.ai ?? {};\n'
             '  const dep = b.dept_id ? String(b.dept_id) : null;\n'
             '  if (dep && !db.prepare("select 1 from departments where id = ?").get(dep)) fail("That department no longer exists.");\n'
             '  const door = b.door === "out" ? "out" : b.door === "in" ? "in" : null;\n'
             '  delete ai.count_in; delete ai.count_out; delete ai.seen;\n'
             '  if (dep) s.dept_id = dep; else delete s.dept_id;\n'
             '  if (dep && door) {\n'
             '    s.door = door;\n'
             '    Object.assign(ai, door === "in" ? { count_in: true, count_out: false, seen: false } : { count_in: false, count_out: true, seen: false });\n'
             '  } else delete s.door;\n'
             '  if (Object.keys(ai).length) s.ai = ai; else delete s.ai;\n'
             '  db.prepare("update cameras set settings = ? where id = ?").run(JSON.stringify(s), cam);\n'
             '  const now0 = nqNow(), cur0 = db.prepare("select dept_id, door from dept_doors where camera_id = ? and to_at is null").get(cam);\n'
             '  if (!cur0 || cur0.dept_id !== (dep && door ? dep : null) || cur0.door !== door) {\n'
             '    db.prepare("update dept_doors set to_at = ? where camera_id = ? and to_at is null").run(now0, cam);\n'
             '    if (dep && door) db.prepare("insert into dept_doors (camera_id, dept_id, door, from_at) values (?, ?, ?, ?)").run(cam, dep, door, now0);\n'
             '  }\n'
             '  await engines.apply();\n'
             '  return { ok: true };\n'
             '});\n'
             # --- shared report helpers: date range, events (real or demo), the visit rules ---
             'function nqRange(q) {\n'
             '  let from = DAY.test(q.get("from") ?? "") ? q.get("from") : localDay(), to = DAY.test(q.get("to") ?? "") ? q.get("to") : from;\n'
             '  if (to < from) [from, to] = [to, from];\n'
             '  return { from, to, demo: q.get("demo") === "1" };\n'
             '}\n'
             'function nqDemo(from, to) {\n'
             '  const deps = { "demo-acc": "Accounts", "demo-dev": "Developer", "demo-hr": "HR", "demo-sales": "Sales", "demo-test": "Testing" }, ids = Object.keys(deps);\n'
             '  const names = ["Aarav Shah", "Diya Patel", "Kabir Mehta", "Isha Desai", "Rohan Joshi", "Meera Iyer", "Arjun Rao", "Sneha Nair", "Vikram Singh", "Pooja Shah", "Nikhil Verma", "Ananya Das"];\n'
             '  const pad = (n) => String(n).padStart(2, "0"), now = nqNow(), ev = [];\n'
             '  for (let d = new Date(from + "T12:00:00"); d <= new Date(to + "T12:00:00"); d.setDate(d.getDate() + 1)) {\n'
             '    if (d.getDay() === 0) continue;\n'
             '    const day = d.toLocaleDateString("en-CA");\n'
             '    let seed = [...day].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 2147483647, 7);\n'
             '    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;\n'
             '    const at = (m) => `${day} ${pad(Math.floor(m / 60))}:${pad(m % 60)}:${pad(Math.floor(rnd() * 60))}`;\n'
             '    names.forEach((name, k) => {\n'
             '      if (rnd() < 0.1) return;\n'
             '      let t = 9 * 60 + 10 + Math.floor(rnd() * 50);\n'
             '      const stops = 2 + Math.floor(rnd() * 3);\n'
             '      for (let s = 0; s < stops && t < 18 * 60; s++) {\n'
             '        const dep = s === 0 ? ids[k % ids.length] : ids[Math.floor(rnd() * ids.length)];\n'
             '        const stay = s === 0 ? 100 + Math.floor(rnd() * 140) : 10 + Math.floor(rnd() * 70);\n'
             '        ev.push({ at: at(t), day, dir: "in", dept_id: dep, name });\n'
             '        if (rnd() > 0.15) ev.push({ at: at(t + stay), day, dir: "out", dept_id: dep, name });\n'
             '        t += stay + 5 + Math.floor(rnd() * 40);\n'
             '      }\n'
             '    });\n'
             '    for (const dep of ids) { const n = 2 + Math.floor(rnd() * 8); for (let u = 0; u < n; u++) ev.push({ at: at(9 * 60 + Math.floor(rnd() * 540)), day, dir: "in", dept_id: dep, name: null }); }\n'
             '  }\n'
             '  return { deps, people: names, ev: ev.filter((e) => e.at <= now).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)) };\n'
             '}\n'
             'function nqEvents(from, to, demo) {\n'
             '  if (demo) return nqDemo(from, to);\n'
             '  nqDept();\n'
             '  return {\n'
             '    deps: Object.fromEntries(db.prepare("select id, name from departments").all().map((d) => [d.id, d.name])),\n'
             '    people: db.prepare("select name from staff union select name from crossings where name is not null and dept_id is not null order by name collate nocase").all().map((r) => r.name),\n'
             '    ev: db.prepare("select at, day, dir, dept_id, name from crossings where dept_id is not null and dir in (\'in\', \'out\') and day between ? and ? order by at").all(from, to)\n'
             '  };\n'
             '}\n'
             'function nqVisits(ev, deps) {\n'
             '  const T = (x) => Date.parse(String(x).replace(" ", "T")), today = localDay(), visits = [];\n'
             '  let open = null;\n'
             '  const close = (at, how) => { open.out = at; open.how = how; visits.push(open); open = null; };\n'
             '  for (const e of ev) {\n'
             '    if (open && open.day !== e.day) close(open.last, "still inside at day end");\n'
             '    if (e.dir === "in") {\n'
             '      if (open && open.dept_id !== e.dept_id) close(e.at, "auto-exit: seen entering " + (deps[e.dept_id] ?? "another department"));\n'
             '      else if (open) { if (T(e.at) - T(open.last) < 12e4) { open.last = e.at; continue; } close(open.last, "exit not seen"); }\n'
             '      open = { dept_id: e.dept_id, day: e.day, in: e.at, last: e.at };\n'
             '    } else if (open && open.dept_id === e.dept_id) close(e.at, "left");\n'
             '    else {\n'
             '      if (open) close(e.at, "auto-exit: seen leaving " + (deps[e.dept_id] ?? "another department"));\n'
             '      visits.push({ dept_id: e.dept_id, day: e.day, in: null, out: e.at, how: "entry not seen" });\n'
             '    }\n'
             '  }\n'
             '  if (open) { if (open.day === today) { open.out = null; open.how = "inside now"; visits.push(open); } else close(open.last, "still inside at day end"); }\n'
             '  for (const v of visits) {\n'
             '    v.dept = deps[v.dept_id] ?? "(deleted department)";\n'
             '    v.minutes = v.in && v.out ? Math.round((T(v.out) - T(v.in)) / 6e4) : v.in ? Math.round((Date.now() - T(v.in)) / 6e4) : null;\n'
             '    delete v.last;\n'
             '  }\n'
             '  return visits;\n'
             '}\n'
             'function nqByName(ev) { const m = {}; for (const e of ev) if (e.name) (m[e.name] ??= []).push(e); return m; }\n'
             'route("GET /api/dept-people", ({ query: q }) => ({ people: nqEvents(localDay(), localDay(), q.get("demo") === "1").people }));\n'
             # All departments: ranked by visits, unknown people counted
             'function nqOverview(q) {\n'
             '  const { from, to, demo } = nqRange(q), { deps, ev } = nqEvents(from, to, demo), rows = {}, known = new Set();\n'
             '  const R = (id) => rows[id] ??= { dept_id: id, dept: deps[id] ?? "(deleted department)", visits: 0, people: new Set(), unknown: 0, minutes: 0, timed: 0, hours: Array(24).fill(0), inside: 0 };\n'
             '  for (const id of Object.keys(deps)) R(id);\n'
             '  for (const e of ev) if (e.dir === "in") { const r = R(e.dept_id); r.hours[Number(String(e.at).slice(11, 13))]++; if (!e.name) { r.unknown++; r.visits++; } }\n'
             '  for (const [name, list] of Object.entries(nqByName(ev))) for (const v of nqVisits(list, deps)) {\n'
             '    const r = R(v.dept_id); r.visits++; r.people.add(name); known.add(name);\n'
             '    if (v.in && v.out) { r.minutes += v.minutes; r.timed++; }\n'
             '    if (v.how === "inside now") r.inside++;\n'
             '  }\n'
             '  const departments = Object.values(rows).map((r) => ({ dept_id: r.dept_id, dept: r.dept, visits: r.visits, people: r.people.size, unknown: r.unknown, minutes: r.minutes,\n'
             '    avg: r.timed ? Math.round(r.minutes / r.timed) : null, busiest: r.hours.some((x) => x) ? r.hours.indexOf(Math.max(...r.hours)) : null, inside: r.inside, hours: r.hours })).sort((a, b) => b.visits - a.visits);\n'
             '  return { from, to, demo, departments, totals: { visits: departments.reduce((a, d) => a + d.visits, 0), people: known.size, unknown: departments.reduce((a, d) => a + d.unknown, 0) } };\n'
             '}\n'
             'route("GET /api/dept-overview", ({ query: q }) => nqOverview(q));\n'
             # One department: who visited, by hour, inside now
             'function nqDetail(q) {\n'
             '  const { from, to, demo } = nqRange(q), { deps, ev } = nqEvents(from, to, demo), dep = String(q.get("dept") ?? "");\n'
             '  if (!deps[dep]) fail("Choose a department.");\n'
             '  const hours = Array(24).fill(0), people = {}, inside = [];\n'
             '  let unknown = 0, visits = 0, minutes = 0, timed = 0;\n'
             '  for (const e of ev) if (e.dir === "in" && e.dept_id === dep) { hours[Number(String(e.at).slice(11, 13))]++; if (!e.name) { unknown++; visits++; } }\n'
             '  for (const [name, list] of Object.entries(nqByName(ev))) for (const v of nqVisits(list, deps)) {\n'
             '    if (v.dept_id !== dep) continue;\n'
             '    const p = people[name] ??= { name, visits: 0, minutes: 0, first_in: null, last_out: null };\n'
             '    p.visits++; visits++;\n'
             '    if (v.in && v.out) { p.minutes += v.minutes; minutes += v.minutes; timed++; }\n'
             '    if (v.in && (!p.first_in || v.in < p.first_in)) p.first_in = v.in;\n'
             '    if (v.out && (!p.last_out || v.out > p.last_out)) p.last_out = v.out;\n'
             '    if (v.how === "inside now") inside.push(name);\n'
             '  }\n'
             '  return { from, to, demo, dept_id: dep, dept: deps[dep], visits, unknown, people_count: Object.keys(people).length, avg: timed ? Math.round(minutes / timed) : null, minutes,\n'
             '    busiest: hours.some((x) => x) ? hours.indexOf(Math.max(...hours)) : null, hours, inside, people: Object.values(people).sort((a, b) => b.visits - a.visits || b.minutes - a.minutes) };\n'
             '}\n'
             'route("GET /api/dept-detail", ({ query: q }) => nqDetail(q));\n'
             # One person (dept= keeps only that department, used by the PDF)
             'function nqPerson(q) {\n'
             '  const person = str(q.get("person"), 80) || fail("Choose a person.");\n'
             '  const { from, to, demo } = nqRange(q), { deps, ev } = nqEvents(from, to, demo), only = String(q.get("dept") ?? "");\n'
             '  const visits = nqVisits(ev.filter((e) => e.name === person), deps).filter((v) => !only || v.dept_id === only);\n'
             '  const sum = {};\n'
             '  for (const v of visits) {\n'
             '    const s = sum[v.dept] ??= { dept: v.dept, visits: 0, minutes: 0, first_in: null, last_out: null };\n'
             '    s.visits++; s.minutes += v.minutes ?? 0;\n'
             '    if (v.in && (!s.first_in || v.in < s.first_in)) s.first_in = v.in;\n'
             '    if (v.out && (!s.last_out || v.out > s.last_out)) s.last_out = v.out;\n'
             '  }\n'
             '  return { person, from, to, demo, dept_name: only ? deps[only] ?? null : null, visits, summary: Object.values(sum) };\n'
             '}\n'
             'route("GET /api/dept-report", ({ query: q }) => nqPerson(q));\n'
             + NQ_PDF_JS +
             'route("POST /api/identify", ({ body: b }) => {')
    # In / Out page by department: remember the chosen department (counts then come from that department)
    js = one(js, 'route("POST /api/identify", ({ body: b }) => {',
             'route("POST /api/inout-dept", ({ body: b }) => {\n'
             '  nqDept();\n'
             '  const dep = String(b.dept ?? "");\n'
             '  if (!db.prepare("select 1 from departments where id = ?").get(dep)) fail("Choose a department.");\n'
             '  const cs = cams().filter((c) => c.settings?.dept_id === dep);\n'
             '  const inC = cs.find((c) => c.settings.door === "in"), outC = cs.find((c) => c.settings.door === "out");\n'
             '  setSetting("inout", { in: inC?.id ?? null, out: outC?.id ?? null, dept: dep });\n'
             '  return { ok: true };\n'
             '});\n'
             'route("POST /api/identify", ({ body: b }) => {')
    # In / Out page: which camera counts people coming in and which people going out (OUT camera: outward only)
    js = one(js, 'route("POST /api/identify", ({ body: b }) => {',
             'route("GET /api/inout", () => getSettings().inout ?? { in: null, out: null });\n'
             'route("POST /api/inout", async ({ body: b }) => {\n'
             '  const ids = new Set(cams().map((c) => c.id));\n'
             '  const inId = ids.has(String(b.in ?? "")) ? String(b.in) : null, outId = ids.has(String(b.out ?? "")) ? String(b.out) : null;\n'
             '  if (inId && inId === outId) fail("Choose two different cameras for IN and OUT.");\n'
             '  for (const id of [inId, outId]) if (id && !cams().find((c) => c.id === id)?.ai_on) fail("Only a camera with AI on can be chosen. Turn AI on for it in All cameras first.");\n'
             '  for (const r of db.prepare("select id, settings from cameras").all()) {\n'
             '    const s = JSON.parse(r.settings || "{}"), ai = s.ai ?? {};\n'
             '    if (s.dept_id) continue;\n'
             '    delete ai.count_out; delete ai.count_in; delete ai.seen;\n'
             '    if (r.id === outId) Object.assign(ai, { count_out: true, count_in: false, seen: false });\n'
             '    if (r.id === inId) Object.assign(ai, { count_out: false, count_in: true, seen: false });\n'
             '    if (Object.keys(ai).length) s.ai = ai; else delete s.ai;\n'
             '    db.prepare("update cameras set settings = ? where id = ?").run(JSON.stringify(s), r.id);\n'
             '  }\n'
             '  setSetting("inout", { in: inId, out: outId });\n'
             '  await engines.apply();\n'
             '  return { ok: true, in: inId, out: outId };\n'
             '});\n'
             'route("POST /api/identify", ({ body: b }) => {')
    # People list "Delete all": same as single delete, for every entry shown (kept out of re-import)
    js = one(js, 'route("POST /api/counter/check", ({ body: b }) => {',
             'route("POST /api/counter/delete-all", ({ body: b }) => {\n'
             '  const ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 1000).map((x) => str(x, 200)).filter(Boolean);\n'
             '  let deleted = 0;\n'
             '  db.transaction(() => {\n'
             '    for (const id of ids) {\n'
             '      const r = db.prepare("select photo, frame from crossings where id = ?").get(id);\n'
             '      if (!r) continue;\n'
             '      for (const f of [r.photo, r.frame]) if (f && /^\\d{8}\\/[\\w-]+\\.jpg$/.test(f)) fs5.rmSync(path5.join(CROSS_DIR, f), { force: true });\n'
             '      db.prepare("insert or ignore into crossings_deleted (id) values (?)").run(id);\n'
             '      db.prepare("delete from crossings where id = ?").run(id);\n'
             '      deleted++;\n'
             '    }\n'
             '  })();\n'
             '  return { ok: true, deleted };\n'
             '});\n'
             'route("POST /api/counter/check", ({ body: b }) => {')
    # Refresh button: fetch every camera picture again now
    js = one(js, 'route("GET /api/health", () => health());',
                 'route("GET /api/health", () => health());\n'
                 'route("POST /api/snapshots/refresh", () => { for (const s of engines.snaps.values()) s.t = 0; engines.snapViewed = Date.now(); return { ok: true }; });')
    # the latest annotated AI picture (the page polls it instead of holding an MJPEG stream open),
    # and the photo of someone who just came in (shown before the record is saved)
    js = one(js, 'if (p[2] === "frame.jpg") return proxy(res, req, port, "/frame.jpg");',
                 'if (p[2] === "frame.jpg") return proxy(res, req, port, "/frame.jpg");\n'
                 '      if (p[2] === "view.jpg") return proxy(res, req, port, "/view.jpg");\n'
                 '      if (p[2] === "incoming" && /^[\\w-]{1,80}\\.jpg$/.test(p[3] ?? "")) return proxy(res, req, port, `/incoming/${p[3]}`);')
    # records from the engine: import every 2 s (was 15 s)
    js = one(js, "void this.loop(15e3, () => this.importFaces());", "void this.loop(2e3, () => this.importFaces());")
    js = one(js, "void this.loop(15e3, () => this.importCounts());", "void this.loop(2e3, () => this.importCounts());")
    # live status: people who came in but whose record is not in the database yet
    js = one(js, "      in_cabin: d.in_cabin,",
                 "      in_cabin: d.in_cabin,\n"
                 "      incoming: (d.recent_in ?? []).filter((ev) => !db.prepare(\"select 1 from crossings where id = ?\").get(`${c.id}:${ev.id}`)),")
    # camview: parse each face sighting once (it is now asked every 2 s), same matching as before
    js = one(js, 'const faces = db.prepare("select at, photos, name from face_sightings where camera_id = ? and at like ? and hidden = 0").all(cam.id, `${day}%`);',
                 'const faces = db.prepare("select at, photos, name from face_sightings where camera_id = ? and at like ? and hidden = 0").all(cam.id, `${day}%`)'
                 '.map((f) => ({ name: f.name, at0: Date.parse(f.at), list: JSON.parse(f.photos) }));')
    js = one(js, 'const t = Date.parse(e.at.replace(" ", "T"));',
                 'const t = Date.parse(e.at.replace(" ", "T")), tail = new RegExp(`-${cam.id}-${pid}-\\\\d+\\\\.jpg$`);')
    js = one(js, "const ph = JSON.parse(f.photos).filter((x) => new RegExp(`-${cam.id}-${pid}-\\\\d+\\\\.jpg$`).test(x));\n"
                 "      const gap = Math.abs(Date.parse(f.at) - t);",
                 "const gap = Math.abs(f.at0 - t);\n"
                 "      if (pid == null || gap >= 10 * 6e4 || best && gap >= best.gap) continue;\n"
                 "      const ph = f.list.filter((x) => tail.test(x));")
    # live status: today's "came in" summary per AI camera (for the Camera analysis cards)
    js = one(js, "}, today: today(c.id) });",
             "}, today: today(c.id), entries: (() => { const d0 = localDay(); "
             "const a = db.prepare(\"select count(*) as n, count(name) as s from crossings where camera_id = ? and day = ? and dir = 'in'\").get(c.id, d0); "
             "return { in: a.n, staff: a.s, last: db.prepare(\"select name, at from crossings where camera_id = ? and day = ? and dir = 'in' order by at desc limit 3\").all(c.id, d0) }; })() });")
    # one entry per person: an imported "came in" removes an earlier "seen" of the same person (kept out of re-import)
    js = one(js, "                photo,\n                frame\n              });\n            } catch {",
                 "                photo,\n                frame\n              });\n"
                 "              if (r.dir === \"in\" && r.pid != null) {\n"
                 "                const t0 = Date.parse(String(r.at).replace(\" \", \"T\"));\n"
                 "                for (const sr of db.prepare(\"select id, at from crossings where camera_id = ? and day = ? and dir = 'seen' and pid = ?\").all(id, day, r.pid)) {\n"
                 "                  if (Math.abs(Date.parse(String(sr.at).replace(\" \", \"T\")) - t0) > 10 * 6e4) continue;\n"
                 "                  db.prepare(\"delete from crossings where id = ?\").run(sr.id);\n"
                 "                  db.prepare(\"insert or ignore into crossings_deleted (id, at) values (?, ?)\").run(sr.id, sr.at);\n"
                 "                }\n"
                 "              }\n"
                 "            } catch {")
    # every imported crossing remembers the department its camera belonged to at that moment
    js = one(js, '              if (r.dir === "in" && r.pid != null) {\n',
             '              { const cs0 = cams().find((c) => c.id === id)?.settings, dpt = cs0?.dept_id && (cs0.door === "in" || cs0.door === "out") ? cs0.dept_id : null;\n'
             '                if (dpt) { nqDept(); db.prepare("update crossings set dept_id = ? where id = ?").run(dpt, `${id}:${r.id}`); } }\n'
             '              if (r.dir === "in" && r.pid != null) {\n')
    # 24) NVR login: one-time password file, plain-language errors, no hammering a locked NVR, Show password
    js = one(js, 'route("POST /api/manage/hubs/test", async ({ body: b }) => {',
             NQ_NVR_JS + 'route("POST /api/manage/hubs/test", async ({ body: b }) => {')
    js = one(js, 'function cams() {\n  const hs = new Map(', 'function cams() {\n  nqPendingPw();\n  const hs = new Map(')
    js = one(js, '      errors.push(`Snapshot: ${e.message}`);', '      errors.push(nqNetErr(e, src));')
    js = one(js, '      errors.push(`RTSP: ${e.message}`);', '      errors.push(nqNetErr(e, src));')
    js = one(js, 'return { ok: false, error: errors.join(" \\xB7 ") || "No address to test" };',
             'return { ok: false, error: [...new Set(errors.filter(Boolean))].join(" \\xB7 ") || "No address to test" };')
    js = one(js,
             '    try {\n      s.jpg = await grabPicture(c, this.clients);\n      s.err = null;\n    } catch (e) {\n      s.err = errText(e, 120);\n    }\n    s.t = Date.now();',
             '    const key = c.hub_id ?? c.id, pw = c.src.password ?? "", af = (this.authFail ??= /* @__PURE__ */ new Map()).get(key);\n'
             '    if (c.hub_id && !pw) { s.err = "No NVR password saved. Open Setup, edit the NVR and type its password."; s.t = Date.now(); return; }\n'
             '    if (af && af.pw === pw && Date.now() < af.until) { s.err = af.msg; s.t = Date.now(); return; }\n'
             '    try {\n      s.jpg = await grabPicture(c, this.clients);\n      s.err = null;\n      if (af) this.authFail.delete(key);\n'
             '    } catch (e) {\n      s.err = nqNetErr(e, c.src);\n'
             '      if (nqIsAuth(e)) this.authFail.set(key, { pw, until: Date.now() + 10 * 6e4, msg: s.err + " (Paused for 10 minutes so the NVR is not locked again. Saving the password in Setup tries again at once.)" });\n'
             '    }\n    s.t = Date.now();')
    # 26) up to 100 training photos per person (was 40)
    js = one(js, "var MAX_PHOTOS = 40;", "var MAX_PHOTOS = 100;")
    # 32) start with Windows: the installed app registers itself to open at every sign-in (cameras and AI start with it)
    js = one(js, "  createWindow(port);\n  setupTray();\n",
             "  createWindow(port);\n  setupTray();\n"
             "  try {\n    if (import_electron4.app.isPackaged) import_electron4.app.setLoginItemSettings({ openAtLogin: true, path: process.execPath });\n  } catch {\n  }\n")
    # 33) shown name NetraIQ WorkPass: window title, tray tooltip and menu
    js = one(js, '    title: "NetraIQ Offline",', '    title: "NetraIQ WorkPass",')
    js = one(js, 'tray.setToolTip("NetraIQ Offline: cameras are being analysed");', 'tray.setToolTip("NetraIQ WorkPass: cameras are being analysed");')
    js = one(js, '{ label: "Open NetraIQ Offline", click:', '{ label: "Open NetraIQ WorkPass", click:')
    # 34) self-learning: a person named on camera with very high confidence (score >= 0.55, 0.15 ahead of the next
    #     person, 3+ good faces) gives one camera photo to their staff photos: at most 2 a day and 20 in all per person
    js = one(js, "var MAX_PHOTOS = 100;\n",
             "var MAX_PHOTOS = 100;\n"
             "var NQ_LEARN = { score: 0.55, margin: 0.15, faces: 3, perDay: 2, total: 20 };\n"
             "function nqAutoLearn(r, photos) {\n"
             "  try {\n"
             "    if (!r || !r.name || !photos.length || !(Number(r.score) >= NQ_LEARN.score) || !(Number(r.margin) >= NQ_LEARN.margin) || !(Number(r.faces) >= NQ_LEARN.faces)) return;\n"
             "    db.exec(\"create table if not exists staff_autolearn (face_id text primary key, staff_id text not null, day text not null, photo text not null, at text not null default (datetime('now')))\");\n"
             "    if (db.prepare(\"select 1 from staff_autolearn where face_id = ?\").get(String(r.id))) return;\n"
             "    const st = db.prepare(\"select id from staff where name = ?\").all(String(r.name));\n"
             "    if (st.length !== 1) return;\n"
             "    const sid = st[0].id, day = String(r.id).slice(0, 8);\n"
             "    const c = db.prepare(\"select count(*) n, coalesce(sum(day = ?), 0) today from staff_autolearn where staff_id = ?\").get(day, sid);\n"
             "    if (c.n >= NQ_LEARN.total || c.today >= NQ_LEARN.perDay) return;\n"
             "    if (db.prepare(\"select count(*) n from staff_photos where staff_id = ?\").get(sid).n >= MAX_PHOTOS) return;\n"
             "    addPhotos(sid, [], [photos[0]]);\n"
             "    db.prepare(\"insert into staff_autolearn (face_id, staff_id, day, photo) values (?, ?, ?, ?)\").run(String(r.id), sid, day, photos[0]);\n"
             "    writeStaffIndex();\n"
             "  } catch {\n"
             "  }\n"
             "}\n")
    js = one(js, "            score: r.score ?? null\n          });\n        } catch {\n",
             "            score: r.score ?? null\n          });\n          if (photos.length) nqAutoLearn(r, photos);\n        } catch {\n")
    # 35) camera pictures: when the NVR refuses the web snapshot login (401/403) but the camera has a video stream,
    #     take the picture from the video stream instead, and send no web logins for that NVR for 30 minutes
    #     (Dahua can lock the web login for one PC while video still works; retrying keeps it locked)
    js = one(js,
             "    return cl.fetch(s.snapshot_url.replace(\"{password}\", encodeURIComponent(s.password ?? \"\")), 12e3);\n  }\n  if (s.rtsp_url) return grabFrame(",
             "    const offKey = `webOff:${c.hub_id ?? c.id}`, off = clients?.get(offKey);\n"
             "    if (!(s.rtsp_url && off && Date.now() < off)) {\n"
             "      try {\n"
             "        return await cl.fetch(s.snapshot_url.replace(\"{password}\", encodeURIComponent(s.password ?? \"\")), 12e3);\n"
             "      } catch (e) {\n"
             "        if (!s.rtsp_url || !/\\b(401|403)\\b|unauthori[sz]ed|forbidden/i.test(String(e?.message ?? e))) throw e;\n"
             "        clients?.set(offKey, Date.now() + 30 * 6e4);\n"
             "      }\n"
             "    }\n"
             "  }\n  if (s.rtsp_url) return grabFrame(")
    # 36) device temperature on Linux / Raspberry Pi: read the SoC sensor (Windows keeps asking WMI)
    js = one(js, "function readTemp() {\n  if (Date.now() - temp.at < 6e4) return;\n",
             "function readTemp() {\n"
             "  if (process.platform === \"linux\") {\n"
             "    try {\n"
             "      const v = Number(fs.readFileSync(\"/sys/class/thermal/thermal_zone0/temp\", \"utf8\"));\n"
             "      temp.c = v > 0 ? Math.round(v / 100) / 10 : null;\n"
             "    } catch {\n"
             "      temp.c = null;\n"
             "    }\n"
             "    return;\n"
             "  }\n"
             "  if (Date.now() - temp.at < 6e4) return;\n")
    # 37) camera stream for AI: main (default, full detail) or sub (lighter); NVR channels follow the setting
    js = one(js, "  retention_days: 30,\n  keep_in_tray: false,", "  retention_days: 30,\n  stream: \"main\",\n  keep_in_tray: false,")
    js = one(js, "/Streaming/Channels/${ch}02`;", "/Streaming/Channels/${ch}${getSettings().stream === \"sub\" ? \"02\" : \"01\"}`;")
    js = one(js, "/cam/realmonitor?channel=${ch}&subtype=1`;", "/cam/realmonitor?channel=${ch}&subtype=${getSettings().stream === \"sub\" ? 1 : 0}`;")
    js = one(js, "...c.kind === \"nvr\" ? { width: 704, height: 576 } :",
             "...c.kind === \"nvr\" ? (getSettings().stream === \"sub\" ? { width: 704, height: 576 } : { width: 1280, height: 720 }) :")
    js = one(js, "  if (b.keep_in_tray !== void 0) setSetting(\"keep_in_tray\", !!b.keep_in_tray);\n",
             "  if (b.keep_in_tray !== void 0) setSetting(\"keep_in_tray\", !!b.keep_in_tray);\n"
             "  if (b.stream !== void 0) setSetting(\"stream\", b.stream === \"sub\" ? \"sub\" : \"main\");\n")
    # 37) Setup shows where person photos are saved, with a button that opens the folder
    js = one(js, "  settings: { ...getSettings(), pin_hash: void 0, has_pin: !!getSettings().pin_hash },",
             "  settings: { ...getSettings(), pin_hash: void 0, has_pin: !!getSettings().pin_hash, photos_dir: PHOTOS },")
    js = one(js, "route(\"GET /api/health\", () => health());",
             "route(\"POST /api/open-photos\", () => {\n"
             "  fs5.mkdirSync(PHOTOS, { recursive: true });\n"
             "  void import_electron3.shell.openPath(PHOTOS);\n"
             "  return { ok: true };\n"
             "});\n"
             "route(\"GET /api/health\", () => health());")
    # 37) the IN door camera lists everyone it sees again ("seen"), so new people reach the People list even when the
    # line crossing is missed; only the OUT camera skips "seen". Cameras saved with the old setting are fixed here too.
    js = one(js, "Object.assign(ai, door === \"in\" ? { count_in: true, count_out: false, seen: false } :",
             "Object.assign(ai, door === \"in\" ? { count_in: true, count_out: false } :")
    js = one(js, "if (r.id === inId) Object.assign(ai, { count_out: false, count_in: true, seen: false });",
             "if (r.id === inId) Object.assign(ai, { count_out: false, count_in: true });")
    js = one(js, "  merge(base, c.settings.ai ?? {});\n",
             "  merge(base, c.settings.ai ?? {});\n"
             "  if (base.seen === false && base.count_in !== false && base.count_out === false) delete base.seen;\n")
    # 38) Camera view knows the camera's door: "out" for the OUT camera (department door or the In/Out page)
    js = one(js, "    count_lines: countLines(cams().find((c) => c.id === cam0.id)),\n",
             "    count_lines: countLines(cams().find((c) => c.id === cam0.id)),\n"
             "    door: (() => { const st = cams().find((c) => c.id === cam0.id)?.settings ?? {}, ai = st.ai ?? {};"
             " return st.door === \"out\" || ai.count_out === true && ai.count_in === false ? \"out\" : \"in\"; })(),\n")
    # 39) department report: people going out by hour (orange) beside coming in, on the page and in the PDF
    js = one(js, "  for (const e of ev) if (e.dir === \"in\" && e.dept_id === dep) { hours[Number(String(e.at).slice(11, 13))]++; if (!e.name) { unknown++; visits++; } }\n",
             "  for (const e of ev) if (e.dir === \"in\" && e.dept_id === dep) { hours[Number(String(e.at).slice(11, 13))]++; if (!e.name) { unknown++; visits++; } }\n"
             "  const hours_out = Array(24).fill(0);\n"
             "  for (const e of ev) if (e.dir === \"out\" && e.dept_id === dep) hours_out[Number(String(e.at).slice(11, 13))]++;\n")
    js = one(js, "hours, inside, people: Object.values(people)", "hours, hours_out, inside, people: Object.values(people)")
    js = one(js, "    `<h2>People coming in by hour</h2>${nqHoursChart(D.hours)}` +",
             "    `<h2>People coming in and going out by hour</h2>${nqHoursIO(D.hours, D.hours_out)}` +")
    js = one(js, "function nqDeptBody(D) {",
             "function nqHoursIO(hin, hout) {\n"
             "  hout = hout ?? Array(24).fill(0);\n"
             "  const on = hin.map((v, h) => v || hout[h] ? h : -1).filter((h) => h >= 0);\n"
             "  if (!on.length) return `<p class=\"muted\">Nobody came in or went out during this period.</p>`;\n"
             "  const a = on[0], z = on[on.length - 1], mx = Math.max(1, ...hin.slice(a, z + 1), ...hout.slice(a, z + 1));\n"
             "  const bar = (v, c) => `<i style=\"display:block;flex:1;position:relative;height:${Math.round(v * 100 / mx)}%;background:${c};border-radius:2px 2px 0 0\">${v ? `<b style=\"position:absolute;top:-13px;left:-4px;right:-4px;text-align:center;font-size:7.5pt;font-style:normal;color:#374151\">${v}</b>` : \"\"}</i>`;\n"
             "  let cols = \"\", labels = \"\";\n"
             "  for (let h = a; h <= z; h++) {\n"
             "    cols += `<span style=\"flex:1;display:flex;align-items:flex-end;gap:1px;height:100%\">${bar(hin[h], \"#14b8a6\")}${bar(hout[h], \"#f97316\")}</span>`;\n"
             "    labels += `<span>${String(h).padStart(2, \"0\")}</span>`;\n"
             "  }\n"
             "  const key = (c, t) => `<span style=\"display:inline-block;width:10px;height:10px;border-radius:2px;background:${c};vertical-align:-1px\"></span> ${t}`;\n"
             "  return `<p style=\"font-size:9pt;margin:2px 0 4px\">${key(\"#14b8a6\", \"Coming in\")} &nbsp;&nbsp; ${key(\"#f97316\", \"Going out\")}</p>` +\n"
             "    `<div style=\"display:flex;align-items:flex-end;gap:4px;height:110px;border-bottom:1px solid #d1d5db;padding-top:14px\">${cols}</div><div class=\"hl\">${labels}</div>`;\n"
             "}\n"
             "function nqDeptBody(D) {")
    # 40) "Yes, correct (don't train)": the confirmed camera faces become match references for that person
    # (staff/confirmed, at most 20 per person, oldest dropped). Not training photos: not in the 100, not on the Staff
    # page; the engine compares faces with them too, so that person's score rises in that camera's light and angle.
    js = one(js, "  const idx = staffList().filter((s) => s.photos.length).map((s) => ({ id: s.id, name: s.name, photos: s.photos }));\n",
             "  const refDir = path5.join(STAFF_DIR, \"confirmed\"), refs = fs5.existsSync(refDir) ? fs5.readdirSync(refDir).filter((f) => f.endsWith(\".jpg\")) : [];\n"
             "  const idx = staffList().filter((s) => s.photos.length).map((s) => ({ id: s.id, name: s.name, photos: s.photos,"
             " refs: refs.filter((f) => f.startsWith(`${s.id}~`)).map((f) => `confirmed/${f}`) }));\n")
    js = one(js, "route(\"POST /api/counter/check\", ({ body: b }) => {",
             "route(\"POST /api/counter/confirm\", ({ body: b }) => {\n"
             "  const id = str(b.id, 200), sid = str(b.staff_id, 100);\n"
             "  if (!db.prepare(\"select 1 from staff where id = ?\").get(sid)) fail(\"That staff member no longer exists\", 404);\n"
             "  if (!db.prepare(\"update crossings set checked = 'ok' where id = ?\").run(id).changes) fail(\"not found\", 404);\n"
             "  const refDir = path5.join(STAFF_DIR, \"confirmed\");\n"
             "  fs5.mkdirSync(refDir, { recursive: true });\n"
             "  let n = 0;\n"
             "  for (const face of (Array.isArray(b.faces) ? b.faces : []).slice(0, 4)) {\n"
             "    const src = path5.resolve(FACES_DIR, String(face));\n"
             "    if (!src.startsWith(path5.resolve(FACES_DIR) + path5.sep) || !fs5.existsSync(src)) continue;\n"
             "    fs5.copyFileSync(src, path5.join(refDir, `${sid}~${Date.now()}-${n++}.jpg`));\n"
             "  }\n"
             "  const mine = fs5.readdirSync(refDir).filter((f) => f.startsWith(`${sid}~`)).sort();\n"
             "  for (const f of mine.slice(0, Math.max(0, mine.length - 20))) fs5.rmSync(path5.join(refDir, f), { force: true });\n"
             "  if (n) writeStaffIndex();\n"
             "  return { ok: true, refs: n };\n"
             "});\n"
             "route(\"POST /api/counter/check\", ({ body: b }) => {")
    # 41) counting line: a wider dead band (0.03 of the frame) so people standing on the line are not counted
    js = one(js, "  base.counter = { lines: countLines(c), margin: 0.02, name_wait_s: 8 };",
             "  base.counter = { lines: countLines(c), margin: 0.03, min_depth: 0.03, door_near: 0.15, seen_hits: 5, name_wait_s: 8 };")
    # 43) Camera grid: every department with its In / Out cameras, today's came in / came out and known people
    js = one(js, 'route("GET /api/camview", ({ query: q }) => {', 'const nqCamview = ({ query: q }) => {')
    js = one(js, "  return { cameras: list, cam, day, today: localDay(), totals, entries };\n});",
             "  return { cameras: list, cam, day, today: localDay(), totals, entries };\n};\nroute(\"GET /api/camview\", nqCamview);\n"
             "route(\"GET /api/camgrid\", ({ query: q }) => {\n"
             "  nqDept();\n"
             "  const all = cams().filter((c) => c.settings?.dept_id && (c.settings.door === \"in\" || c.settings.door === \"out\"));\n"
             "  return { today: localDay(), departments: db.prepare(\"select id, name from departments order by name collate nocase\").all().map((dp) => {\n"
             "    const entries = [], list = [], pick = q.get(\"dept\");\n"
             "    if (pick && pick !== dp.id) return { ...dp, cams: [], entries, people: [], inside: [] };\n"
             "    const mine = new Map(db.prepare(\"select id, camera_id || dir as k from crossings where day = ? and dept_id = ?\").all(localDay(), dp.id).map((x) => [x.id, x.k]));   // same rows as the report\n"
             "    const num = (k) => { let n = 0; for (const v of mine.values()) if (v === k) n++; return n; };\n"
             "    for (const c of all.filter((x) => x.settings.dept_id === dp.id)) {\n"
             "      const v = nqCamview({ query: new URLSearchParams({ cam: c.id, dir: c.settings.door }) });\n"
             "      if (v.cam?.id !== c.id) continue;   // camera switched off\n"
             "      list.push({ ...v.cam, door: c.settings.door, totals: { in: num(c.id + \"in\"), out: num(c.id + \"out\") } });\n"
             "      for (const e of v.entries) if (mine.has(e.id)) entries.push({ ...e, _cam: c.name });\n"
             "    }\n"
             "    entries.sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : 0);\n"
             "    const r = nqDetail(new URLSearchParams({ dept: dp.id }));\n"
             "    return { ...dp, cams: list, entries: entries.slice(0, 200), people: r.people, inside: r.inside };\n"
             "  }) };\n"
             "});")
    #     Last out only from a real exit (a visit closed by a second "came in" used that time)
    js = one(js, "if (v.out && (!p.last_out || v.out > p.last_out)) p.last_out = v.out;\n    if (v.how === \"inside now\")",
             "if (v.out && (v.how === \"left\" || v.how === \"entry not seen\") && (!p.last_out || v.out > p.last_out)) p.last_out = v.out;\n    if (v.how === \"inside now\")")
    js = one(js, "const nqCamview = (", "try { db.exec(\"create index if not exists face_sightings_cam on face_sightings (camera_id, at)\"); } catch {}\nconst nqCamview = (")
    # 46) sidebar: graphics card use (gpu_use.py, one small helper) and where each camera's person model runs
    js = one(js, "function health() {\n  readTemp();",
             "var gpuUse = { pct: null, at: 0, proc: null, tried: 0, bad: 0 };\n"
             "process.once(\"exit\", () => gpuUse.proc?.kill());\n"
             "function readGpu() {\n"
             "  if (process.platform !== \"win32\" || gpuUse.proc || gpuUse.bad > 2 || Date.now() - gpuUse.tried < 6e4) return;\n"
             "  gpuUse.tried = Date.now();\n"
             "  try {\n"
             "    const p = (0, import_node_child_process2.spawn)(pythonPath(), [\"-I\", path6.join(ENGINE, \"gpu_use.py\"), \"4\"], { windowsHide: true, stdio: [\"ignore\", \"pipe\", \"ignore\"] });\n"
             "    gpuUse.proc = p;\n"
             "    p.stdout.on(\"data\", (d) => {\n"
             "      const m = /\"gpu\": (\\d+)/.exec(String(d));\n"
             "      if (m) gpuUse.pct = Number(m[1]), gpuUse.at = Date.now();\n"
             "    });\n"
             "    p.on(\"error\", () => { gpuUse.proc = null; });\n"
             "    p.on(\"exit\", () => { gpuUse.proc = null; if (Date.now() - gpuUse.tried < 1e4) gpuUse.bad++; });\n"
             "  } catch {\n"
             "    gpuUse.proc = null;\n"
             "  }\n"
             "}\n"
             "function health() {\n  readTemp();\n  readGpu();")
    js = one(js, "    fps: engines.cabin.get(c.id)?.d?.fps ?? null,\n    error:",
             "    fps: engines.cabin.get(c.id)?.d?.fps ?? null,\n    dev: engines.cabin.get(c.id)?.d?.accel?.person ?? null,\n    error:")
    js = one(js, "    temp_c: temp.c,", "    temp_c: temp.c,\n    gpu_pct: Date.now() - gpuUse.at < 2e4 ? gpuUse.pct : null,")
    # 51) the whole camera picture saved with each face photo: moved over with it, removed with it
    js = one(js, "            photos.push(`${day}/${ph}`);",
                 "            const sc = ph.replace(/\\.jpg$/, \"_f.jpg\"), scSrc = path4.join(dir, sc);\n"
                 "            if (fs4.existsSync(scSrc)) try { fs4.renameSync(scSrc, path4.join(FACES_DIR, day, sc)); } catch { try { fs4.copyFileSync(scSrc, path4.join(FACES_DIR, day, sc)); } catch {} }\n"
                 "            photos.push(`${day}/${ph}`);")
    js = one(js, "        fs5.rmSync(f);\n        deleted++;",
                 "        fs5.rmSync(f);\n        fs5.rmSync(f.replace(/\\.jpg$/, \"_f.jpg\"), { force: true });\n        deleted++;")
    js = one(js, "fs4.copyFileSync(full, path4.join(CROSS_DIR, folder, `${id}_${r.id}_f.jpg`));\n                  frame = `${folder}/${id}_${r.id}_f.jpg`;",
                 "const fn = `${id}_${r.id}_${r.same ? \"w\" : \"f\"}.jpg`;\n                  fs4.copyFileSync(full, path4.join(CROSS_DIR, folder, fn));\n                  frame = `${folder}/${fn}`;")
    # 52) deleting a person's face photos removes every file of that record: replaced photos, scenes and the engine's own
    #     copies too (those brought the deleted person back at the next app start)
    js = one(js, "for (const r of db.prepare(\"select id, photos from face_sightings\").all()) {",
                 "for (const r of db.prepare(\"select id, camera_id, photos from face_sightings\").all()) {")
    js = one(js, "if (recs.includes(r.id) || !left.length) db.prepare(\"delete from face_sightings where id = ?\").run(r.id);",
                 "if (recs.includes(r.id) || !left.length) { db.prepare(\"delete from face_sightings where id = ?\").run(r.id); (drop.gone ??= []).push(r); }")
    js = one(js, "    for (const p of drop) {\n      const f = path5.resolve(FACES_DIR, p);",
                 "    setImmediate(() => (drop.gone ?? []).forEach(nqFaceGone));      // after the counted photos below\n    for (const p of drop) {\n      const f = path5.resolve(FACES_DIR, p);")
    js = one(js, "route(\"POST /api/staff/faces\", ",
                 "function nqFaceGone(r) {\n  if (!/^\\d{8}-[\\w-]+$/.test(r.id) || !/^[\\w-]+$/.test(String(r.camera_id))) return;\n"
                 "  for (const d of [path5.join(FACES_DIR, r.id.slice(0, 8)), path5.join(SLOTS, r.camera_id, \"faces\")]) {\n"
                 "    let l = []; try { l = fs5.readdirSync(d); } catch {}\n"
                 "    for (const f of l) if (f.startsWith(r.id) && /^(\\.json|-\\d+(_f)?\\.jpg)$/.test(f.slice(r.id.length))) try { fs5.rmSync(path5.join(d, f), { force: true }); } catch {}\n"
                 "  }\n}\nroute(\"POST /api/staff/faces\", ")
    # 53) check lines: up to 4 extra lines per counting line; a person counts only after crossing all of them
    js = one(js, "    in: Number(l.in) === -1 ? -1 : 1\n  }));",
                 "    in: Number(l.in) === -1 ? -1 : 1,\n    ...Array.isArray(l.checks) && l.checks.length ? { checks: l.checks.slice(0, 4).map((k) => ({ a: xy(k.a), b: xy(k.b) })) } : {}\n  }));")
    # 55) the line editor knows whether the camera is a department's In or Out camera
    js = one(js, "lines: countLines(c), ai_on: !!c.ai_on, ai: engines.running(c.id), can_ai: c.canAi };",
                 "lines: countLines(c), ai_on: !!c.ai_on, ai: engines.running(c.id), can_ai: c.canAi, door: c.settings?.dept_id && (c.settings.door === \"in\" || c.settings.door === \"out\") ? c.settings.door : null };")
    # 56) a frozen AI engine (it runs but does not answer, or its camera stands still and it did not notice) is stopped here;
    #     the watchdog then starts it again. Before, only an engine that had ended was started again.
    js = one(js, "  async watchdog() {\n    for (const [id, x] of [...this.procs]) {\n      const cr = this.crashes.get(id) ?? { n: 0, next: 0 };\n      if (this.running(id)) {",
                 "  async nqFrozen(id, x, slept) {\n    const t = Date.now();\n    if (slept) { x.nqOk = t; x.nqAge = 0; }\n"
                 "    if (t - (x.nqAsk ?? 0) > 15e3) {\n      x.nqAsk = t;\n      engineGet(x.port, \"/api/cabin\", 1e4).then((b) => {\n        const d = JSON.parse(b.toString(\"utf-8\"));\n"
                 "        x.nqOk = Date.now(); x.nqAge = d.camera_error ? 0 : d.frame_age_s ?? 0;\n      }).catch(() => { });\n    }\n"
                 "    const deaf = t - Math.max(x.nqOk ?? 0, x.started + 18e4) > 12e4, still = (x.nqAge ?? 0) > 180;\n    if (t - x.started < 18e4 || !deaf && !still) return false;\n"
                 "    log.warn(`AI on ${id} is frozen (${deaf ? \"does not answer\" : `no picture for ${Math.round(x.nqAge)} s`}): restarting it`);\n    await this.stop(id);\n    return true;\n  }\n"
                 "  async watchdog() {\n    const nqT = Date.now(), nqSlept = nqT - (this.nqTick ?? nqT) > 6e4;\n    this.nqTick = nqT;\n    for (const [id, x] of [...this.procs]) {\n      const cr = this.crashes.get(id) ?? { n: 0, next: 0 };\n"
                 "      if (this.running(id) && await this.nqFrozen(id, x, nqSlept)) continue;\n      if (this.running(id)) {")
    js = one(js, "    error: engines.cabin.get(c.id)?.d?.camera_error ?? null\n  }));",
                 "    error: engines.cabin.get(c.id)?.d?.camera_error ?? null,\n    lost: (engines.cabin.get(c.id)?.d?.frame_age_s ?? 0) > 10\n  }));")
    # 57) Camera grid of a chosen day: the same rows as the report of that day, also from cameras that left the department since
    js = one(js, "  return { today: localDay(), departments: db.prepare(\"select id, name from departments order by name collate nocase\").all().map((dp) => {\n    const entries = [], list = [], pick = q.get(\"dept\");",
                 "  const asked = q.get(\"day\") ?? \"\", day = DAY.test(asked) && asked < localDay() ? asked : localDay(), past = day !== localDay();\n"
                 "  return { today: localDay(), day, nodept: past ? db.prepare(\"select count(*) as n from crossings where day = ? and dept_id is null and dir in ('in', 'out')\").get(day).n : 0, departments: db.prepare(\"select id, name from departments order by name collate nocase\").all().map((dp) => {\n    const entries = [], list = [], pick = q.get(\"dept\");")
    js = one(js, "    const mine = new Map(db.prepare(\"select id, camera_id || dir as k from crossings where day = ? and dept_id = ?\").all(localDay(), dp.id).map((x) => [x.id, x.k]));",
                 "    const rows = db.prepare(\"select id, camera_id, at, dir, name, line_name, photo, frame, checked from crossings where day = ? and dept_id = ? and dir in ('in', 'out')\").all(day, dp.id);\n"
                 "    const mine = new Map(rows.map((x) => [x.id, x.camera_id + x.dir]));")
    js = one(js, "    for (const c of all.filter((x) => x.settings.dept_id === dp.id)) {\n      const v = nqCamview({ query: new URLSearchParams({ cam: c.id, dir: c.settings.door }) });\n      if (v.cam?.id !== c.id) continue;   // camera switched off\n",
                 "    for (const c of all.filter((x) => x.settings.dept_id === dp.id)) {\n      const v = nqCamview({ query: new URLSearchParams({ cam: c.id, dir: c.settings.door, day }) });\n      if (v.cam?.id !== c.id) continue;   // camera switched off\n")
    js = one(js, "if (mine.has(e.id)) entries.push({ ...e, _cam: c.name });", "if (mine.has(e.id)) entries.push({ ...e, camera_id: c.id, _cam: c.name });")
    js = one(js, "    entries.sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : 0);\n    const r = nqDetail(new URLSearchParams({ dept: dp.id }));",
                 "    if (past) {\n"
                 "      const have = new Set(entries.map((e) => e.id)), left = rows.filter((x) => !have.has(x.id)), names = new Map(db.prepare(\"select id, name from cameras\").all().map((x) => [x.id, x.name]));\n"
                 "      for (const x of left) entries.push({ ...x, faces: [], face_name: null, _cam: names.get(x.camera_id) ?? \"Removed camera\" });\n"
                 "      for (const { camera_id: id, dir: door } of left) if (!list.some((c) => c.id === id && c.door === door))   // was the other door that day, or left the department\n"
                 "        list.push({ id, name: names.get(id) ?? \"Removed camera\", ai: false, ai_on: false, count_lines: [], door, totals: { in: num(id + \"in\"), out: num(id + \"out\") } });\n"
                 "    }\n"
                 "    entries.sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : 0);\n"
                 "    if (past) for (const c of list) c.last = entries.find((e) => e.camera_id === c.id && e.dir === c.door) ?? null;\n"
                 "    const r = nqDetail(new URLSearchParams({ dept: dp.id, from: day, to: day }));")
    # 58) Department report over more than one day: totals of each date, and each person's averages per day
    js = one(js, "function nqDetail(q) {",
"""// Averages over the days a person came: each day's first in and last out as the report of that day shows them
function nqDayStats(vs) {
  const by = {};
  for (const v of vs) {
    const d = by[v.day] ??= { in: null, out: null, now: false, min: 0, timed: false };
    if (v.in && (!d.in || v.in < d.in)) d.in = v.in;
    if (v.out && (v.how === "left" || v.how === "entry not seen") && (!d.out || v.out > d.out)) d.out = v.out;
    if (v.how === "inside now") d.now = true;
    if (v.in && v.out && (v.how === "left" || v.how.startsWith("auto-exit"))) { d.min += v.minutes; d.timed = true; }
  }
  const ds = Object.values(by), mm = (x) => Number(x.slice(11, 13)) * 60 + Number(x.slice(14, 16)), mean = (a) => a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null;
  const clock = (m) => m == null ? null : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const ins = ds.filter((d) => d.in).map((d) => mm(d.in)), outs = ds.filter((d) => d.out && !d.now).map((d) => mm(d.out)), mins = ds.filter((d) => d.timed).map((d) => d.min);
  return { days: ds.length, in: clock(mean(ins)), in_days: ins.length, out: clock(mean(outs)), out_days: outs.length, min: mean(mins), min_days: mins.length };
}
// Everyone (known and unknown) in and out on each date; over a month, only from the first to the last date with somebody
function nqByDay(ev, dep, from, to) {
  const m = {}, list = [], D = 864e5;
  for (const e of ev) if (e.dept_id === dep) (m[e.day] ??= { in: 0, out: 0 })[e.dir]++;
  let a = from, z = to;
  if ((Date.parse(to) - Date.parse(from)) / D > 31) { const k = Object.keys(m).sort(); if (!k.length) return []; a = k[0]; z = k[k.length - 1]; }
  for (let t = Date.parse(a); t <= Date.parse(z); t += D) { const day = new Date(t).toISOString().slice(0, 10); list.push({ day, in: m[day]?.in ?? 0, out: m[day]?.out ?? 0 }); }
  return list;
}
function nqDetail(q) {""")
    js = one(js, "    const p = people[name] ??= { name, visits: 0, minutes: 0, first_in: null, last_out: null };\n    p.visits++; visits++;",
                 "    const p = people[name] ??= { name, visits: 0, minutes: 0, first_in: null, last_out: null };\n    p.visits++; visits++; if (from !== to) (p.avg ??= []).push(v);")
    js = one(js, "  return { from, to, demo, dept_id: dep, dept: deps[dep], visits, unknown,",
                 "  for (const p of Object.values(people)) if (p.avg) p.avg = nqDayStats(p.avg);\n  return { from, to, demo, by_day: from === to ? null : nqByDay(ev, dep, from, to), dept_id: dep, dept: deps[dep], visits, unknown,")
    js = one(js, "  return { person, from, to, demo, dept_name:", "  for (const s of Object.values(sum)) s.avg = nqDayStats(visits.filter((v) => v.dept === s.dept));\n  return { person, from, to, demo, dept_name:")
    js = one(js, "function nqDeptBody(D) {",
"""function nqDaysIO(all) {
  if (!all.some((x) => x.in || x.out)) return `<p class="muted">Nobody came in or went out during this period.</p>`;
  const mx = Math.max(1, ...all.map((x) => Math.max(x.in, x.out))), sum = (k) => all.reduce((a, x) => a + x[k], 0), rows = [], few = all.length <= 16;
  const dt = (x, o) => new Date(x + "T12:00:00").toLocaleDateString("en-GB", o);
  const bar = (v, c) => `<i style="display:block;flex:0 1 26px;position:relative;height:${Math.round(v * 100 / mx)}%;background:${c};border-radius:2px 2px 0 0">${v ? `<b style="position:absolute;top:-13px;left:-4px;right:-4px;text-align:center;font-size:${few ? 7.5 : 6}pt;font-style:normal;color:#374151">${v}</b>` : ""}</i>`;
  const key = (c, t) => `<span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${c};vertical-align:-1px"></span> ${t}`;
  for (let k = 0; k < all.length; k += 31) {
    const L = all.slice(k, k + 31), pad = all.length > 31 ? "<span style=\\"flex:1\\"></span>".repeat(31 - L.length) : "";
    rows.push(`<div style="page-break-inside:avoid;margin-bottom:8px"><div style="display:flex;align-items:flex-end;gap:4px;height:110px;border-bottom:1px solid #d1d5db;padding-top:14px">` +
      L.map((x) => `<span style="flex:1;display:flex;justify-content:center;align-items:flex-end;gap:1px;height:100%">${bar(x.in, "#14b8a6")}${bar(x.out, "#f97316")}</span>`).join("") + pad + `</div><div class="hl">` +
      L.map((x, i) => `<span>${few ? dt(x.day, { weekday: "short" }) + "<br>" + dt(x.day, { day: "numeric", month: "short" }) : Number(x.day.slice(8)) + (!i || x.day.endsWith("-01") ? "<br>" + dt(x.day, { month: "short" }) : "")}</span>`).join("") + pad + `</div></div>`);
  }
  return `<p style="font-size:9pt;margin:2px 0 4px">${key("#14b8a6", "Coming in: " + sum("in"))} &nbsp;&nbsp; ${key("#f97316", "Going out: " + sum("out"))}</p>` + rows.join("");
}
const nqOf = (v, n, all) => v == null ? "–" : v + (n < all ? ` <span class="muted" style="font-size:8pt">(${n} of ${all} days)</span>` : "");
function nqPeopleRange(D) {
  return `<table><tr><th>Person</th><th class="num">Days came</th><th class="num">Total visits</th><th class="num">Total time</th><th>Avg time per day</th><th>Avg first in</th><th>Avg last out</th></tr>` +
    D.people.map(({ avg: a, ...p }) => `<tr><td>${nqEsc(p.name)}</td><td class="num">${a.days}</td><td class="num">${p.visits}</td><td class="num">${a.min_days ? nqHm(p.minutes) : "–"}</td><td>${nqOf(a.min == null ? null : nqHm(a.min), a.min_days, a.days)}</td><td>${nqOf(a.in, a.in_days, a.days)}</td><td>${nqOf(a.out, a.out_days, a.days)}</td></tr>`).join("") +
    `<tr><td><i>Unknown people</i></td><td></td><td class="num">${D.unknown}</td><td colspan="4"></td></tr></table><p class="muted" style="font-size:8.5pt">Averages are taken over each day's first in and last out. "–" = the person was not recognised at that door.</p>`;
}
function nqDeptBody(D) {""")
    js = one(js, "    `<h2>People coming in and going out by hour</h2>${nqHoursIO(D.hours, D.hours_out)}` +", "    (D.by_day ? `<h2>People coming in and going out by date</h2>${nqDaysIO(D.by_day)}` : `<h2>People coming in and going out by hour</h2>${nqHoursIO(D.hours, D.hours_out)}`) +")
    js = one(js, "(D.people.length || D.unknown ? `<table><tr><th>Person</th>", "(D.by_day && (D.people.length || D.unknown) ? nqPeopleRange(D) : D.people.length || D.unknown ? `<table><tr><th>Person</th>")
    js = one(js, "<th class=\"num\">Time</th><th>Share</th><th>First in</th><th>Last out</th></tr>`", "<th class=\"num\">Time</th><th>Share</th><th>${P.from === P.to ? \"First in\" : \"Avg first in\"}</th><th>${P.from === P.to ? \"Last out\" : \"Avg last out\"}</th></tr>`")
    js = one(js, "<td>${nqBar(s.minutes, mx)}</td><td>${nqDt(s.first_in)}</td><td>${nqDt(s.last_out)}</td>", "<td>${nqBar(s.minutes, mx)}</td><td>${P.from === P.to ? nqDt(s.first_in) : nqOf(s.avg.in, s.avg.in_days, s.avg.days)}</td><td>${P.from === P.to ? nqDt(s.last_out) : nqOf(s.avg.out, s.avg.out_days, s.avg.days)}</td>")
    # 59) who is inside now, with the time they came in (the list on the report page)
    js = one(js, "    if (v.how === \"inside now\") inside.push(name);", "    if (v.how === \"inside now\") { inside.push(name); inside_list.push({ name, in: v.in, minutes: v.minutes }); }")
    js = one(js, "  const hours = Array(24).fill(0), people = {}, inside = [];", "  const hours = Array(24).fill(0), people = {}, inside = [], inside_list = [];")
    js = one(js, "hours, hours_out, inside, people: Object.values(people)", "hours, hours_out, inside, inside_list: inside_list.sort((a, b) => a.in < b.in ? 1 : -1), people: Object.values(people)")
    return js


PATCHERS = {tuple(TARGET): patch_js, tuple(MAIN): patch_main}
files = []  # (node, bytes)


def walk(node, path):
    if "files" in node:
        for name, child in node["files"].items():
            walk(child, path + [name])
    elif "offset" in node:
        off, size = int(node["offset"]), int(node["size"])
        blob = data[base + off: base + off + size]
        if tuple(path) in PATCHERS:
            blob = PATCHERS[tuple(path)](blob.decode("utf-8")).encode("utf-8")
            bs = node.get("integrity", {}).get("blockSize", 4 * 1024 * 1024)
            node["integrity"] = {"algorithm": "SHA256", "hash": hashlib.sha256(blob).hexdigest(), "blockSize": bs,
                                 "blocks": [hashlib.sha256(blob[k:k + bs]).hexdigest() for k in range(0, max(len(blob), 1), bs)]}
            print("patched", "/".join(path), size, "->", len(blob))
        files.append((node, blob))


walk(header, [])
off = 0
for node, blob in files:
    node["offset"], node["size"] = str(off), len(blob)
    off += len(blob)

hj = json.dumps(header, separators=(",", ":")).encode("utf-8")
pad = (-len(hj)) % 4
pickle = struct.pack("<I", len(hj)) + hj + b"\0" * pad
out = struct.pack("<II", 4, len(pickle) + 4) + struct.pack("<I", len(pickle)) + pickle
with open(dst, "wb") as f:
    f.write(out)
    for _, blob in files:
        f.write(blob)
print("wrote", dst)
