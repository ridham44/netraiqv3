// Hero preview chart: illustrative occupancy 9:00 to 21:00, drawn as the same SVG the old script built.
const PTS = [4, 9, 22, 34, 40, 38, 30, 41, 44, 39, 30, 18, 8];
const W = 300, H = 110, MAX = 50;

export default function OccupancyChart() {
  const step = W / (PTS.length - 1);
  const xy = PTS.map((v, i) => [i * step, H - (v / MAX) * H] as const);
  let d = `M${xy[0][0]},${xy[0][1]}`;
  for (let i = 1; i < xy.length; i++) {
    const [x0, y0] = xy[i - 1], [x1, y1] = xy[i], cx = (x0 + x1) / 2;
    d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
  }
  const [lx, ly] = xy[8];
  return (
    <svg viewBox="0 0 300 110" preserveAspectRatio="none" id="occ">
      <defs>
        <linearGradient id="occg" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--series-1)" stopOpacity=".35" />
          <stop offset="1" stopColor="var(--series-1)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="var(--line)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
      ))}
      <path d={`${d} L${W},${H} L0,${H} Z`} fill="url(#occg)" />
      <path d={d} fill="none" stroke="var(--series-1)" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <line x1={lx} x2={lx} y1="0" y2={H} stroke="var(--accent)" strokeOpacity=".35" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
      <circle cx={lx} cy={ly} r="4" fill="var(--panel)" stroke="var(--series-1)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
