import { describe, expect, it } from "vitest";
import {
  AI,
  aiAgreement,
  cohenKappa,
  firstTwo,
  gate,
  halfOf,
  humanNeed,
  KAPPA_MIN,
  mayCode,
  krippendorffAlpha,
  nextFor,
  pickCalibration,
  promptVersion,
  revise,
  TASKS,
  toReview,
  unitState,
  type CodeRecord,
  type Pair,
  type TaskConfig,
  type UnitCore,
} from "../lib/coding";

// Reference values from statsmodels' cohens_kappa and the `krippendorff` Python package (analysis/.venv), so the admin
// page and analysis/analysis.ipynb compute the same numbers.
const pairs: Pair[] = [["0", "0"], ["1", "1"], ["2", "1"], ["2", "2"], ["0", "1"], ["1", "1"], ["2", "2"], ["0", "0"], ["1", "2"], ["2", "2"]];
const multi = [["0", "0"], ["1", "1", "2"], ["2", "1"], ["2", "2"], ["0", "1"], ["1", "1"], ["2", "2", "2"], ["0", "0"], ["1", "2"], ["2", "2"], ["1"]];

describe("agreement statistics", () => {
  it("Cohen's κ matches statsmodels, unweighted and quadratic", () => {
    expect(cohenKappa(pairs, ["0", "1", "2"])).toBeCloseTo(0.5454545, 6);
    expect(cohenKappa(pairs, ["0", "1", "2"], "quadratic")).toBeCloseTo(0.7619048, 6);
    expect(cohenKappa([["a", "b"], ["a", "a"], ["c", "c"], ["b", "b"], ["a", "c"], ["c", "c"]], ["a", "b", "c"])).toBeCloseTo(0.52, 6);
  });
  it("Krippendorff's α matches the krippendorff package, with three coders on some units and one on another", () => {
    expect(krippendorffAlpha(multi, ["0", "1", "2"], "ordinal")).toBeCloseTo(0.6846257, 6);
    expect(krippendorffAlpha(multi, ["0", "1", "2"], "nominal")).toBeCloseTo(0.4580645, 6);
  });
  it("is undefined rather than a number when there is nothing to compare", () => {
    expect(cohenKappa([], ["0", "1"])).toBeNull();
    expect(cohenKappa([["0", "0"], ["0", "0"]], ["0", "1"])).toBeNull();
    expect(krippendorffAlpha([["0"]], ["0", "1"])).toBeNull();
  });
});

const reasons = TASKS.find((t) => t.id === "reasons")!;
const units: UnitCore[] = Array.from({ length: 60 }, (_, i) => ({ id: `u${i}`, groupIx: i % 6, shuffle: (i * 7919) % 101, fields: reasons.fields }));
const c = (coder: string, at: string, score: string, prompt?: string): CodeRecord => ({ coder, at, values: { score }, ...(prompt ? { prompt } : {}) });

describe("the calibration set", () => {
  it("is a quarter of the units, at least 20, every item represented, split into equal halves", () => {
    const cal = pickCalibration(units);
    expect(cal).toHaveLength(20);
    expect(new Set(cal).size).toBe(20);
    expect(new Set(cal.map((id) => units.find((u) => u.id === id)!.groupIx)).size).toBe(6);
    expect(cal.filter((id) => halfOf(cal, id) === "tune")).toHaveLength(10);
    expect(halfOf(cal, "not-in-it")).toBeNull();
    expect(pickCalibration(units.slice(0, 7))).toHaveLength(7); // fewer than 20: all of them
  });
});

