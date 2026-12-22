// --- Department report as PDF: same data as the report page, whole report for the chosen view ---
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
