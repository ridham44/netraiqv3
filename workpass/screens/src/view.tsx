import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { call, liveUrl, stillUrl } from "./api.ts";
import { t } from "./text.ts";
import type { Camera, Line, Point } from "./types.ts";
import { ask, Button, Choice, Dialog, Icon, say } from "./ui.tsx";

/** Picture of a camera: live (one open connection) or a fresh still every few seconds. */
export function Picture({ id, live, every = 3, size }: { id: string; live?: boolean; every?: number; size?: (w: number, h: number) => void }) {
  const [src, set] = useState<string | null>(null), [bad, setBad] = useState(false), [turn, setTurn] = useState(0);
  // ends the live connection at once when the picture goes away; a browser would keep it open, and has only a few
  const closing = useCallback((el: HTMLImageElement | null) => { if (el) return () => { el.src = "data:,"; }; }, []);
  useEffect(() => {
    let over = false, n = Date.now(), asked: HTMLImageElement | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    setBad(false); set(null);
    const next = () => {                                       // the shown picture stays until the new one has arrived
      if (document.hidden) { timer = setTimeout(next, 1000); return; }
      const i = asked = new Image(), url = stillUrl(id, ++n);
      i.onload = () => { if (over) return; set(i.src); setBad(false); size?.(i.naturalWidth, i.naturalHeight); if (live) set(liveUrl(id, n)); else timer = setTimeout(next, every * 1000); };
      i.onerror = () => { if (over) return; setBad(true); timer = setTimeout(next, 5000); };
      i.src = url;
    };
    next();
    return () => { over = true; clearTimeout(timer); if (asked) asked.src = "data:,"; };
  }, [id, live, turn]);
  return <div className="picture">
    {src && <img ref={closing} src={src} alt="" onError={() => { setBad(true); setTurn((n) => n + 1); }} />}
    {(bad || !src) && <p className="nopic"><Icon n="camera" size={22} />{bad ? t("No picture from this camera right now.") : t("Opening the camera…")}</p>}
  </div>;
}

const side = (l: { a: Point; b: Point }) => [-(l.b[1] - l.a[1]), l.b[0] - l.a[0]] as Point;
/** The arrow shows the way that is counted: in, or out at an Out camera. */
function Arrow({ l, w, h, out }: { l: Line; w: number; h: number; out: boolean }) {
  const u = Math.max(w, h) / 100, ax = l.a[0] * w, ay = l.a[1] * h, dx = l.b[0] * w - ax, dy = l.b[1] * h - ay, n = Math.hypot(dx, dy) || 1, s = l.in * (out ? -1 : 1), x = (-dy / n) * s, y = (dx / n) * s, mx = ax + dx / 2, my = ay + dy / 2, tx = mx + x * 7 * u, ty = my + y * 7 * u;
  const text = out ? t("Out") : t("In"), lx = Math.min(w - 4 * u, Math.max(4 * u, tx + x * 2.4 * u)), ly = Math.min(h - 2 * u, Math.max(2 * u, ty + y * 2.4 * u));
  return <g className={out ? "arrow out" : "arrow in"}>
    <path d={`M${mx} ${my}L${tx} ${ty}`} strokeWidth={0.5 * u} /><path className="head" d={`M${tx + x * 1.2 * u} ${ty + y * 1.2 * u}L${tx - y * u - x * u} ${ty + x * u - y * u}L${tx + y * u - x * u} ${ty - x * u - y * u}Z`} />
    <rect x={lx - 3 * u} y={ly - 1.5 * u} width={6 * u} height={3 * u} rx={1.5 * u} /><text x={lx} y={ly + 0.75 * u} fontSize={2 * u} textAnchor="middle">{text}</text>
  </g>;
}
export function Lines({ lines, w, h, out }: { lines: Line[]; w: number; h: number; out: boolean }) {
  const u = Math.max(w, h) / 100;
  return <svg className="lines" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">{lines.map((l) => <g key={l.id}>
    {l.checks?.map((c, i) => <path key={i} className="checkline" d={`M${c.a[0] * w} ${c.a[1] * h}L${c.b[0] * w} ${c.b[1] * h}`} strokeWidth={0.4 * u} />)}
    <path className={out ? "count out" : "count in"} d={`M${l.a[0] * w} ${l.a[1] * h}L${l.b[0] * w} ${l.b[1] * h}`} strokeWidth={0.6 * u} /><Arrow l={l} w={w} h={h} out={out} />
  </g>)}</svg>;
}

