import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/** Categorical slots in fixed order (validated reference palette), set in style.css for light and dark. */
export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)'];
const fmtDate = (t: number, span: number) => new Date(t).toLocaleDateString(undefined, span < 200 * 864e5 ? { day: 'numeric', month: 'short' } : { month: 'short', year: 'numeric' });
const niceStep = (span: number, n = 4) => { const raw = span / n, p = 10 ** Math.floor(Math.log10(raw || 1)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? p; };
const ticks = (lo: number, hi: number) => { const s = niceStep(hi - lo); const out: number[] = []; for (let v = Math.ceil(lo / s) * s; v <= hi + 1e-9; v += s) out.push(Math.round(v * 100) / 100); return out; };

export function ChartFrame({ title, note, children, legend }: { title: string; note?: ReactNode; children: ReactNode; legend?: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <figure className="chart">
      <figcaption><h3>{title}</h3>{note && <p className="muted">{note}</p>}</figcaption>
      {legend && legend.length > 1 && <ul className="legend">{legend.map((l) => <li key={l.label}><span className={l.dashed ? 'key line' : 'key'} style={{ background: l.color }} />{l.label}</li>)}</ul>}
      {children}
    </figure>
  );
}

export interface Series { label: string; color: string; points: { t: number; v: number }[]; dots?: boolean; faint?: boolean }

/** Time series with a crosshair tooltip. One y axis only. */
export function LineChart({ series, height = 220, yLabel, yMin, yMax, format = (v: number) => String(Math.round(v)) }: { series: Series[]; height?: number; yLabel: string; yMin?: number; yMax?: number; format?: (v: number) => string }) {
  const W = 640, H = height, L = 44, R = 16, T = 12, B = 28;
  const all = series.flatMap((s) => s.points);
  const [hover, setHover] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const id = useId();
  if (all.length < 2) return <p className="muted">Not enough games yet.</p>;
  const t0 = Math.min(...all.map((p) => p.t)), t1 = Math.max(...all.map((p) => p.t));
  let lo = yMin ?? Math.min(...all.map((p) => p.v)), hi = yMax ?? Math.max(...all.map((p) => p.v));
  if (hi - lo < 10) { lo -= 5; hi += 5; }
  const pad = (hi - lo) * 0.08; if (yMin === undefined) lo -= pad; if (yMax === undefined) hi += pad;
  const x = (t: number) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const xt = Array.from({ length: 4 }, (_, i) => t0 + ((t1 - t0) * i) / 3);
  const nearest = hover === null ? null : series.map((s) => s.points.reduce((b, p) => (Math.abs(x(p.t) - hover) < Math.abs(x(b.t) - hover) ? p : b), s.points[0]));
  const move = (e: React.PointerEvent) => { const r = svg.current!.getBoundingClientRect(); setHover(((e.clientX - r.left) / r.width) * W); };
  return (
    <div className="plot">
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={id} onPointerMove={move} onPointerLeave={() => setHover(null)}>
        <title id={id}>{yLabel} over time</title>
        {ticks(lo, hi).map((v) => <g key={v}><line className="grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text className="tick" x={L - 6} y={y(v) + 4} textAnchor="end">{format(v)}</text></g>)}
        {xt.map((t, i) => <text key={i} className="tick" x={x(t)} y={H - 8} textAnchor={i === 0 ? 'start' : i === 3 ? 'end' : 'middle'}>{fmtDate(t, t1 - t0)}</text>)}
        {series.map((s) => (
          <g key={s.label}>
            {s.dots && s.points.map((p, i) => <circle key={i} cx={x(p.t)} cy={y(p.v)} r={3} fill={s.color} opacity={0.35} />)}
            {!s.dots && <polyline fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" opacity={s.faint ? 0.5 : 1} points={s.points.map((p) => `${x(p.t)},${y(p.v)}`).join(' ')} />}
          </g>
        ))}
        {nearest && hover !== null && <>
          <line className="crosshair" x1={x(nearest[0].t)} x2={x(nearest[0].t)} y1={T} y2={H - B} />
          {nearest.map((p, i) => !series[i].dots && <circle key={i} cx={x(p.t)} cy={y(p.v)} r={5} fill={series[i].color} className="ring" />)}
        </>}
      </svg>
      {nearest && hover !== null && (
        <div className="tooltip" style={{ left: `${(x(nearest[0].t) / W) * 100}%` }}>
          <strong>{new Date(nearest[0].t).toLocaleDateString()}</strong>
          {nearest.map((p, i) => <span key={i}><i className="key" style={{ background: series[i].color }} />{series[i].label}: {format(p.v)}</span>)}
        </div>
      )}
    </div>
  );
}

/** Horizontal bars with the value at the tip. */
export function Bars({ rows, max, format = (v) => String(Math.round(v)), color = SERIES[0] }: { rows: { label: ReactNode; value: number; note?: string; key?: string }[]; max?: number; format?: (v: number) => string; color?: string }) {
  const top = max ?? Math.max(1, ...rows.map((r) => (Number.isNaN(r.value) ? 0 : r.value)));
  return (
    <div className="bars">
      {rows.map((r, i) => (
        <div className="bar-row" key={r.key ?? i} title={r.note}>
          <span className="bar-label">{r.label}</span>
          <span className="bar-track">{!Number.isNaN(r.value) && <span className="bar" style={{ width: `${Math.max(0.5, (100 * r.value) / top)}%`, background: color }} />}</span>
          <span className="bar-value">{Number.isNaN(r.value) ? '–' : format(r.value)}{r.note && <small> {r.note}</small>}</span>
        </div>
      ))}
    </div>
  );
}

/** Columns for an ordered category (move numbers). */
export function Columns({ cols, format = (v) => String(Math.round(v)), height = 160 }: { cols: { label: string; value: number; note?: string }[]; format?: (v: number) => string; height?: number }) {
  const top = Math.max(1, ...cols.map((c) => (Number.isNaN(c.value) ? 0 : c.value)));
  return (
    <div className="columns" style={{ height }}>
      {cols.map((c) => (
        <div className="col" key={c.label} title={c.note}>
          <span className="col-value">{Number.isNaN(c.value) ? '–' : format(c.value)}</span>
          <span className="col-bar" style={{ height: `${Number.isNaN(c.value) ? 0 : (100 * c.value) / top}%` }} />
          <span className="col-label">{c.label}</span>
        </div>
      ))}
    </div>
  );
}

/** Wins, draws and losses as one bar. */
export function ResultBar({ win, draw, loss }: { win: number; draw: number; loss: number }) {
  const total = win + draw + loss || 1;
  const part = (n: number, cls: string, label: string) => n > 0 && <span className={`seg ${cls}`} style={{ flexGrow: n }} title={`${label}: ${n} (${Math.round((100 * n) / total)}%)`} />;
  return <span className="result-bar" aria-label={`${win} wins, ${draw} draws, ${loss} losses`}>{part(win, 'w', 'Wins')}{part(draw, 'd', 'Draws')}{part(loss, 'l', 'Losses')}</span>;
}

export interface LadderMark { label: string; value: number; kind: 'rating' | 'level' | 'phase' }
/** A rating scale zoomed to your numbers, with labels stacked so they never overlap. */
export function Ladder({ marks }: { marks: LadderMark[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width || 800));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const vals = marks.map((m) => m.value);
  const lo = Math.max(0, Math.floor((Math.min(...vals) - 250) / 200) * 200), hi = Math.ceil((Math.max(...vals) + 250) / 200) * 200;
  const step = hi - lo > 1600 ? 400 : 200;
  const pct = (v: number) => ((v - lo) / (hi - lo)) * 100;
  // Greedy rows: a label goes in the first row where it does not touch the previous label.
  const placed: { m: LadderMark; row: number; center: number; w: number }[] = [];
  const rowEnds: number[] = [];
  for (const m of [...marks].sort((a, b) => a.value - b.value)) {
    const w = ((String(m.value).length + m.label.length + 1) * 7 + 14) / width * 100;
    const center = Math.max(w / 2, Math.min(100 - w / 2, pct(m.value)));
    let row = rowEnds.findIndex((end) => center - w / 2 > end + 1);
    if (row < 0) { row = rowEnds.length; rowEnds.push(0); }
    rowEnds[row] = center + w / 2;
    placed.push({ m, row, center, w });
  }
  const rows = Math.max(1, rowEnds.length);
  return (
    <div className="ladder" ref={box} role="img" aria-label={marks.map((m) => `${m.label}: ${m.value}`).join('; ')} style={{ paddingTop: rows * 24 + 14 }}>
      <div className="ladder-track">
        {Array.from({ length: Math.floor((hi - lo) / step) + 1 }, (_, i) => lo + i * step).map((v) => <span key={v} className="ladder-tick" style={{ left: `${pct(v)}%` }}><span>{v}</span></span>)}
        {placed.map(({ m, row, center }) => (
          <span key={m.label}>
            <span className={`ladder-pin ${m.kind}`} style={{ left: `${pct(m.value)}%` }} />
            <span className="ladder-stem" style={{ left: `${pct(m.value)}%`, height: row * 24 + 12 }} />
            <span className={`ladder-label ${m.kind}`} style={{ left: `${center}%`, bottom: row * 24 + 16 }}><strong>{m.value}</strong> {m.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
