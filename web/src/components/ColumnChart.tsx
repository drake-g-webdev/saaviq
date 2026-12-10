import { useEffect, useRef, useState } from "react";

/**
 * Single-series column chart (validated brand orange #d97c00 on white, ≥3:1).
 * 4px rounded data-ends, ≤24px columns, hairline grid, hover tooltip,
 * optional horizontal target line, value label on the latest column only.
 */
export default function ColumnChart({ data, format, tickFormat, target, targetLabel, height = 220, color = "var(--orange-deep)", ariaLabel }: {
  data: { label: string; value: number | null; tip?: string }[];
  format: (n: number) => string;
  tickFormat?: (n: number) => string;
  target?: number;
  targetLabel?: string;
  height?: number;
  color?: string;
  ariaLabel: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    // Draw at the container's real pixel width so text stays 11px at any size.
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = height, padL = 52, padR = 12, padT = 18, padB = 26;
  const vals = data.map((d) => d.value ?? 0);
  const maxV = Math.max(target ?? 0, ...vals, 0);
  const step = niceStep(maxV / 4 || 1);
  const top = Math.max(step, Math.ceil(maxV / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / top);
  const band = (W - padL - padR) / Math.max(1, data.length);
  const bw = Math.min(24, band * 0.6);
  const tf = tickFormat ?? format;
  const lastIdx = data.map((d) => d.value).lastIndexOf(data.filter((d) => d.value !== null).at(-1)?.value ?? null);
  const labelEvery = Math.ceil(data.length / Math.max(2, Math.floor((W - padL) / 70)));

  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
        {ticks.map((t) => (
          <g key={t}>
            <line className={t === 0 ? "base-line" : "grid-line"} x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} />
            <text className="tick" x={padL - 8} y={y(t) + 4} textAnchor="end">{tf(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = padL + band * i + band / 2;
          const v = d.value ?? 0;
          const h = Math.max(0, y(0) - y(v));
          const r = Math.min(4, h);
          const x0 = cx - bw / 2;
          return (
            <g key={i}>
              {d.value !== null && h > 0 && (
                <path className={`mark ${hover === i ? "hover" : ""}`} fill={color}
                  d={`M${x0},${y(0)} V${y(v) + r} Q${x0},${y(v)} ${x0 + r},${y(v)} H${x0 + bw - r} Q${x0 + bw},${y(v)} ${x0 + bw},${y(v) + r} V${y(0)} Z`} />
              )}
              {i === lastIdx && d.value !== null && (
                <text className="val-label num" x={cx} y={y(v) - 6} textAnchor="middle">{format(v)}</text>
              )}
              {i % labelEvery === 0 && <text className="tick" x={cx} y={H - 8} textAnchor="middle">{d.label}</text>}
              <rect className="hit" x={padL + band * i} y={padT} width={band} height={H - padT - padB} onMouseEnter={() => setHover(i)} />
            </g>
          );
        })}
        {target !== undefined && (
          <g>
            <line className="target" x1={padL} x2={W - padR} y1={y(target)} y2={y(target)} />
            <text className="target-label" x={padL + 4} y={y(target) - 5} textAnchor="start">{targetLabel}</text>
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ left: `${((padL + band * hover + band / 2) / W) * 100}%`, top: `${(y(data[hover].value ?? 0) / H) * 100}%` }}>
          {data[hover].tip ?? data[hover].label}: <b>{data[hover].value === null ? "no data" : format(data[hover].value!)}</b>
        </div>
      )}
    </div>
  );
}

function niceStep(raw: number) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
