import { describe, expect, it } from "vitest";
import { codedResults, flaggedResults, itemResults, leftOutResults, practiceResults, ratingResults, sampleOf, sizeResults, testResult, type Coded } from "../lib/results";

// Made-up sessions: two pilots, one who stopped, one left out, and eight in the study.
const s = (sid: string, condition: string, pre: number, post: number | null, more: object = {}) => ({
  sid, condition, entry: "participant", demo: false, phase: "main", settingsVersion: "main", hidden: false, excluded: false, pretestScore: pre, testScore: post, testOf: 7,
  surveyResponsible: condition === "recursive" ? 6 : 2, ...more,
});
const sessions = [
  s("p1", "direct", 1, 4, { settingsVersion: "pilot", hidden: true }),
  s("p2", "recursive", 1, 4, { settingsVersion: "pilot2" }),
  s("team", "direct", 1, 4, { entry: "team" }),
  s("d1", "direct", 0, 3), s("d2", "direct", 2, 4), s("d3", "direct", 3, 5), s("d4", "direct", 5, 6),
  s("r1", "recursive", 1, 6), s("r2", "recursive", 2, 5), s("r3", "recursive", 4, 6, { excluded: true }), s("r4", "recursive", 5, 7),
  s("out", "recursive", 2, 1, { hidden: true, hiddenNote: "far off" }),
  s("stop", "recursive", 2, null),
];
const S = sampleOf(sessions);

describe("the study's results", () => {
  it("counts the main study's finished, unhidden participants", () => {
    expect(S.main).toBe("main");
    expect([S.people.length, S.pilots.length, S.unfinished.length, S.leftOut.length, S.sample.length]).toEqual([12, 2, 1, 1, 8]);
  });
  it("compares recursive − direct, and shows the left-out and the flagged on their own", () => {
    const t = testResult(S.sample);
    expect(t.plain!.diff).toBeCloseTo(1.5, 10);
    expect(t.plain!.d).toBeGreaterThan(0);
    expect(t.loo!.of).toBe(8);
    const l = leftOutResults(S)!;
    expect(l.cases).toMatchObject([{ condition: "recursive", score: 1, note: "far off" }]);
    expect(l.withThem.plain!.n1).toBe(5);
    const f = flaggedResults(S)!;
    expect(f.n).toEqual({ direct: 0, recursive: 1 });
    expect(f.without.plain!.n1).toBe(3);
  });
  it("gives no coded result before every answer is coded, and corrects the family only with all three", () => {
    const writing: Coded[] = [...["r1", "r2", "r3", "r4"].flatMap((sid) => ["a", "b"].map((item) => ({ sid, item, value: "C" }))), { sid: "d1", item: "a", value: "A" }, { sid: "d2", item: "a", value: "I" }];
    expect(codedResults(S.sample, { reasons: null, writing: null })).toEqual({ h2: null, h3: null, family: null });
    const part = codedResults(S.sample, { reasons: null, writing });
    expect(part.h3!.values).toEqual({ direct: [0, 1, 0, 0], recursive: [2, 2, 2, 2] });
    expect(part.family).toBeNull();
    const reasons: Coded[] = S.sample.map((x, i) => ({ sid: String(x.sid), item: "q", value: String(i % 3) }));
    const full = codedResults(S.sample, { reasons, writing });
    expect(full.family).toHaveLength(3);
    full.family!.forEach((p) => expect(p).toBeLessThanOrEqual(1));
  });
  it("counts items, practice mistakes and calls per condition", () => {
    const test = [{ sid: "d1", id: "q", phase: "main", correct: true, chosen: 1 }, { sid: "r1", id: "q", phase: "main", correct: false, chosen: "idk" }, { sid: "out", id: "q", phase: "main", correct: true, chosen: 1 }];
    expect(itemResults(S.sample, test)).toEqual([{ id: "q", right: { direct: 1, recursive: 0 }, open: { direct: 0, recursive: 1 } }]);
    const practice = [
      { sid: "d1", id: "a", firstTryCorrect: false, mistake: "why", retryCorrect: true },
      { sid: "d2", id: "a", firstTryCorrect: true },
      { sid: "r1", id: "a", kaiFirstTry: false, reteach: "because", kaiRetry: false, kaiCallFirst: "wrong" },
      { sid: "r2", id: "a", kaiFirstTry: true, kaiCallFirst: "wrong" },
    ];
    const p = practiceResults(S.sample, practice, [{ sid: "r1", item: "a", value: "C" }, { sid: "d1", item: "a", value: "A" }]);
    expect(p).toEqual({ problems: { direct: 2, recursive: 2 }, wrong: { direct: 1, recursive: 1 }, explained: { direct: 0, recursive: 1 }, fixed: { direct: 1, recursive: 0 }, calls: { right: 1, of: 2 } });
  });
  it("compares only the ratings that were asked, and sizes the next study", () => {
    expect(ratingResults(S.sample).map((r) => r.id)).toEqual(["responsible"]);
    expect(sizeResults(8, null).map((x) => x.n80)).toEqual([29, 73]);
  });
  it("says nothing rather than failing without sessions", () => {
    const none = sampleOf([]);
    expect(testResult(none.sample)).toMatchObject({ plain: null, rank: null, model: null, loo: null });
    expect(leftOutResults(none)).toBeNull();
    expect(flaggedResults(none)).toBeNull();
    expect(ratingResults([])).toEqual([]);
  });
});
