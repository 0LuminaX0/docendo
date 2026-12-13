// The Analysis page's charts: plain SVG drawn on the server, like the dashboard's (Charts.tsx). Direct is blue and
// recursive violet; a triangle marks recursive where the two meet in one plot, so colour is never the only cue.

import { mean, sd, tQuantile } from "@/lib/stats";
import { CONDS, type Cond, type PerCond } from "@/lib/results";

function Mark({ c, x, y, r = 5.5, title }: { c: Cond; x: number; y: number; r?: number; title?: string }) {
  const t = title ? <title>{title}</title> : null;
  return c === "direct" ? (
    <circle cx={x} cy={y} r={r} className="ch-d an-mark">
      {t}
    </circle>
  ) : (
    <path d={`M${x} ${y - r * 1.15}L${x + r * 1.1} ${y + r * 0.85}L${x - r * 1.1} ${y + r * 0.85}Z`} className="ch-r an-mark">
      {t}
    </path>
  );
}

/** One mark per learner on the outcome's scale, stacked where they share a value, with each mean and its 95% interval. */
export function Strips({ values, max, label }: { values: PerCond<number[]>; max: number; label: string }) {
  const W = 560, left = 78, right = 14, row = 78, H = row * 2 + 22;
  const x = (v: number) => left + ((W - left - right) * v) / max;
  const step = max <= 10 ? 1 : 2;
  return (
    <svg className="ch" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}, one mark per learner, by condition`}>
      {Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step).map((v) => (
        <g key={v}>
          <line x1={x(v)} x2={x(v)} y1={6} y2={H - 20} className="ch-grid" />
          <text x={x(v)} y={H - 5} className="ch-axis" textAnchor="middle">
            {v}
          </text>
        </g>
      ))}
      {CONDS.map((c, i) => {
        const v = values[c];
        const y = i * row + row - 14;
        const at = new Map<number, number>();
        const m = v.length ? mean(v) : null;
        const half = v.length > 1 ? (tQuantile(0.975, v.length - 1) * sd(v)) / Math.sqrt(v.length) : 0;
        return (
          <g key={c}>
            <text x={0} y={y - 6} className="an-label">
              {c}
            </text>
            {v.map((s, k) => {
              const n = at.get(s) ?? 0;
              at.set(s, n + 1);
              const cols = Math.ceil(v.filter((q) => q === s).length / 3); // three to a column, centred on the value
              return <Mark key={k} c={c} x={x(s) + (Math.floor(n / 3) - (cols - 1) / 2) * 13} y={y - 8 - (n % 3) * 13} title={`${c}: ${s}`} />;
            })}
            {m !== null && (
              <g className="an-mean">
                <title>{`${c}: mean ${m.toFixed(2)}, 95% interval ${(m - half).toFixed(2)} to ${(m + half).toFixed(2)}`}</title>
                <line x1={x(Math.max(0, m - half))} x2={x(Math.min(max, m + half))} y1={y + 6} y2={y + 6} />
                <line x1={x(m)} x2={x(m)} y1={y + 1} y2={y + 11} />
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** Pretest against the outcome with a straight line per condition: where the interaction of the declared model sits. */
export function PretestLines({ points, preMax, max }: { points: { pre: number; y: number; cond: Cond }[]; preMax: number; max: number }) {
  const W = 560, H = 230, left = 30, bottom = 36, top = 8, right = 14;
  const x = (v: number) => left + 12 + ((W - left - right - 24) * v) / Math.max(1, preMax);
  const y = (v: number) => H - bottom - ((H - bottom - top) * v) / Math.max(1, max);
  const at = new Map<string, number>();
  return (
    <svg className="ch" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Pretest against final test, with a line per condition">
      {Array.from({ length: max + 1 }, (_, v) => (
        <g key={v}>
          <line x1={left} x2={W - right} y1={y(v)} y2={y(v)} className="ch-grid" />
          <text x={left - 8} y={y(v) + 4} className="ch-axis" textAnchor="end">
            {v}
          </text>
        </g>
      ))}
      {Array.from({ length: preMax + 1 }, (_, v) => (
        <text key={v} x={x(v)} y={H - bottom + 15} className="ch-axis" textAnchor="middle">
          {v}
        </text>
      ))}
      <text x={(left + W - right) / 2} y={H - 3} className="ch-axis" textAnchor="middle">
        pretest
      </text>
      {CONDS.map((c) => {
        const p = points.filter((q) => q.cond === c);
        if (p.length < 3) return null;
        const mx = mean(p.map((q) => q.pre));
        const my = mean(p.map((q) => q.y));
        const sxx = p.reduce((s, q) => s + (q.pre - mx) ** 2, 0);
        if (!sxx) return null;
        const b = p.reduce((s, q) => s + (q.pre - mx) * (q.y - my), 0) / sxx;
        const [lo, hi] = [Math.min(...p.map((q) => q.pre)), Math.max(...p.map((q) => q.pre))];
        return <line key={c} x1={x(lo)} x2={x(hi)} y1={y(my + b * (lo - mx))} y2={y(my + b * (hi - mx))} className={`an-line ${c === "direct" ? "ch-d-line" : "ch-r-line"}`} />;
      })}
      {points.map((p, i) => {
        const key = `${p.pre}|${p.y}`;
        const n = at.get(key) ?? 0;
        at.set(key, n + 1);
        const of = points.filter((q) => q.pre === p.pre && q.y === p.y).length;
        return <Mark key={i} c={p.cond} x={x(p.pre) + (n - (of - 1) / 2) * 13} y={y(p.y)} title={`${p.cond}: pretest ${p.pre}, test ${p.y}`} />;
      })}
    </svg>
  );
}

/** Effects (Cohen's d) with their 95% intervals on one axis; right of 0: recursive better. */
export function Effects({ rows }: { rows: { label: string; d: number; ci: [number, number]; ours?: boolean }[] }) {
  const W = 640, left = 222, right = 124, row = 30, H = rows.length * row + 24;
  const lo = Math.min(-0.5, Math.floor(Math.min(...rows.map((r) => r.ci[0])) * 2) / 2);
  const hi = Math.max(1, Math.ceil(Math.max(...rows.map((r) => r.ci[1])) * 2) / 2);
  const x = (v: number) => left + ((W - left - right) * (v - lo)) / (hi - lo);
  return (
    <svg className="ch" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Cohen's d with 95% intervals, the original study and this one">
      {Array.from({ length: Math.floor(hi) - Math.ceil(lo) + 1 }, (_, i) => Math.ceil(lo) + i).map((v) => (
        <g key={v}>
          <line x1={x(v)} x2={x(v)} y1={4} y2={H - 18} className={v === 0 ? "an-zero" : "ch-grid"} />
          <text x={x(v)} y={H - 4} className="ch-axis" textAnchor="middle">
            {v === 0 ? 0 : v}
          </text>
        </g>
      ))}
      {rows.map((r, i) => {
        const y = i * row + 18;
        return (
          <g key={r.label} className={r.ours ? "an-ours" : "an-orig"}>
            <title>{`${r.label}: d = ${r.d.toFixed(2)}, 95% interval ${r.ci[0].toFixed(2)} to ${r.ci[1].toFixed(2)}`}</title>
            <text x={0} y={y + 4} className="an-label">
              {r.label}
            </text>
            <line x1={x(r.ci[0])} x2={x(r.ci[1])} y1={y} y2={y} />
            <circle cx={x(r.d)} cy={y} r={5} />
            <text x={W} y={y + 4} className="an-label" textAnchor="end">
              {`${r.d.toFixed(2)} [${r.ci[0].toFixed(2)}, ${r.ci[1].toFixed(2)}]`}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
