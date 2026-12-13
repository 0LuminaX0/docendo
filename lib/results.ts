// The study's results from the research tables and the final codes (2026-12-13), for the admin panel's Analysis page:
// the same sample, outcomes and tests as analysis/analysis.ipynb, computed from the log each time the page opens.
// Pure (no server imports): tests/results.test.ts runs it on made-up sessions. Every difference is recursive − direct.

import { ancova, grubbs, holm, mannWhitney, mean, needed, power, twoGroups, type Case } from "./stats";

type Row = Record<string, unknown>;
export type Cond = "direct" | "recursive";
export const CONDS: Cond[] = ["direct", "recursive"];
export type PerCond<T> = Record<Cond, T>;

/** The original study's effects on the test, with its group sizes (Okita & Schwartz 2013, Exp. 2). */
export const ORIGINAL: { label: string; d: number; n: [number, number] }[] = [
  { label: "Original, against rules in menus", d: 0.75, n: [40, 27] },
  { label: "Original, against rules in free text", d: 0.47, n: [40, 12] },
];

/** What the log can't tell about who took part: the team's account, shown with the sample. */
export const RECRUITMENT =
  "About 30 people were approached, by the team's estimate. Those who were not suitable were turned away at that point, before any session, so the log has no trace of them.";
export const FLAGGED =
  "A pretest answer said they might already know the topic. The team then questioned each of them in person and concluded, also from the analysis without them, that they did not have that knowledge beforehand. They count like everybody else.";

/** The ratings after the test (1 to 7) that the analysis compares, as survey question ids. */
export const RATINGS = ["responsible", "effort", "enjoy", "understand", "practice", "discouraging", "lightScale"] as const;
const column = (q: string) => `survey${q[0]!.toUpperCase()}${q.slice(1)}`;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const condOf = (r: Row): Cond => (r.condition === "recursive" ? "recursive" : "direct");
const per = <T>(f: (c: Cond) => T): PerCond<T> => ({ direct: f("direct"), recursive: f("recursive") });

// ---------- who is counted ----------

/**
 * Who is in the study. The main study is the settings version most participants started under (pilots ran under
 * others); the sample: its sessions with a graded test that the team hasn't hidden from the results. A hidden one that
 * finished is `leftOut`: the Analysis page shows once what the result is with it in.
 */
export function sampleOf(sessions: Row[]) {
  const people = sessions.filter((s) => s.entry === "participant" && !s.demo && (s.phase ?? "main") === "main");
  const versions = new Map<string, number>();
  for (const s of people) versions.set(String(s.settingsVersion), (versions.get(String(s.settingsVersion)) ?? 0) + 1);
  const main = [...versions].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const inMain = people.filter((s) => String(s.settingsVersion) === main);
  const finished = inMain.filter((s) => num(s.testScore) !== null);
  return {
    main,
    people,
    pilots: people.filter((s) => String(s.settingsVersion) !== main),
    unfinished: inMain.filter((s) => num(s.testScore) === null),
    leftOut: finished.filter((s) => s.hidden),
    sample: finished.filter((s) => !s.hidden),
  };
}
export type Sample = ReturnType<typeof sampleOf>;
export const byCond = (rows: Row[]): PerCond<number> => per((c) => rows.filter((r) => condOf(r) === c).length);

// ---------- outcomes ----------

/** One value per learner, split by condition; learners without a value are left out. */
const split = (rows: Row[], value: (r: Row) => number | null) => per((c) => rows.filter((r) => condOf(r) === c).map(value).filter((v): v is number => v !== null));
const cases = (rows: Row[], y: (r: Row) => number | null): Case[] =>
  rows.flatMap((r) => {
    const [a, b] = [y(r), num(r.pretestScore)];
    return a === null || b === null ? [] : [{ y: a, x: b, recursive: condOf(r) === "recursive" }];
  });

