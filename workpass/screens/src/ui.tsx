import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { photo } from "./api.ts";
import { dayName, plus, t, today } from "./text.ts";

const ICONS: Record<string, string> = {
  doors: "M4 21h16M6 21V4l8-1v18M14 5h4v16M11 12v.01", people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20c.6-3.6 3-5.5 6.5-5.5s5.900 1.900 6.500 5.500M16 4.500a3.500 3.500 0 0 1 0 6.300M18.500 14.900c1.700.9 2.700 2.600 3 5.100",
  report: "M5 21V10M12 21V3M19 21v-7", staff: "M4 4h16v16H4zM12 11.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5ZM7.500 17c.5-2.300 2-3.500 4.500-3.500s4 1.200 4.500 3.500", camera: "M3 7h12v10H3zM15 11l6-3v8l-6-3",
  health: "M3 12h4l2.500-6 4 12 2.500-6h5", settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5ZM9 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z",
  left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7", close: "M6 6l12 12M18 6L6 18", check: "M5 12.500l4.500 4.500L19 7", plus: "M12 5v14M5 12h14", trash: "M4 7h16M9 7V4h6v3M6.500 7l1 13h9l1-13M10 11v5M14 11v5", edit: "M4 20l1-4L16.500 4.500l3 3L8 19z",
  lock: "M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3", warn: "M12 4l9 16H3zM12 10v4M12 17v.01", line: "M5 19L19 5M5 19a1.500 1.500 0 1 0 0-.01M19 5a1.500 1.500 0 1 0 0-.01", refresh: "M20 11a8 8 0 1 0-1 5M20 5v6h-6", swap: "M7 4v16M7 4L3.500 7.500M7 4l3.500 3.500M17 20V4M17 20l-3.500-3.500M17 20l3.500-3.500",
  search: "M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13ZM15.500 15.500L20 20", hide: "M4 4l16 16M9.500 6.500C15 5 19 8 21 12a14 14 0 0 1-2.500 3.300M6 8.500A13 13 0 0 0 3 12c2 4 6 7 11 5.500", folder: "M3 6h6l2 2h10v11H3z", pause: "M8 5v14M16 5v14", play: "M8 5l11 7-11 7z",
};
export function Icon({ n, size = 18 }: { n: string; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[n]} /></svg>;
}

