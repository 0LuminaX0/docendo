import { describe, expect, it } from "vitest";
import { ancova, cohenD, dInterval, grubbs, holm, mannWhitney, nctCdf, needed, normSf, power, tCdf, tP, tQuantile, twoGroups } from "../lib/stats";

// Reference values from scipy 1 and statsmodels (analysis/.venv) on made-up numbers, so the admin panel's Analysis page
// and the notebooks compute the same thing.
const a = [3, 5, 6, 6, 7, 4, 5];
const b = [2, 4, 4, 5, 3, 6, 1, 4];

describe("distributions", () => {
  it("t, normal and noncentral t match scipy", () => {
    expect(tCdf(1.3, 7)).toBeCloseTo(0.8826160823, 9);
    expect(tQuantile(0.975, 14)).toBeCloseTo(2.1447866879, 8);
    expect(tP(2.2, 11.5)).toBeCloseTo(0.0490675247, 9);
    expect(normSf(0.4)).toBeCloseTo(0.3445782584, 9);
    expect(normSf(1.96)).toBeCloseTo(0.0249978951, 9);
    expect(normSf(5)).toBeCloseTo(2.8665157e-7, 13);
    expect(nctCdf(1.8, 14, 1.2)).toBeCloseTo(0.7045915307, 8);
    expect(nctCdf(1.8, 14, -2.5)).toBeCloseTo(0.9999755871, 8);
    expect(nctCdf(-0.5, 20, 1)).toBeCloseTo(0.0682146918, 8);
    expect(nctCdf(2, 140, 6)).toBeCloseTo(3.51781819e-5, 9);
  });
});

describe("two groups", () => {
  it("Welch's interval, the ANOVA and Cohen's d with its interval", () => {
    const r = twoGroups(a, b)!;
    expect(r.ci[0]).toBeCloseTo(-0.1242978578, 7);
    expect(r.ci[1]).toBeCloseTo(3.1600121436, 7);
    expect(r.F).toBeCloseTo(3.8916511291, 8);
    expect(r.p).toBeCloseTo(0.0701789249, 8);
    expect(r.d).toBeCloseTo(1.0209831303, 8);
    expect(r.dCi[0]).toBeCloseTo(-0.0822045016, 6);
    expect(r.dCi[1]).toBeCloseTo(2.0902575533, 6);
  });
  it("Mann-Whitney: the approximation with ties, the exact test without", () => {
    expect(mannWhitney(a, b)!.U).toBe(43);
    expect(mannWhitney(a, b)!.p).toBeCloseTo(0.0877734918, 8);
    const exact = mannWhitney([1.1, 2.5, 3.2, 4.8, 5.5], [0.3, 0.9, 2.1, 2.9, 3.1, 1.7])!;
    expect(exact.U).toBe(24);
    expect(exact.p).toBeCloseTo(0.1255411255, 9);
    expect(mannWhitney([1, 1], [1, 1])!.p).toBe(1);
  });
  it("gives no number where there is none", () => {
    expect(twoGroups([1], [2, 3])).toBeNull();
    expect(cohenD([1, 1], [1, 1])).toBeNull();
    expect(mannWhitney([], [1])).toBeNull();
    expect(grubbs([4, 4, 4])).toBeNull();
  });
});

describe("the declared model and its family", () => {
  const rows = [...a.map((y, i) => ({ y, x: [1, 2, 3, 4, 5, 0, 2][i]!, recursive: true })), ...b.map((y, i) => ({ y, x: [0, 1, 2, 3, 4, 5, 1, 3][i]!, recursive: false }))];
  it("drops an interaction that isn't significant, and reads the effect at the mean pretest", () => {
    const m = ancova(rows)!;
    expect(m.interaction).toBeCloseTo(0.8835503542, 7);
    expect(m.kept).toBe(false);
    expect(m.effect).toBeCloseTo(1.4812351544, 8);
    expect(m.p).toBeCloseTo(0.0117757517, 8);
    expect(m.ci[0]).toBeCloseTo(0.3933384981, 7);
    expect(m.ci[1]).toBeCloseTo(2.5691318107, 7);
    const full = ancova(rows, true)!;
    expect(full.effect).toBeCloseTo(1.481071211, 8);
    expect(full.p).toBeCloseTo(0.0159996717, 8);
  });
  it("is null rather than wrong when the pretest can't be separated from the condition", () => {
    expect(ancova(rows.map((r) => ({ ...r, x: r.recursive ? 1 : 0 })))).toBeNull();
  });
  it("Holm, Grubbs and power match statsmodels", () => {
    holm([0.04, 0.94, 0.0103]).forEach((p, i) => expect(p).toBeCloseTo([0.08, 0.94, 0.0309][i]!, 10));
    const g = grubbs([6, 6, 5, 7, 6, 6, 5, 2])!;
    expect(g.G).toBeCloseTo(2.2411242258, 8);
    expect(g.limit).toBeCloseTo(2.1266450872, 7);
    expect(power(0.75, 8)).toBeCloseTo(0.2874477161, 7);
    expect(power(0.47, 8)).toBeCloseTo(0.1416390969, 7);
    expect([needed(0.75), needed(0.75, 0.9), needed(0.47), needed(0.47, 0.9), needed(0.91), needed(0.91, 0.9)]).toEqual([29, 39, 73, 97, 20, 27]);
  });
  it("gives back the interval's own ends", () => {
    const [lo, hi] = dInterval(0.910465, 8, 8);
    expect(lo).toBeCloseTo(-0.139343, 4);
    expect(hi).toBeCloseTo(1.93139, 4);
  });
});