/** A 0/1/2 score per reason and an ICAP mode per piece of practice writing, by session: the final codes. */
export type Coded = { sid: string; item: string; value: string };

/** The coded outcomes per learner: an empty reason scores 0, a problem with nothing written isn't constructive. */
export const reasonScores = (codes: Coded[]) => {
  const by = new Map<string, number>();
  for (const c of codes) by.set(c.sid, (by.get(c.sid) ?? 0) + Number(c.value));
  return (r: Row) => by.get(String(r.sid)) ?? 0;
};
export const isConstructive = (mode: string) => mode === "C" || mode === "I";
export const constructive = (codes: Coded[]) => {
  const by = new Map<string, number>();
  for (const c of codes) if (isConstructive(c.value)) by.set(c.sid, (by.get(c.sid) ?? 0) + 1);
  return (r: Row) => by.get(String(r.sid)) ?? 0;
};

const score = (r: Row) => num(r.testScore);

/** H1: the final test. The plain comparison, the declared model, and how much single learners carry it. */
export function testResult(rows: Row[]) {
  const s = split(rows, score);
  const data = cases(rows, score);
  const model = ancova(data);
  // leave one out with the interaction kept as in the full model, as the notebook does
  const without = model ? data.map((_, i) => ancova(data.filter((_, j) => j !== i), model.kept)?.p ?? null).filter((p): p is number => p !== null) : [];
  return {
    values: s,
    plain: twoGroups(s.recursive, s.direct),
    rank: mannWhitney(s.recursive, s.direct),
    model,
    loo: without.length ? { lo: Math.min(...without), hi: Math.max(...without), below: without.filter((p) => p < 0.05).length, of: without.length } : null,
  };
}

export type Coding = { reasons: Coded[] | null; writing: Coded[] | null };

/**
 * H2 (the reasons' scores, the declared model) and H3 (problems with constructive writing, Mann-Whitney), each null
 * until every answer has a final code, and the family of three corrected with Holm once all three are there.
 */
export function codedResults(rows: Row[], coding: Coding) {
  const h1 = ancova(cases(rows, score));
  const h2 = coding.reasons ? { values: split(rows, reasonScores(coding.reasons)), model: ancova(cases(rows, reasonScores(coding.reasons))) } : null;
  const vals = coding.writing ? split(rows, constructive(coding.writing)) : null;
  const h3 = vals ? { values: vals, test: mannWhitney(vals.recursive, vals.direct) } : null;
  const ps = [h1?.p, h2?.model?.p, h3?.test?.p];
  return { h2, h3, family: ps.every((p): p is number => typeof p === "number") ? holm(ps) : null };
}

/** The final test item by item: learners right, and left open or "I don't know". */
export function itemResults(rows: Row[], test: Row[]) {
  const who = new Map(rows.map((r) => [String(r.sid), condOf(r)]));
  const mine = test.filter((t) => who.has(String(t.sid)) && t.phase === "main");
  const ids = [...new Set(mine.map((t) => String(t.id)))];
  const count = (id: string, f: (t: Row) => boolean) => per((c) => mine.filter((t) => t.id === id && who.get(String(t.sid)) === c && f(t)).length);
  return ids.map((id) => ({ id, right: count(id, (t) => t.correct === true), open: count(id, (t) => t.chosen === null || t.chosen === undefined || t.chosen === "idk") }));
}