type Act = () => unknown;
export function Button({ kind = "", icon, children, onClick, disabled, ...rest }: { kind?: "" | "main" | "bad" | "quiet"; icon?: string; onClick?: Act } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick">) {
  const [busy, set] = useState(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const go = onClick && (async () => { const r = onClick(); if (r instanceof Promise) { set(true); try { await r; } catch (e) { say((e as Error).message, true); } if (alive.current) set(false); } });
  return <button type="button" className={`btn ${kind} ${children ? "" : "square"}`} disabled={disabled || busy} aria-busy={busy || undefined} onClick={go} {...rest}>{icon && <Icon n={icon} size={children ? 16 : 18} />}{children}</button>;
}

// ---- short messages and questions, from anywhere
type Note = { n: number; text: string; bad: boolean };
type Question = { text: string; yes: string; bad: boolean; done: (ok: boolean) => void };
let notes: (x: Note) => void = () => {}, questions: (x: Question) => void = () => {}, count = 0;
export const say = (text: string, bad = false) => notes({ n: ++count, text: t(text), bad });
export const ask = (text: string, yes: string, bad = true) => new Promise<boolean>((done) => questions({ text, yes, bad, done }));
export function Messages() {
  const [all, set] = useState<Note[]>([]), [x, setX] = useState<Question | null>(null);
  useEffect(() => {
    notes = (m) => { set((a) => [...a.slice(-2), m]); setTimeout(() => set((a) => a.filter((y) => y.n !== m.n)), m.bad ? 9000 : 4000); };
    questions = setX;
  }, []);
  const end = (ok: boolean) => { x?.done(ok); setX(null); };
  return <>
    {x && <Dialog title={x.text} onClose={() => end(false)} small foot={<><Button onClick={() => end(false)}>{t("Cancel")}</Button><Button kind={x.bad ? "bad" : "main"} onClick={() => end(true)} autoFocus>{x.yes}</Button></>} />}
    <Notes all={all} />
  </>;
}
/** Shown in the top layer, so that an open dialog does not cover it. */
function Notes({ all }: { all: Note[] }) {
  const r = useRef<HTMLDivElement>(null);
  useEffect(() => { const e = r.current; if (!e) return; if (e.matches(":popover-open")) e.hidePopover(); if (all.length) e.showPopover(); }, [all]);
  return <div ref={r} popover="manual" className="notes" role="status">{all.map((m) => <p key={m.n} className={m.bad ? "bad" : ""}><Icon n={m.bad ? "warn" : "check"} size={16} />{m.text}</p>)}</div>;
}

export function Dialog({ title, sub, onClose, children, foot, wide, small, onKey }: { title: string; sub?: ReactNode; onClose: () => void; children?: ReactNode; foot?: ReactNode; wide?: boolean; small?: boolean; onKey?: (k: string) => void }) {
  const r = useRef<HTMLDialogElement>(null), press = useRef(false);
  useEffect(() => { const d = r.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  return <dialog ref={r} className={`${wide ? "wide" : ""} ${small ? "small" : ""}`} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}
    onPointerDown={(e) => { press.current = e.target === r.current; }} onClick={(e) => { if (press.current && e.target === r.current) onClose(); }}
    onKeyDown={(e) => { if (!/INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) onKey?.(e.key); }}>
    <div className="sheet">
      <header><div><h2>{title}</h2>{sub && <p className="dim">{sub}</p>}</div><button type="button" className="btn square quiet" aria-label={t("Close")} onClick={onClose}><Icon n="close" /></button></header>
      {children && <div className="inner">{children}</div>}
      {foot && <footer>{foot}</footer>}
    </div>
  </dialog>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
export function Switch({ on, set, label, hint, disabled }: { on: boolean; set: (v: boolean) => unknown; label: string; hint?: string; disabled?: boolean }) {
  return <label className="switch"><input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} /><i /><span>{label}{hint && <small>{hint}</small>}</span></label>;
}
export function Choice<T extends string>({ value, set, options, label }: { value: T; set: (v: T) => unknown; options: [T, string][]; label: string }) {
  return <div className="choice" role="group" aria-label={label}>{options.map(([v, text]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => v !== value && set(v)}>{text}</button>)}</div>;
}
export function Pic({ file, alt = "", className = "" }: { file: string | null; alt?: string; className?: string }) {
  const [gone, set] = useState<string | null>(null);
  if (!file || gone === file) return <span className={`pic none ${className}`}><Icon n="people" size={26} /></span>;
  return <img className={`pic ${className}`} src={photo(file)} alt={alt} loading="lazy" decoding="async" onError={() => set(file)} />;
}
export function DayNav({ day, set }: { day: string; set: (d: string) => void }) {
  const now = today();
  return <div className="daynav">
    <Button icon="left" aria-label={t("Day before")} onClick={() => set(plus(day, -1))} />
    <label><span>{day === now ? t("Today") : day === plus(now, -1) ? t("Yesterday") : dayName(day)}</span><input type="date" aria-label={t("Date")} value={day} max={now} onClick={(e) => e.currentTarget.showPicker()} onChange={(e) => e.target.value && set(e.target.value > now ? now : e.target.value)} /></label>
    <Button icon="right" aria-label={t("Next day")} disabled={day >= now} onClick={() => set(plus(day, 1))} />
    {day !== now && <Button onClick={() => set(now)}>{t("Today")}</Button>}
  </div>;
}
export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return <div className="empty"><Icon n={icon} size={30} /><h3>{title}</h3>{children}</div>;
}
export const Trouble = ({ text, again }: { text: string; again: () => unknown }) => <Empty icon="warn" title={t(text)}><Button icon="refresh" onClick={again}>{t("Try again")}</Button></Empty>;
export const Way = ({ dir }: { dir: string }) => <span className={`way ${dir}`}>{dir === "in" ? t("In") : dir === "out" ? t("Out") : t("Seen")}</span>;
/** The title of a page, and its controls in one line. */
export const Top = ({ title, children }: { title: string; children?: ReactNode }) => <header className="top"><h1>{title}</h1><div className="tools">{children}</div></header>;