describe("two colleagues, then one", () => {
  const cfg: TaskConfig = { second: "human", calibration: pickCalibration(units), guidance: "" };
  const state = (codes: (u: UnitCore) => CodeRecord[]) => units.map((u) => unitState(u, codes(u), undefined, cfg));
  it("asks for two colleagues' codes on the calibration set and nothing else until they agree", () => {
    const s = state(() => []);
    const g = gate(reasons, s, cfg);
    expect(g.open).toBe(false);
    expect(s.filter((u) => humanNeed(u, cfg, g.open) === 2)).toHaveLength(20);
    expect(s.filter((u) => !u.cal && humanNeed(u, cfg, g.open) > 0)).toHaveLength(0);
    expect(nextFor(s, "phil", cfg, g.open)!.cal).toBe(true);
  });
  it("opens when they agree substantially, then wants one code per remaining unit", () => {
    const s = state((u) => (cfg.calibration.includes(u.id) ? [c("phil", "1", String(u.groupIx % 3)), c("rafael", "2", String(u.groupIx % 3))] : []));
    const g = gate(reasons, s, cfg);
    expect(g.open).toBe(true);
    expect(s.filter((u) => humanNeed(u, cfg, g.open) === 1)).toHaveLength(40);
    expect(nextFor(s, "andrii", cfg, g.open)!.cal).toBe(false);
  });
  it("stays closed below κ .61", () => {
    const s = state((u) => (cfg.calibration.includes(u.id) ? [c("phil", "1", String(u.groupIx % 3)), c("rafael", "2", String((u.groupIx + 1) % 3))] : []));
    const g = gate(reasons, s, cfg);
    expect(g.open).toBe(false);
    expect(g.why).toMatch(/Below κ/);
  });
  it("a unit's final code: agreed, else settled, else pending", () => {
    const u = units[0]!;
    expect(unitState(u, [c("a", "1", "2"), c("b", "2", "2")], undefined, cfg).final.score).toBe("2");
    const split = unitState(u, [c("a", "1", "2"), c("b", "2", "0")], undefined, cfg);
    expect(split.final.score).toBeNull();
    expect(split.open).toEqual(["score"]);
    expect(unitState(u, [c("a", "1", "2"), c("b", "2", "0")], { by: "a", at: "3", values: { score: "1" } }, cfg).final.score).toBe("1");
  });
});

describe("a colleague and the AI", () => {
  const cfg: TaskConfig = { second: "ai", calibration: pickCalibration(units), guidance: "a rule" };
  const v = promptVersion(cfg.guidance);
  it("wants one human code per calibration unit, and opens on the held-out half only", () => {
    const right = (u: UnitCore) => String(u.groupIx % 3);
    // the AI agrees on the tuning half and is wrong on every held-out unit: closed
    const bad = units.map((u) => {
      const h = halfOf(cfg.calibration, u.id);
      const codes = h ? [c("phil", "1", right(u)), c(AI, "2", h === "tune" ? right(u) : String((u.groupIx + 1) % 3), v)] : [];
      return unitState(u, codes, undefined, cfg);
    });
    expect(bad.filter((u) => humanNeed(u, cfg, false) === 1)).toHaveLength(0);
    expect(gate(reasons, bad, cfg).open).toBe(false);
    const good = units.map((u) => unitState(u, cfg.calibration.includes(u.id) ? [c("phil", "1", right(u)), c(AI, "2", right(u), v)] : [], undefined, cfg));
    expect(gate(reasons, good, cfg).open).toBe(true);
  });
  it("lets a second colleague give an opinion on the calibration set, and nobody a third", () => {
    const one = units.map((u) => unitState(u, cfg.calibration.includes(u.id) ? [c("phil", "1", "1")] : [], undefined, cfg));
    const cal = one.find((u) => u.cal)!;
    expect(nextFor(one, "phil", cfg, false)).toBeNull();
    expect(nextFor(one, "rafael", cfg, false)!.cal).toBe(true);
    expect([mayCode(cal, "rafael", cfg, false), mayCode(cal, "phil", cfg, false), mayCode(one.find((u) => !u.cal)!, "rafael", cfg, false)]).toEqual(["second", null, null]);
    expect(mayCode(unitState(cal, [c("phil", "1", "1"), c("rafael", "2", "1")], undefined, cfg), "andrii", cfg, false)).toBeNull();
    // needed ones come before second opinions
    const part = units.map((u) => unitState(u, u.id === cfg.calibration[0] ? [c("phil", "1", "1")] : [], undefined, cfg));
    expect(mayCode(nextFor(part, "rafael", cfg, false)!, "rafael", cfg, false)).toBe("needed");
  });
  it("holds the practice writing to what its declared test uses: explained or not, not Constructive against Interactive", () => {
    const writing = TASKS.find((t) => t.id === "writing")!;
    const us = units.map((u) => ({ ...u, fields: writing.fields }));
    const rec = (coder: string, at: string, mode: string, idea: string, prompt?: string): CodeRecord => ({ coder, at, values: { mode, idea }, ...(prompt ? { prompt } : {}) });
    const run = (ai: (i: number) => string) =>
      us.map((u) => {
        const i = Math.floor(cfg.calibration.indexOf(u.id) / 2); // pairs of positions, so both halves have both codes
        return unitState(u, i >= 0 ? [rec("phil", "1", i % 2 ? "C" : "A", "correct"), rec(AI, "2", ai(i), "none", v)] : [], undefined, cfg);
      });
    // the AI says Interactive wherever the colleague says Constructive, and never agrees on the idea (described only)
    const g = gate(writing, run((i) => (i % 2 ? "I" : "A")), cfg);
    const mode = g.agreement.find((a) => a.field === "mode")!;
    expect(mode.kappa!).toBeLessThan(KAPPA_MIN);
    expect(mode.outcome!.kappa).toBe(1);
    expect(g.open).toBe(true);
    expect(gate(writing, run((i) => (i % 2 ? "A" : "C")), cfg).open).toBe(false);
  });
  it("leaves answers two colleagues differed on out of the AI's agreement, also once they are settled", () => {
    const at = (settled: boolean) => units.map((u) => unitState(u, cfg.calibration.includes(u.id) ? [c("phil", "1", "0"), c("andrii", "2", u.id === cfg.calibration[0] ? "2" : "0"), c(AI, "3", "0", v)] : [], settled && u.id === cfg.calibration[0] ? { by: "phil", at: "4", values: { score: "0" } } : undefined, cfg));
    expect(aiAgreement(reasons, at(true))[0]!.units).toBe(cfg.calibration.length - 1);
    expect(aiAgreement(reasons, at(false))[0]!.units).toBe(cfg.calibration.length - 1);
  });
  it("offers a single colleague's codes for review, and keeps the first code for the agreement", () => {
    const cal = new Set(cfg.calibration);
    const run = (settled?: { by: string; at: string; values: Record<string, string> }) =>
      units.map((u) => unitState(u, cal.has(u.id) ? [c("phil", "1", "0"), c(AI, "2", u.id === cfg.calibration[0] ? "2" : "0", v)] : [], u.id === cfg.calibration[0] ? settled : undefined, cfg));
    expect(toReview(reasons, run()).map((x) => x.u.id)).toEqual([cfg.calibration[0]]);
    const done = run({ by: "phil", at: "3", values: { score: "2" } });
    expect(toReview(reasons, done)).toEqual([]);
    const one = done.find((u) => u.id === cfg.calibration[0])!;
    expect([one.final.score, one.reference.score]).toEqual(["2", "0"]);
    // not while the calibration set is still being coded
    expect(toReview(reasons, run().map((u) => (u.id === cfg.calibration[1] ? unitState(u, [], undefined, cfg) : u)))).toEqual([]);
  });
  it("doesn't count AI codes from older guidance, and an AI code outside the calibration set is final", () => {
    const u = units.find((x) => !cfg.calibration.includes(x.id))!;
    const old = unitState(u, [c(AI, "1", "2", "older")], undefined, cfg);
    expect(old.ai).toBeUndefined();
    expect(old.aiOld).toBeDefined();
    expect(old.final.score).toBe("2");
    expect(unitState(u, [c(AI, "1", "2", v), c("phil", "2", "0")], undefined, cfg).final.score).toBe("0"); // a colleague's code wins
  });
  it("takes the first two codes by time, each coder once", () => {
    expect(firstTwo([c("b", "2", "0"), c("a", "1", "0"), c("a", "3", "0"), c("c", "4", "0")]).map((x) => x.coder)).toEqual(["a", "b"]);
  });
});

