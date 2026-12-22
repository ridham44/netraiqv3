"""Build printable HTML person reports from the exported demo CSVs.
usage: person_pdf.py <csv folder> <out folder> "Name 1" "Name 2" ...
"""
import csv, html, os, sys
from collections import OrderedDict
from datetime import date

src, out, names = sys.argv[1], sys.argv[2], sys.argv[3:]
os.makedirs(out, exist_ok=True)
E = html.escape


def hm(m):
    m = int(m or 0)
    return f"{m // 60}h {m % 60:02d}m" if m >= 60 else f"{m}m"


def nice_day(d):
    y, mo, dd = map(int, d.split("-"))
    return date(y, mo, dd).strftime("%a %d %b")


CSS = """
@page { size: A4; margin: 14mm 14mm 16mm; }
* { box-sizing: border-box; }
body { font-family: 'Segoe UI', Arial, sans-serif; color: #1f2937; font-size: 10.5pt; margin: 0; }
.top { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid #0f766e; padding-bottom: 8px; }
.brand { color: #0f766e; font-weight: 700; letter-spacing: .5px; font-size: 10pt; }
h1 { margin: 2px 0 0; font-size: 22pt; }
.meta { text-align: right; color: #6b7280; font-size: 9.5pt; }
.demo { margin: 10px 0 14px; background: #fef3c7; border: 1px solid #f59e0b; color: #92400e; padding: 6px 10px; border-radius: 6px; font-size: 9pt; }
.tiles { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 16px; }
.tile { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 10px; background: #f9fafb; }
.tile b { display: block; font-size: 15pt; color: #111827; }
.tile span { font-size: 8.5pt; color: #6b7280; text-transform: uppercase; letter-spacing: .4px; }
h2 { font-size: 12pt; margin: 16px 0 6px; color: #0f766e; }
table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
th { text-align: left; background: #f3f4f6; color: #374151; font-weight: 600; padding: 5px 7px; border-bottom: 1px solid #d1d5db; }
td { padding: 4px 7px; border-bottom: 1px solid #eef0f2; }
tr { page-break-inside: avoid; }
.num { text-align: right; }
.bar { background: #e5e7eb; border-radius: 3px; height: 9px; width: 140px; display: inline-block; vertical-align: middle; }
.bar i { display: block; height: 9px; border-radius: 3px; background: #14b8a6; }
.day td { background: #f0fdfa; font-weight: 600; border-top: 1px solid #99f6e4; }
.tag { font-size: 8.5pt; padding: 1px 6px; border-radius: 10px; background: #e5e7eb; color: #374151; white-space: nowrap; }
.tag.auto { background: #dbeafe; color: #1e40af; }
.tag.open { background: #fee2e2; color: #991b1b; }
.tag.now { background: #dcfce7; color: #166534; }
.foot { margin-top: 18px; color: #9ca3af; font-size: 8pt; border-top: 1px solid #e5e7eb; padding-top: 6px; }
"""


def tag(how):
    cls = "auto" if how.startswith("auto-exit") else "now" if how == "inside now" else "open" if "day end" in how or "not seen" in how else ""
    return f'<span class="tag {cls}">{E(how)}</span>'


for name in names:
    rows = list(csv.reader(open(os.path.join(src, f"Person - {name}.csv"), encoding="utf-8-sig")))
    period = rows[1][1]
    i_sum = next(i for i, r in enumerate(rows) if r[:1] == ["Summary"])
    i_vis = next(i for i, r in enumerate(rows) if r[:1] == ["Visits"])
    summary = [r for r in rows[i_sum + 2:i_vis] if r and r[0]]
    visits = [r for r in rows[i_vis + 2:] if r and r[0]]

    total_min = sum(int(r[4] or 0) for r in visits)
    days = OrderedDict()
    for r in visits:
        days.setdefault(r[0], []).append(r)
    closed = [int(r[4]) for r in visits if r[5] in ("left",) or r[5].startswith("auto-exit")]
    avg = round(sum(closed) / len(closed)) if closed else 0
    top = max(summary, key=lambda s: int(s[2] or 0))[0] if summary else "-"
    max_min = max((int(s[2] or 0) for s in summary), default=1) or 1

    tiles = "".join(f'<div class="tile"><b>{E(str(v))}</b><span>{k}</span></div>' for k, v in [
        ("Visits", len(visits)), ("Time in departments", hm(total_min)), ("Days present", len(days)),
        ("Most time in", top), ("Average stay", hm(avg))])

    dept_rows = "".join(
        f"<tr><td>{E(s[0])}</td><td class='num'>{s[1]}</td><td class='num'>{hm(s[2])}</td>"
        f"<td><span class='bar'><i style='width:{int(s[2] or 0) * 100 // max_min}%'></i></span></td>"
        f"<td>{E(s[3][5:])}</td><td>{E(s[4][5:])}</td></tr>"
        for s in sorted(summary, key=lambda s: -int(s[2] or 0)))

    day_rows = ""
    for d, vs in days.items():
        first = vs[0][2]
        last = vs[-1][3]
        mins = sum(int(v[4] or 0) for v in vs)
        day_rows += (f"<tr class='day'><td colspan='3'>{nice_day(d)}</td><td class='num'>{hm(mins)}</td>"
                     f"<td>first in {first} &middot; " + (f"last out {E(last)}" if last else "still inside") + "</td></tr>")
        for v in vs:
            day_rows += (f"<tr><td style='padding-left:16px'>{E(v[1])}</td><td>{v[2]}</td><td>{v[3] or '-'}</td>"
                         f"<td class='num'>{hm(v[4])}</td><td>{tag(v[5])}</td></tr>")

    doc = f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>Person report - {E(name)}</title><style>{CSS}</style></head><body>
<div class="top"><div><div class="brand">NETRAIQ &middot; WORK24</div><h1>{E(name)}</h1><div>Person report &middot; department visits</div></div>
<div class="meta">Period<br><b style="color:#111827">{E(period)}</b></div></div>
<div class="demo">DEMO REPORT: made-up data to show what the report looks like. Not real attendance.</div>
<div class="tiles">{tiles}</div>
<h2>Time by department</h2>
<table><tr><th>Department</th><th class="num">Visits</th><th class="num">Time</th><th>Share</th><th>First in</th><th>Last out</th></tr>{dept_rows}</table>
<h2>Day by day</h2>
<table><tr><th>Department</th><th>In</th><th>Out</th><th class="num">Time</th><th>How the visit ended</th></tr>{day_rows}</table>
<div class="foot">"auto-exit" = the exit was not seen, so the visit ended when the person was seen entering another department.
"still inside at day end" = no exit seen that day; the visit counts 0 minutes. Average stay uses finished visits only.</div>
</body></html>"""
    p = os.path.join(out, f"Person report - {name}.html")
    open(p, "w", encoding="utf-8").write(doc)
    print(p)