type Grab = { line: number; check: number; end: "a" | "b" | "both" };
/** Live picture of one camera, and its counting lines, which can be moved with the mouse or the arrow keys. */
export function CameraDialog({ cam, edit: first, onClose }: { cam: Camera; edit?: boolean; onClose: () => void }) {
  const [edit, setEdit] = useState(!!first), [lines, set] = useState<Line[]>(cam.lines), [pick, setPick] = useState(0), [dim, setDim] = useState({ w: 1280, h: 720 }), svg = useRef<SVGSVGElement>(null), grab = useRef<(Grab & { at: Point }) | null>(null);
  const changed = JSON.stringify(lines) !== JSON.stringify(cam.lines), out = cam.door === "out", l = lines[pick], { w, h } = dim, u = Math.max(w, h) / 100, lim = (n: number) => Math.min(1, Math.max(0, n));
  const leave = async () => { if (!changed || await ask(t("Close without saving the lines?"), t("Close without saving"))) onClose(); };
  const at = (e: PointerEvent): Point => { const r = svg.current!.getBoundingClientRect(); return [lim((e.clientX - r.left) / r.width), lim((e.clientY - r.top) / r.height)]; };
  const move = (g: Grab, dx: number, dy: number) => set((all) => all.map((x, i) => {
    if (i !== g.line) return x;
    const shift = <T extends { a: Point; b: Point }>(s: T): T => {
      const ends = g.end === "both" ? (["a", "b"] as const) : ([g.end] as const), c = { ...s };
      if (g.end === "both") { dx = Math.min(1 - Math.max(s.a[0], s.b[0]), Math.max(-Math.min(s.a[0], s.b[0]), dx)); dy = Math.min(1 - Math.max(s.a[1], s.b[1]), Math.max(-Math.min(s.a[1], s.b[1]), dy)); }
      for (const k of ends) c[k] = [lim(s[k][0] + dx), lim(s[k][1] + dy)];
      return c;
    };
    return g.check < 0 ? shift(x) : { ...x, checks: x.checks!.map((c, k) => (k === g.check ? shift(c) : c)) };
  }));
  const down = (g: Grab) => (e: PointerEvent) => { e.preventDefault(); setPick(g.line); grab.current = { ...g, at: at(e) }; svg.current!.setPointerCapture(e.pointerId); };
  const keys = (g: Grab) => (e: KeyboardEvent) => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (d) { e.preventDefault(); setPick(g.line); move(g, d[0] * 0.005, d[1] * 0.005); } };
  const handles = (g: { line: number; check: number }, s: { a: Point; b: Point }) => <>
    <path className="hit" d={`M${s.a[0] * w} ${s.a[1] * h}L${s.b[0] * w} ${s.b[1] * h}`} strokeWidth={3 * u} onPointerDown={down({ ...g, end: "both" })} />
    {(["a", "b"] as const).map((k) => <circle key={k} className={g.check < 0 ? "handle" : "handle checkline"} cx={s[k][0] * w} cy={s[k][1] * h} r={1.1 * u} strokeWidth={0.35 * u} tabIndex={0} role="button" aria-label={t("End of the line")} onPointerDown={down({ ...g, end: k })} onKeyDown={keys({ ...g, end: k })} />)}
  </>;
  const put = (p: Partial<Line>) => set((all) => all.map((x, i) => (i === pick ? { ...x, ...p } : x)));
  const add = () => { const n = lines.length + 1; set([...lines, { id: `l${Date.now().toString(36)}`, name: t("Line {n}", { n }), a: [0.25, 0.6], b: [0.75, 0.6], in: 1 }]); setPick(lines.length); };
  const addCheck = () => { const [x, y] = side(l), n = Math.hypot(x, y) || 1, d = 0.1 * (1 + (l.checks?.length ?? 0)) * l.in, f = (p: Point): Point => [lim(p[0] + (x / n) * d), lim(p[1] + (y / n) * d)]; put({ checks: [...(l.checks ?? []), { a: f(l.a), b: f(l.b) }] }); };
  const save = async () => { await call("PATCH", `/api/cameras/${cam.id}`, { lines }); say("Lines saved. They count from now on."); onClose(); };
  return <Dialog wide title={cam.name} onClose={leave} sub={edit ? t("Drag the ends of a line, or the whole line. The arrow shows which way is counted.") : undefined}
    foot={edit ? <><Button onClick={leave}>{t("Cancel")}</Button><Button kind="main" disabled={!changed} onClick={save}>{t("Save lines")}</Button></> : <Button icon="line" onClick={() => setEdit(true)}>{t("Edit counting lines")}</Button>}>
    <div className={edit ? "editor" : ""}>
      <div className="stage" style={{ aspectRatio: `${w} / ${h}`, maxWidth: `calc(68vh * ${w / h})` }}>
        <Picture id={cam.id} live size={(a, b) => setDim({ w: a, h: b })} />
        <Lines lines={lines} w={w} h={h} out={out} />
        {edit && <svg ref={svg} className="lines touch" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none"
          onPointerMove={(e) => { const g = grab.current; if (!g) return; const p = at(e); move(g, p[0] - g.at[0], p[1] - g.at[1]); g.at = p; }} onPointerUp={() => { grab.current = null; }} onPointerCancel={() => { grab.current = null; }}>
          {lines.map((x, i) => <g key={x.id} className={i === pick ? "on" : ""}>{handles({ line: i, check: -1 }, x)}{x.checks?.map((c, k) => <g key={k}>{handles({ line: i, check: k }, c)}</g>)}</g>)}
        </svg>}
      </div>
      {edit && <aside>
        {lines.length > 1 && <Choice label={t("Line")} value={String(pick)} set={(v) => setPick(Number(v))} options={lines.map((x, i) => [String(i), x.name])} />}
        {l ? <>
          <label className="field"><span>{t("Name of the line")}</span><input value={l.name} maxLength={40} onChange={(e) => put({ name: e.target.value })} /></label>
          <Button icon="swap" onClick={() => put({ in: l.in === 1 ? -1 : 1 })}>{t("Turn the arrow round")}</Button>
          <section><h4>{t("Check lines")}</h4><p className="dim">{t("With check lines, a person is counted only after walking over all of them in one direction.")}</p>
            {l.checks?.map((_, k) => <div className="row" key={k}><span className="swatch" />{t("Check line {n}", { n: k + 1 })}<Button kind="quiet" icon="trash" aria-label={t("Remove check line {n}", { n: k + 1 })} onClick={() => put({ checks: l.checks!.filter((_, j) => j !== k) })} /></div>)}
            <Button icon="plus" disabled={(l.checks?.length ?? 0) >= 4} onClick={addCheck}>{t("Add a check line")}</Button></section>
          <Button kind="quiet" icon="trash" onClick={() => { set(lines.filter((_, i) => i !== pick)); setPick(0); }}>{t("Remove this line")}</Button>
        </> : <p className="dim">{t("This camera has no counting line yet. Without one, people are only seen, not counted.")}</p>}
        <Button icon="plus" disabled={lines.length >= 8} onClick={add}>{t("Add a counting line")}</Button>
      </aside>}
    </div>
  </Dialog>;
}