describe("changing one's own code later", () => {
  const cfg: TaskConfig = { second: "human", calibration: units.map((u) => u.id), guidance: "" };
  it("keeps when it was first given and records the change; an unchanged save writes nothing", () => {
    expect(revise(undefined, { score: "1" }, "t1")).toEqual({ values: { score: "1" }, at: "t1" });
    expect(revise({ values: { score: "1" }, at: "t1" }, { score: "2" }, "t9")).toEqual({ values: { score: "2" }, at: "t1", changedAt: "t9" });
    expect(revise({ values: { score: "1" }, at: "t1" }, { score: "1" }, "t9")).toBeNull();
    expect(revise({ values: { mode: "C", idea: "none" }, at: "t1" }, { mode: "C", idea: "correct" }, "t9")?.changedAt).toBe("t9");
  });
  it("leaves the first two colleagues as they were, so a change by the first can't let a third coder's code count", () => {
    const u = units[0]!;
    const changed = revise({ values: { score: "2" }, at: "1" }, { score: "0" }, "9")!;
    const codes: CodeRecord[] = [{ coder: "a", ...changed }, c("b", "2", "0"), c("x", "3", "2")];
    const s = unitState(u, codes, undefined, cfg);
    expect(firstTwo(s.human).map((x) => x.coder)).toEqual(["a", "b"]);
    expect(s.final.score).toBe("0"); // now agreed with b
    expect(s.open).toEqual([]);
  });
});
