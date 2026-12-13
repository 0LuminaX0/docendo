// The statistics the admin panel's Analysis page needs (2026-12-13), in plain TypeScript: no dependency, nothing from
// the server. Each function follows the Python one the notebooks use (scipy, statsmodels), so the page and
// analysis/analysis.ipynb give the same numbers; tests/stats.test.ts checks them against scipy's and statsmodels'.

export const sum = (x: number[]) => x.reduce((s, v) => s + v, 0);
export const mean = (x: number[]) => sum(x) / x.length;
/** The sample variance (n − 1). */
export const variance = (x: number[]) => {
  const m = mean(x);
  return sum(x.map((v) => (v - m) ** 2)) / (x.length - 1);
};
export const sd = (x: number[]) => Math.sqrt(variance(x));

// ---------- distributions ----------

/** ln Γ(x) (Lanczos, g = 7). */
export function lgamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  const t = x + 6.5;
  let a = c[0]!;
  for (let i = 1; i < 9; i++) a += c[i]! / (x - 1 + i);
  return 0.5 * Math.log(2 * Math.PI) + (x - 0.5) * Math.log(t) - t + Math.log(a);
}

/** The regularised incomplete beta function I_x(a, b) (continued fraction, Lentz). */
export function betaInc(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - betaInc(1 - x, b, a);
  const front = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x)) / a;
  const tiny = 1e-300;
  const fix = (v: number) => (Math.abs(v) < tiny ? tiny : v);
  let c = 1;
  let d = 1 / fix(1 - ((a + b) * x) / (a + 1));
  let h = d;
  for (let m = 1; m < 400; m++) {
    const even = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    d = 1 / fix(1 + even * d);
    c = fix(1 + even / c);
    h *= d * c;
    const odd = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 / fix(1 + odd * d);
    c = fix(1 + odd / c);
    h *= d * c;
    if (Math.abs(d * c - 1) < 1e-15) break;
  }
  return front * h;
}

/** P(T ≤ t) for Student's t. */
export const tCdf = (t: number, df: number) => {
  const tail = betaInc(df / (df + t * t), df / 2, 0.5) / 2;
  return t > 0 ? 1 - tail : tail;
};
/** The two-sided p of a t value. */
export const tP = (t: number, df: number) => betaInc(df / (df + t * t), df / 2, 0.5);

/** The x where an increasing function reaches `target`, by bisection. */
function solve(f: (x: number) => number, target: number, lo: number, hi: number): number {
  for (let i = 0; i < 200 && hi - lo > 1e-12; i++) {
    const m = (lo + hi) / 2;
    if (f(m) < target) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}
export const tQuantile = (p: number, df: number) => solve((t) => tCdf(t, df), p, -1000, 1000);

/** P(Z > z) for the normal distribution, from the t function's limit-free twin: the incomplete gamma at 1/2. */
export function normSf(z: number): number {
  if (z < 0) return 1 - normSf(-z);
  const x = (z * z) / 2;
  if (x === 0) return 0.5;
  if (x < 1.5) {
    // series for P(1/2, x)
    let term = 2;
    let s = term;
    for (let n = 1; n < 200; n++) {
      term *= x / (n + 0.5);
      s += term;
      if (term < s * 1e-17) break;
    }
    return (1 - s * Math.exp(-x + 0.5 * Math.log(x) - lgamma(0.5))) / 2;
  }
  // continued fraction for Q(1/2, x)
  let b = x + 0.5;
  let c = 1e300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - 0.5);
    b += 2;
    d = 1 / (an * d + b);
    c = b + an / c;
    h *= d * c;
    if (Math.abs(d * c - 1) < 1e-15) break;
  }
  return (Math.exp(-x + 0.5 * Math.log(x) - lgamma(0.5)) * h) / 2;
}

/** P(T ≤ t) for the noncentral t distribution (Lenth's series, AS 243). */
export function nctCdf(t: number, df: number, nc: number): number {
  if (t < 0) return 1 - nctCdf(-t, df, -nc);
  const x = (t * t) / (df + t * t);
  const half = (nc * nc) / 2;
  let total = normSf(nc);
  if (x > 0) {
    let p = 0.5 * Math.exp(-half);
    let q = (nc / Math.SQRT2) * 0.5 * Math.exp(-half - lgamma(1.5));
    for (let j = 0; j < 2000; j++) {
      total += p * betaInc(x, j + 0.5, df / 2) + q * betaInc(x, j + 1, df / 2);
      p *= half / (j + 1);
      q *= half / (j + 1.5);
      if (j > half && p + Math.abs(q) < 1e-16) break;
    }
  }
  return Math.min(1, Math.max(0, total));
}

