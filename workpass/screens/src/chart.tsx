import { dayName, t } from "./text.ts";

/** Coming in above the line, going out below it, on one scale. Used for the hours of a day and for the days of a period. */
export function InOut({ rows, label, tall }: { rows: { key: string; name: string; full: string; in: number; out: number }[]; label: string; tall?: boolean }) {
  const top = Math.max(1, ...rows.map((r) => r.in)), low = Math.max(1, ...rows.map((r) => r.out)), all = top + low, every = Math.ceil(rows.length / 16), many = rows.length > 24;
  return <figure className={`inout ${tall ? "tall" : ""}`}>
    <figcaption><span className="key in">{t("Coming in")}</span><span className="key out">{t("Going out")}</span></figcaption>
    <div className="bars" aria-hidden="true">
      {rows.map((r, i) => <div className="col" key={r.key} tabIndex={-1}>
        <div className="up" style={{ flexGrow: top / all }}>{r.in > 0 && <b style={{ height: `${(r.in / top) * 100}%` }}>{many ? null : <i>{r.in}</i>}</b>}</div>
        <div className="down" style={{ flexGrow: low / all }}>{r.out > 0 && <b style={{ height: `${(r.out / low) * 100}%` }}>{many ? null : <i>{r.out}</i>}</b>}</div>
        <span className="name">{i % every === 0 ? r.name : ""}</span>
        <span className="tip"><strong>{r.full}</strong><span className="key in">{r.in}</span><span className="key out">{r.out}</span></span>
      </div>)}
    </div>
    <table className="sr"><caption>{label}</caption><thead><tr><th>{t("Time")}</th><th>{t("Coming in")}</th><th>{t("Going out")}</th></tr></thead><tbody>{rows.filter((r) => r.in || r.out).map((r) => <tr key={r.key}><th>{r.full}</th><td>{r.in}</td><td>{r.out}</td></tr>)}</tbody></table>
  </figure>;
}
/** Hours from the first to the last one with somebody, at least the office hours. */
export function hourRows(ins: number[], outs: number[], office = { from: "09:00", to: "19:00" }) {
  const used = ins.map((n, h) => (n || outs[h] ? h : -1)).filter((h) => h >= 0), a = Math.min(Number(office.from.slice(0, 2)), ...used), z = Math.max(Number(office.to.slice(0, 2)), ...used), p = (h: number) => String(h).padStart(2, "0");
  return Array.from({ length: z - a + 1 }, (_, i) => a + i).map((h) => ({ key: p(h), name: p(h), full: `${p(h)}:00–${p(h + 1)}:00`, in: ins[h], out: outs[h] }));
}
export const dayRows = (list: { day: string; in: number; out: number }[]) => list.map((d) => ({ key: d.day, name: dayName(d.day, false), full: dayName(d.day), in: d.in, out: d.out }));