/** Practice: first answers that were wrong (the learner's own, or Kai's), what was made of them, and the calls on Kai. */
export function practiceResults(rows: Row[], practice: Row[], writing: Coded[] | null) {
  const who = new Map(rows.map((r) => [String(r.sid), condOf(r)]));
  const mine = practice.filter((p) => who.has(String(p.sid)));
  const of = (c: Cond) => mine.filter((p) => who.get(String(p.sid)) === c);
  const first = (c: Cond, p: Row) => (c === "recursive" ? p.kaiFirstTry : p.firstTryCorrect);
  const mode = new Map((writing ?? []).map((w) => [`${w.sid}|${w.item}`, w.value]));
  // written because of the mistake: the correction to Kai, or the sentence on what went wrong
  const said = (c: Cond, p: Row) => typeof (c === "recursive" ? p.reteach : p.mistake) === "string" && String(c === "recursive" ? p.reteach : p.mistake).trim() !== "";
  const calls = of("recursive").filter((p) => p.kaiCallFirst === "right" || p.kaiCallFirst === "wrong");
  return {
    problems: per((c) => of(c).filter((p) => typeof first(c, p) === "boolean").length),
    wrong: per((c) => of(c).filter((p) => first(c, p) === false).length),
    explained: writing ? per((c) => of(c).filter((p) => first(c, p) === false && said(c, p) && isConstructive(mode.get(`${String(p.sid)}|${String(p.id)}`) ?? "")).length) : null,
    fixed: per((c) => of(c).filter((p) => (c === "recursive" ? p.kaiRetry : p.retryCorrect) === true).length),
    calls: { right: calls.filter((p) => (p.kaiCallFirst === "right") === (p.kaiFirstTry === true)).length, of: calls.length },
  };
}

/** The ratings after the test, exploratory: Mann-Whitney each, corrected among themselves. */
export function ratingResults(rows: Row[]) {
  const all = RATINGS.map((id) => {
    const v = split(rows, (r) => num(r[column(id)]));
    return { id, mean: per((c) => (v[c].length ? mean(v[c]) : null)), p: mannWhitney(v.recursive, v.direct)?.p ?? null };
  }).filter((r) => r.mean.direct !== null && r.mean.recursive !== null && r.p !== null);
  const adj = holm(all.map((r) => r.p!));
  return all.map((r, i) => ({ ...r, holm: adj[i]! }));
}

/** Where the groups stood before practice, and the clock: what else could explain a difference. */
export function groundResults(rows: Row[]) {
  const row = (id: string, f: (r: Row) => number | null) => {
    const v = split(rows, f);
    return { id, mean: per((c) => (v[c].length ? mean(v[c]) : null)) };
  };
  return {
    means: [row("pretest", (r) => num(r.pretestScore)), row("facts", (r) => num(r.factsCorrect)), row("minTeach", (r) => num(r.minTeach)), row("minPractice", (r) => num(r.minPractice)), row("minTest", (r) => num(r.minTest))],
    timedOut: per((c) => rows.filter((r) => condOf(r) === c && r.testTimedOut === true).length),
  };
}

/** What a study this size can find, and the size the next one needs, for the original's effects and ours. */
export function sizeResults(perGroup: number, ours: number | null) {
  return [...ORIGINAL.map(({ label, d }) => ({ label, d })), ...(ours !== null && ours !== 0 ? [{ label: "This study", d: Math.abs(ours) }] : [])].map((e) => ({ ...e, power: perGroup >= 2 ? power(e.d, perGroup) : null, n80: needed(e.d), n90: needed(e.d, 0.9) }));
}

/** The learners left out after finishing: does the score stand apart from its group, and the result with them in. */
export function leftOutResults(s: Sample) {
  if (!s.leftOut.length) return null;
  const all = [...s.sample, ...s.leftOut];
  return {
    cases: s.leftOut.map((r) => ({ condition: condOf(r), score: score(r), of: num(r.testOf), note: typeof r.hiddenNote === "string" ? r.hiddenNote : null, grubbs: grubbs(split(all, score)[condOf(r)]) })),
    withThem: testResult(all),
  };
}

/** The learners the pretest flagged (a course on the topic, or able to explain an algorithm): the result without them. */
export function flaggedResults(s: Sample) {
  const flagged = s.sample.filter((r) => r.excluded === true);
  return flagged.length ? { n: byCond(flagged), without: testResult(s.sample.filter((r) => r.excluded !== true)) } : null;
}
