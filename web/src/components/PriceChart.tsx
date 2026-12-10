import { useEffect, useRef, useState } from "react";

/**
 * Single-series price line over real time (x spaced by date). 2px line, 8px markers with a white ring,
 * hairline grid, crosshair + tooltip on hover, value label on the latest point only. No legend (one series).
 */
export default function PriceChart({ points, format, ariaLabel, height = 200 }: {
  points: { date: string; value: number; tip?: string }[]; format: (n: number) => string; ariaLabel: string; height?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pts = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const H = height, padL = 60, padR = 56, padT = 16, padB = 26;
  const t = pts.map((p) => Date.parse(p.date));
  const t0 = Math.min(...t), t1 = Math.max(...t);
  const span = t1 - t0 || 86_400_000;
  const x = (ms: number) => padL + ((ms - (t1 === t0 ? t0 - span / 2 : t0)) / span) * (W - padL - padR);
  const vals = pts.map((p) => p.value);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.15 || hi * 0.1 || 1;
  lo = Math.max(0, lo - pad); hi = hi + pad;
  const y = (v: number) => padT + (H - padT - padB) * (1 - (v - lo) / (hi - lo));
  const ticks = [lo, (lo + hi) / 2, hi];
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(t[i])},${y(p.value)}`).join(" ");
  const fmtDate = (s: string) => new Date(s + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const xLabels = pts.length <= 1 ? [0] : [0, pts.length - 1];

  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}
      onMouseMove={(e) => {
        const r = ref.current!.getBoundingClientRect();
        const mx = ((e.clientX - r.left) / r.width) * W;
        let best = 0;
        pts.forEach((_, i) => { if (Math.abs(x(t[i]) - mx) < Math.abs(x(t[best]) - mx)) best = i; });
        setHover(best);
      }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
        {ticks.map((v, i) => (
          <g key={i}>
            <line className={i === 0 ? "base-line" : "grid-line"} x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} />
            <text className="tick" x={padL - 8} y={y(v) + 4} textAnchor="end">{format(v)}</text>
          </g>
        ))}
        {hover !== null && <line className="grid-line" style={{ stroke: "#999" }} x1={x(t[hover])} x2={x(t[hover])} y1={padT} y2={H - padB} />}
        <path className="line" d={d} />
        {pts.map((p, i) => <circle key={i} className="dot" cx={x(t[i])} cy={y(p.value)} r={hover === i ? 5.5 : 4} />)}
        <text className="val-label num" x={x(t[pts.length - 1]) + 8} y={y(pts[pts.length - 1].value) + 4} textAnchor="start">{format(pts[pts.length - 1].value)}</text>
        {xLabels.map((i) => <text key={i} className="tick" x={x(t[i])} y={H - 8} textAnchor={pts.length > 1 ? (i === 0 ? "start" : "end") : "middle"}>{fmtDate(pts[i].date)}</text>)}
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ left: `${(x(t[hover]) / W) * 100}%`, top: `${(y(pts[hover].value) / H) * 100}%` }}>
          {fmtDate(pts[hover].date)}{pts[hover].tip ? ` · ${pts[hover].tip}` : ""}: <b>{format(pts[hover].value)}</b>
        </div>
      )}
    </div>
  );
}