// ---------- two groups ----------

/** Cohen's d, a − b, with the pooled standard deviation; null when neither group varies. */
export function cohenD(a: number[], b: number[]): number | null {
  if (a.length < 2 || b.length < 2) return null;
  const pooled = Math.sqrt(((a.length - 1) * variance(a) + (b.length - 1) * variance(b)) / (a.length + b.length - 2));
  return pooled > 0 ? (mean(a) - mean(b)) / pooled : null;
}

/** The interval of Cohen's d, from the noncentral t distribution. */
export function dInterval(d: number, n1: number, n2: number, level = 0.95): [number, number] {
  const k = Math.sqrt((n1 * n2) / (n1 + n2));
  const df = n1 + n2 - 2;
  const tail = (1 - level) / 2;
  const at = (target: number) => solve((nc) => -nctCdf(d * k, df, nc), -target, -14, 14) / k;
  return [at(1 - tail), at(tail)];
}

/** a − b: the difference with Welch's 95% interval, the one-way ANOVA (= the pooled t test) and Cohen's d. */
export function twoGroups(a: number[], b: number[]) {
  const [n1, n2] = [a.length, b.length];
  if (n1 < 2 || n2 < 2) return null;
  const [v1, v2] = [variance(a), variance(b)];
  const diff = mean(a) - mean(b);
  const se = Math.sqrt(v1 / n1 + v2 / n2);
  if (!(se > 0)) return null;
  const df = se ** 4 / ((v1 / n1) ** 2 / (n1 - 1) + (v2 / n2) ** 2 / (n2 - 1));
  const half = tQuantile(0.975, df) * se;
  const t = diff / Math.sqrt((((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2)) * (1 / n1 + 1 / n2));
  const d = cohenD(a, b)!;
  return { n1, n2, mean1: mean(a), mean2: mean(b), sd1: Math.sqrt(v1), sd2: Math.sqrt(v2), diff, ci: [diff - half, diff + half] as [number, number], F: t * t, df: n1 + n2 - 2, p: tP(t, n1 + n2 - 2), d, dCi: dInterval(d, n1, n2) };
}

/**
 * The Mann-Whitney U test, two-sided, as scipy's mannwhitneyu: exact when there are no ties and a group has 8 or
 * fewer, else the normal approximation with the corrections for ties and continuity. U is the first group's.
 */
export function mannWhitney(a: number[], b: number[]): { U: number; p: number } | null {
  const [n1, n2] = [a.length, b.length];
  if (!n1 || !n2) return null;
  const all = [...a.map((v) => ({ v, g: 0 })), ...b.map((v) => ({ v, g: 1 }))].sort((x, y) => x.v - y.v);
  const n = n1 + n2;
  let rank1 = 0;
  let ties = 0;
  for (let i = 0; i < n; ) {
    let j = i;
    while (j < n && all[j]!.v === all[i]!.v) j++;
    const k = j - i;
    ties += k ** 3 - k;
    for (let m = i; m < j; m++) if (all[m]!.g === 0) rank1 += (i + 1 + j) / 2;
    i = j;
  }
  const U = rank1 - (n1 * (n1 + 1)) / 2;
  const top = Math.max(U, n1 * n2 - U);
  if (!ties && (n1 <= 8 || n2 <= 8)) {
    // how many of the orderings give each U: f(m, n)(u) = f(m − 1, n)(u − n) + f(m, n − 1)(u)
    const memo = new Map<string, number[]>();
    const counts = (m: number, k: number): number[] => {
      if (!m || !k) return [1];
      const key = `${m},${k}`;
      const had = memo.get(key);
      if (had) return had;
      const out = new Array<number>(m * k + 1).fill(0);
      counts(m - 1, k).forEach((c, u) => (out[u + k]! += c));
      counts(m, k - 1).forEach((c, u) => (out[u]! += c));
      memo.set(key, out);
      return out;
    };
    const c = counts(n1, n2);
    return { U, p: Math.min(1, (2 * sum(c.slice(top))) / sum(c)) };
  }
  const s = Math.sqrt(((n1 * n2) / 12) * (n + 1 - ties / (n * (n - 1))));
  return { U, p: s > 0 ? Math.min(1, 2 * normSf((top - (n1 * n2) / 2 - 0.5) / s)) : 1 };
}

// ---------- regression ----------

/** Ordinary least squares: each coefficient with its standard error, two-sided p and 95% interval; null if singular. */
export function ols(X: number[][], y: number[]) {
  const n = X.length;
  const k = X[0]?.length ?? 0;
  const df = n - k;
  if (!k || df < 1) return null;
  // (X'X | I) reduced to (I | inverse), with partial pivoting
  const M = Array.from({ length: k }, (_, i) => [...Array.from({ length: k }, (_, j) => sum(X.map((r) => r[i]! * r[j]!))), ...Array.from({ length: k }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    if (Math.abs(M[p]![c]!) < 1e-10) return null;
    [M[c], M[p]] = [M[p]!, M[c]!];
    const div = M[c]![c]!;
    M[c] = M[c]!.map((v) => v / div);
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = M[r]![c]!;
      M[r] = M[r]!.map((v, j) => v - f * M[c]![j]!);
    }
  }
  const inv = M.map((r) => r.slice(k));
  const xy = Array.from({ length: k }, (_, i) => sum(X.map((r, m) => r[i]! * y[m]!)));
  const beta = inv.map((r) => sum(r.map((v, j) => v * xy[j]!)));
  const residuals = X.map((r, m) => y[m]! - sum(r.map((v, j) => v * beta[j]!)));
  const s2 = sum(residuals.map((e) => e * e)) / df;
  const crit = tQuantile(0.975, df);
  return {
    df,
    residuals,
    terms: beta.map((b, i) => {
      const se = Math.sqrt(s2 * inv[i]![i]!);
      return { b, se, p: se > 0 ? tP(b / se, df) : 1, ci: [b - crit * se, b + crit * se] as [number, number] };
    }),
  };
}

export type Case = { y: number; x: number; recursive: boolean };

/**
 * The declared model: the outcome on condition and pretest (centred on its mean). The interaction is fitted first and
 * kept if significant; the effect is recursive − direct at the average pretest. `keep` forces the choice.
 */
export function ancova(rows: Case[], keep?: boolean) {
  if (rows.length < 5) return null;
  const mx = mean(rows.map((r) => r.x));
  const y = rows.map((r) => r.y);
  const row = (r: Case) => [1, r.recursive ? 1 : 0, r.x - mx];
  const full = ols(rows.map((r) => [...row(r), r.recursive ? r.x - mx : 0]), y);
  if (!full) return null;
  const interaction = full.terms[3]!.p;
  const kept = keep ?? interaction < 0.05;
  const model = kept ? full : ols(rows.map(row), y);
  if (!model) return null;
  const { b, p, ci } = model.terms[1]!;
  return { n: rows.length, interaction, kept, effect: b, ci, p };
}

/** Holm's correction of a family of p values, in the order given. */
export function holm(ps: number[]): number[] {
  const order = ps.map((p, i) => [p, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(ps.length);
  let run = 0;
  order.forEach(([p, i], k) => {
    run = Math.max(run, Math.min(1, p * (ps.length - k)));
    out[i] = run;
  });
  return out;
}

/** Grubbs' test for one outlier: the largest distance from the mean in SDs, and its two-sided 5% limit. */
export function grubbs(x: number[]) {
  const n = x.length;
  if (n < 3) return null;
  const m = mean(x);
  const s = sd(x);
  if (!(s > 0)) return null;
  const t = tQuantile(1 - 0.05 / (2 * n), n - 2);
  return { G: Math.max(...x.map((v) => Math.abs(v - m))) / s, limit: ((n - 1) / Math.sqrt(n)) * Math.sqrt(t ** 2 / (n - 2 + t ** 2)) };
}

/** The power of a two-sided t test (α = .05) with n learners per group, if the true effect is d. */
export function power(d: number, n: number): number {
  const df = 2 * n - 2;
  const crit = tQuantile(0.975, df);
  const nc = d * Math.sqrt(n / 2);
  return 1 - nctCdf(crit, df, nc) + nctCdf(-crit, df, nc);
}
/** The learners per group a study needs to find an effect of d with this power. */
export function needed(d: number, target = 0.8): number {
  let n = 2;
  while (n < 100_000 && power(d, n) < target) n++;
  return n;
}
