// Coding the learners' written answers (2026-12-08): the codebooks, the agreement statistics and the rules that decide
// who codes what. Client-safe and pure (no server imports): the admin pages, the tests and analysis/analysis.ipynb
// follow the same rules.
//
// The procedure (2026-12-08): two raters code a calibration set until they agree substantially
// (Cohen's κ ≥ .61, Landis and Koch's "substantial"); after that one rater per answer is enough. The second rater is a
// colleague or the AI. With the AI, each answer of the calibration set needs one human code; the AI codes the same set,
// and the team rewrites the AI's guidance until it agrees with the human codes. The agreement that unlocks the rest is
// measured on the held-out half of the calibration set, which the guidance never saw: tuning a prompt until it agrees
// on the answers it was tuned on would overstate it. Then the AI codes the answers nobody has coded. Every task starts
// with the AI as second rater (2026-12-13: one colleague and the AI are enough); a second colleague may still code the
// calibration set, which then also gives the agreement between colleagues, and where the two differ the team settles.

export type Code = { value: string; label: string; desc: string };
export type Field = {
  id: string;
  label: string;
  /** an ordered scale (the reason scores): weighted κ and ordinal α; otherwise categories, nominal */
  ordinal?: boolean;
  codes: Code[];
  /**
   * The groups of codes the declared test tells apart, when it needs less than the whole scale (2026-12-14). H3 counts
   * problems with Constructive or Interactive writing, so which of the two it was can't change the result: the raters
   * must agree on these groups, and κ over every code is shown beside it.
   */
  outcome?: { label: string; groups: string[][] };
  /** described only, in no declared test: its κ is shown, and doesn't hold the rest back */
  described?: boolean;
  /** only for units that have this part (the recursive condition's question about calling Kai's answer) */
  needs?: string;
};
export type TaskId = "reasons" | "survey" | "writing";
export type Second = "human" | "ai";
export type Task = { id: TaskId; label: string; unit: string; about: string; fields: Field[]; second: Second };

export const TASKS: Task[] = [
  {
    id: "reasons",
    label: "Final test reasons",
    unit: "reason",
    second: "ai",
    about:
      "Each written reason on the final test, scored against its item's rubric. The reasons come item by item, so one rubric stays in mind. Score the reason, not the option: a right option with no reason that shows why gets 0, and a wrong option can still name one element.",
    fields: [
      {
        id: "score",
        label: "Score",
        ordinal: true,
        codes: [
          { value: "0", label: "0", desc: "Neither element of the rubric, or only a wrong reason." },
          { value: "1", label: "1", desc: "One element of the rubric, or both said only vaguely." },
          { value: "2", label: "2", desc: "Both elements of the rubric, in any words." },
        ],
      },
    ],
  },
  {
    id: "writing",
    label: "Practice writing (ICAP)",
    unit: "piece of writing",
    second: "ai",
    about:
      "What a learner wrote on one practice problem. Direct condition: the working they typed and, after a wrong first answer, what they thought went wrong. Recursive condition: their correction to Kai after Kai's wrong answer, with Kai's attempt shown above it. Code the most engaged mode the writing shows, after ICAP (Chi and Wylie 2014: Interactive > Constructive > Active > Passive), then whether the idea it states is right. Code the writing, not the learner: a short sentence can be Constructive, and a long one Active.",
    fields: [
      {
        id: "mode",
        label: "Engagement (ICAP)",
        outcome: { label: "explains (Constructive or Interactive) or not", groups: [["P", "A"], ["C", "I"]] },
        codes: [
          { value: "P", label: "Passive: no content", desc: "Nothing about the problem: filler, a stray letter, off task, or only blame or feeling (“stupid mistake”)." },
          {
            value: "A",
            label: "Active: works with what is given",
            desc: "Manipulates what the problem or Kai gave without going beyond it: a calculation with the problem's numbers, the answer restated, a fact repeated without a reason, or saying that something went wrong without saying what. E.g. “(9 + 5) / 2 = 7”, “I forgot the formula”.",
          },
          {
            value: "C",
            label: "Constructive: generates an explanation",
            desc: "Says something the problem doesn't: why an answer is right or wrong, the rule that decides it, an inference with its reason, or what the learner had misunderstood and what holds instead. E.g. “B's lucky 9 gets averaged down once it's picked again, so greedy switches”, “I took the score to be only the average, but it's the average plus a bonus”.",
          },
          {
            value: "I",
            label: "Interactive: builds on Kai's reasoning",
            desc: "Constructive, and it takes up something specific Kai said or did and reasons about it: points to Kai's step, number or claim and says why it fails or holds, asks Kai about its own reasoning, or agrees with part and corrects another. Stating the rule without engaging with Kai's attempt is Constructive. Recursive condition only. E.g. “you said B's average is lower than A's, so why go to B?”.",
          },
        ],
      },
      {
        id: "idea",
        label: "The idea it states",
        described: true,
        codes: [
          { value: "correct", label: "A correct rule or reason", desc: "Every rule or reason it states about the strategies is right (an arithmetic slip doesn't count against it)." },
          { value: "wrong", label: "A wrong rule or reason", desc: "States at least one wrong rule or reason (a misconception), even beside correct ones. E.g. “after a bad start greedy stops and the average doesn't change”." },
          { value: "none", label: "No rule or reason", desc: "Only calculations, an answer, or nothing about the strategies." },
        ],
      },
    ],
  },
  {
    id: "survey",
    label: "Practice strategies (questions after the test)",
    unit: "learner",
    second: "ai",
    about:
      "One learner's two answers about practice, read together: what they did before calling Kai's answer right or wrong (the recursive condition only), and how they decided what to do after a wrong mark. Code what the learner says they did, not what you think they should have done. Where an answer fits two codes, take the one the learner acted on.",
    fields: [
      {
        id: "before",
        label: "Before calling Kai's answer",
        needs: "beforeCall",
        codes: [
          { value: "own", label: "Own answer, then Kai's answer", desc: "Worked out their own answer first and compared it with Kai's final answer; Kai's steps read only when Kai was wrong, or not mentioned. E.g. “solved it myself, then checked if Kai got the same”." },
          { value: "own-steps", label: "Own answer and Kai's steps", desc: "Worked out their own answer and also went through Kai's steps or reasoning as part of deciding. E.g. “solved it and compared both the answers and the steps”." },
          { value: "steps", label: "Kai's steps, no own answer", desc: "Judged Kai's reasoning by reading its steps, without solving the problem first. E.g. “read each of Kai's steps and checked it against what I had taught”." },
          { value: "quick", label: "Little or no checking", desc: "Skimmed, guessed, went with a feeling, or called it without reading much. E.g. “just clicked, I was tired”." },
          { value: "unclear", label: "Not codable", desc: "No strategy in the answer, off topic, or impossible to tell." },
        ],
      },
      {
        id: "decided",
        label: "After a wrong mark: what they did",
        codes: [
          { value: "idea", label: "Found the idea", desc: "Looked for or found the idea, rule or reasoning that was misunderstood (their own or Kai's), named or not, and acted on it. E.g. “saw Kai thought greedy never switches, so I explained that it keeps updating”." },
          { value: "step", label: "Found where", desc: "Located the step, the part of the problem or the misreading where it went wrong, without an idea behind it. E.g. “reread the question and saw I had misread a number”." },
          { value: "retry", label: "Tried again, no diagnosis", desc: "Picked another option, or rewrote or re-explained, without saying what had gone wrong. E.g. “chose the other option that seemed likely”, “rewrote it more simply”." },
          { value: "stuck", label: "Didn't know what went wrong", desc: "Says they could not tell why the answer was wrong. E.g. “I wasn't sure why it was wrong”." },
          { value: "none", label: "Saw no wrong mark", desc: "Says nothing was marked wrong for them." },
          { value: "unclear", label: "Not codable", desc: "Off topic, or impossible to tell." },
        ],
      },
      {
        id: "blame",
        label: "After a wrong mark: whose mistake",
        codes: [
          { value: "self", label: "My own understanding", desc: "The learner's own answer, reading or understanding. E.g. “I realised my error”, “I doubted I had understood it”." },
          { value: "teaching", label: "My teaching of Kai", desc: "What the learner had taught Kai was wrong or missing. E.g. “corrected what I had told Kai before”." },
          { value: "kai", label: "Kai's mistake", desc: "Kai's understanding, notes or reasoning, without the learner's teaching named as the cause. E.g. “found the idea Kai got wrong”." },
          { value: "none", label: "Nobody named", desc: "No one is said to be at fault, or no wrong mark was seen." },
        ],
      },
    ],
  },
];

export const taskOf = (id: string) => TASKS.find((t) => t.id === id);

/** The cookie (path /admin) that keeps a coder's name on this browser. */
export const CODER_COOKIE = "docendo_coder";
/** The AI rater's name in the codes; no person can take it. */
export const AI = "ai";
/** Substantial agreement (Landis and Koch 1977: .61 to .80), the threshold for going on with one rater. */
export const KAPPA_MIN = 0.61;
/** The calibration set: a quarter of the answers, at least 20 (all of them when there are fewer). */
export const CAL_MIN = 20;
export const CAL_SHARE = 0.25;

// ---------- agreement ----------

export type Pair = [string, string];

/**
 * Cohen's κ for two codes per unit. `categories` in the codebook's order; with `weights: "quadratic"` (an ordered scale)
 * a disagreement by k steps counts k² against agreement, as in statsmodels' cohens_kappa(wt="quadratic").
 */
export function cohenKappa(pairs: Pair[], categories: string[], weights: "none" | "quadratic" = "none"): number | null {
  const k = categories.length;
  const n = pairs.length;
  if (!n || k < 2) return null;
  const ix = new Map(categories.map((c, i) => [c, i]));
  const obs = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (const [a, b] of pairs) {
    const i = ix.get(a);
    const j = ix.get(b);
    if (i === undefined || j === undefined) continue;
    obs[i]![j]! += 1;
  }
  const row = obs.map((r) => r.reduce((s, x) => s + x, 0));
  const col = categories.map((_, j) => obs.reduce((s, r) => s + r[j]!, 0));
  const total = row.reduce((s, x) => s + x, 0);
  if (!total) return null;
  const w = (i: number, j: number) => (weights === "quadratic" ? (i - j) ** 2 : i === j ? 0 : 1);
  let dObs = 0;
  let dExp = 0;
  for (let i = 0; i < k; i++)
    for (let j = 0; j < k; j++) {
      dObs += w(i, j) * obs[i]![j]!;
      dExp += (w(i, j) * row[i]! * col[j]!) / total;
    }
  if (dExp === 0) return null; // one category only: κ is undefined
  return 1 - dObs / dExp;
}

/**
 * Krippendorff's α over every unit with two or more codes (any number of coders, any coder per unit). `ordinal`: the
 * ordinal difference over `categories` in order; otherwise nominal. As in the `krippendorff` Python package.
 */
export function krippendorffAlpha(units: string[][], categories: string[], level: "nominal" | "ordinal" = "nominal"): number | null {
  const k = categories.length;
  const ix = new Map(categories.map((c, i) => [c, i]));
  const o = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (const vals of units) {
    const v = vals.map((x) => ix.get(x)).filter((x): x is number => x !== undefined);
    const m = v.length;
    if (m < 2) continue;
    for (let a = 0; a < m; a++)
      for (let b = 0; b < m; b++) if (a !== b) o[v[a]!]![v[b]!]! += 1 / (m - 1);
  }
  const nc = o.map((r) => r.reduce((s, x) => s + x, 0));
  const n = nc.reduce((s, x) => s + x, 0);
  if (n < 2) return null;
  const d2 = (c: number, kk: number) => {
    if (c === kk) return 0;
    if (level === "nominal") return 1;
    const [lo, hi] = c < kk ? [c, kk] : [kk, c];
    let s = 0;
    for (let g = lo; g <= hi; g++) s += nc[g]!;
    return (s - (nc[c]! + nc[kk]!) / 2) ** 2;
  };
  let dObs = 0;
  let dExp = 0;
  for (let c = 0; c < k; c++)
    for (let kk = 0; kk < k; kk++) {
      dObs += o[c]![kk]! * d2(c, kk);
      dExp += nc[c]! * nc[kk]! * d2(c, kk);
    }
  if (dExp === 0) return null;
  return 1 - ((n - 1) * dObs) / dExp;
}

/** Landis and Koch's (1977) words for a κ. */
export const kappaReading = (k: number | null) => (k === null ? "undefined" : k > 0.8 ? "almost perfect" : k > 0.6 ? "substantial" : k > 0.4 ? "moderate" : k > 0.2 ? "fair" : k > 0 ? "slight" : "none");

export type FieldAgreement = { field: string; label: string; units: number; agree: number | null; kappa: number | null; alpha: number | null; weighted: boolean; outcome?: { label: string; agree: number | null; kappa: number | null } };

/** κ, α and plain agreement for one field over pairs of codes (and every code of each unit, for α). */
export function fieldAgreement(f: Field, pairs: Pair[], all: string[][] = pairs): FieldAgreement {
  const cats = f.codes.map((c) => c.value);
  return {
    field: f.id,
    label: f.label,
    units: pairs.length,
    agree: pairs.length ? pairs.filter(([a, b]) => a === b).length / pairs.length : null,
    kappa: cohenKappa(pairs, cats, f.ordinal ? "quadratic" : "none"),
    alpha: krippendorffAlpha(all, cats, f.ordinal ? "ordinal" : "nominal"),
    weighted: !!f.ordinal,
    ...(f.outcome ? { outcome: outcomeAgreement(f.outcome, pairs) } : {}),
  };
}

/** Agreement on the groups of codes the declared test tells apart. */
function outcomeAgreement({ label, groups }: NonNullable<Field["outcome"]>, pairs: Pair[]) {
  const group = (v: string) => String(groups.findIndex((g) => g.includes(v)));
  const p = pairs.map(([a, b]): Pair => [group(a), group(b)]);
  return { label, agree: p.length ? p.filter(([a, b]) => a === b).length / p.length : null, kappa: cohenKappa(p, groups.map((_, i) => String(i))) };
}

/** Substantial: κ ≥ .61 on what the declared test tells apart, or every pair agreeing where κ is undefined (one code used throughout). */
export const substantial = (a: FieldAgreement) => {
  const { kappa, agree } = a.outcome ?? a;
  return a.units > 0 && (kappa !== null ? kappa >= KAPPA_MIN : agree === 1);
};
/** The fields that hold the rest back: too little agreement, and not described only. */
const weakOf = (task: Task, agreement: FieldAgreement[]) => agreement.filter((a) => a.units && !task.fields.find((f) => f.id === a.field)?.described && !substantial(a));

// ---------- codes and units ----------

/**
 * One rater's code for one unit; the AI's also carries its reasons and the guidance version it was given. `at` is when
 * the coder first coded it, kept through later changes (it orders the colleagues: which two codes count); `changedAt`,
 * when they last changed it.
 */
export type CodeRecord = { coder: string; values: Record<string, string>; at: string; changedAt?: string; prompt?: string; reasons?: Record<string, string> };

/**
 * A colleague's code as saved: a first code, or a change to their own that keeps when it was first given. Null when
 * the values are the ones already saved (nothing to write, and no change to record).
 */
export function revise(prev: Pick<CodeRecord, "values" | "at"> | undefined, values: Record<string, string>, now: string): { values: Record<string, string>; at: string; changedAt?: string } | null {
  if (!prev) return { values, at: now };
  const keys = new Set([...Object.keys(prev.values), ...Object.keys(values)]);
  if ([...keys].every((k) => prev.values[k] === values[k])) return null;
  return { values, at: prev.at, changedAt: now };
}
/** The team's settled code for a unit two colleagues disagreed on, or one colleague's code reviewed beside the AI's. */
export type Settled = { by: string; values: Record<string, string>; at: string; note?: string };
/** A task's setup: who the second rater is, the calibration set (frozen when first made), the AI's guidance. */
export type TaskConfig = { second: Second; calibration: string[]; guidance: string; guidanceAt?: string; guidanceBy?: string };

/** The coder's key: the name as typed, trimmed and lowercased, so "Phil" and "phil " are one coder. */
export const coderKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 40);

/** The fields that apply to a unit (a field with `needs` only where the unit has that part). */
export const fieldsFor = (task: Task, has: (part: string) => boolean) => task.fields.filter((f) => !f.needs || has(f.needs));

/** A short fingerprint of the AI's guidance, so codes from older guidance are told apart. */
export function promptVersion(guidance: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < guidance.length; i++) h = Math.imul(h ^ guidance.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** The first two codes by time, each coder once. */
export function firstTwo(codes: CodeRecord[]): CodeRecord[] {
  const seen = new Set<string>();
  const out: CodeRecord[] = [];
  for (const c of [...codes].sort((a, b) => a.at.localeCompare(b.at))) {
    if (seen.has(c.coder)) continue;
    seen.add(c.coder);
    out.push(c);
    if (out.length === 2) break;
  }
  return out;
}

/** What the rules need to know about a unit (the server adds what a coder sees). */
export type UnitCore = { id: string; groupIx: number; shuffle: number; fields: Field[] };

/**
 * The calibration set: every group (item, problem) represented, a fixed shuffle within each, taken round-robin, so a
 * quarter of the units (at least 20) cover the items evenly. Made once and kept, so new sessions don't change it.
 */
export function pickCalibration(units: UnitCore[]): string[] {
  const size = Math.min(units.length, Math.max(CAL_MIN, Math.ceil(units.length * CAL_SHARE)));
  const groups = new Map<number, UnitCore[]>();
  for (const u of [...units].sort((a, b) => a.shuffle - b.shuffle)) groups.set(u.groupIx, [...(groups.get(u.groupIx) ?? []), u]);
  const lists = [...groups].sort((a, b) => a[0] - b[0]).map(([, l]) => l);
  const out: string[] = [];
  for (let i = 0; out.length < size; i++) for (const l of lists) if (l[i] && out.length < size) out.push(l[i]!.id);
  return out;
}

/** Halves of the calibration set: the AI's guidance is written on "tune", its agreement is judged on "check". */
export const halfOf = (cal: string[], id: string): "tune" | "check" | null => {
  const i = cal.indexOf(id);
  return i < 0 ? null : i % 2 === 0 ? "tune" : "check";
};

export type UnitState<U extends UnitCore = UnitCore> = U & {
  cal: boolean;
  half: "tune" | "check" | null;
  human: CodeRecord[];
  /** the AI's code with the current guidance, if any; `aiOld`: one with older guidance */
  ai?: CodeRecord;
  aiOld?: CodeRecord;
  settled?: Settled;
  /** the human code that counts: two colleagues' agreed or settled code, else the one colleague's */
  reference: Record<string, string | null>;
  /** the unit's final code: the human reference, else the AI's (outside the calibration set) */
  final: Record<string, string | null>;
  /** fields two colleagues disagree on and the team hasn't settled */
  open: string[];
};

export function unitState<U extends UnitCore>(u: U, codes: CodeRecord[], settled: Settled | undefined, cfg: TaskConfig): UnitState<U> {
  const version = promptVersion(cfg.guidance);
  const human = codes.filter((c) => c.coder !== AI).sort((a, b) => a.at.localeCompare(b.at));
  const aiCode = codes.find((c) => c.coder === AI);
  const two = firstTwo(human);
  const reference: Record<string, string | null> = {};
  for (const f of u.fields) {
    const [a, b] = two.map((c) => c.values[f.id]);
    if (two.length >= 2) reference[f.id] = a !== undefined && a === b ? a : (settled?.values[f.id] ?? null);
    else reference[f.id] = two.length === 1 ? (a ?? null) : null;
  }
  const open = two.length >= 2 ? u.fields.filter((f) => reference[f.id] === null).map((f) => f.id) : [];
  const cal = cfg.calibration.includes(u.id);
  const final: Record<string, string | null> = {};
  // a code reviewed beside the AI's is final, and the agreement keeps the one given before (reference)
  for (const f of u.fields) final[f.id] = human.length ? (two.length === 1 ? (settled?.values[f.id] ?? null) : null) ?? reference[f.id]! : !cal && aiCode ? (aiCode.values[f.id] ?? null) : null;
  return {
    ...u,
    cal,
    half: halfOf(cfg.calibration, u.id),
    human,
    ...(aiCode && aiCode.prompt === version ? { ai: aiCode } : aiCode ? { aiOld: aiCode } : {}),
    ...(settled ? { settled } : {}),
    reference,
    final,
    open,
  };
}

/**
 * The fields of a unit to review: one colleague coded it, the AI (current guidance) read it differently, and nobody has
 * decided yet. Only for fields in a declared test, and only once the calibration set is coded by both, so that no one
 * sees the AI's codes before giving their own.
 */
export function toReview<U extends UnitCore>(task: Task, units: UnitState<U>[]): { u: UnitState<U>; fields: Field[] }[] {
  if (units.some((u) => u.cal && (!u.human.length || !u.ai))) return [];
  const declared = new Set(task.fields.filter((f) => !f.described).map((f) => f.id));
  return units
    .filter((u) => u.human.length === 1 && u.ai)
    .map((u) => ({ u, fields: u.fields.filter((f) => declared.has(f.id) && u.reference[f.id] && u.ai!.values[f.id] && u.reference[f.id] !== u.ai!.values[f.id] && u.settled?.values[f.id] === undefined) }))
    .filter((x) => x.fields.length);
}

/** Colleague against colleague: the first two human codes of every calibration unit coded twice. */
export function humanAgreement(task: Task, units: UnitState[]): FieldAgreement[] {
  return task.fields.map((f) => {
    const pairs: Pair[] = [];
    const all: string[][] = [];
    for (const u of units) {
      if (!u.cal || !u.fields.some((x) => x.id === f.id)) continue;
      const vals = u.human.map((c) => c.values[f.id]).filter((v): v is string => v !== undefined);
      if (vals.length >= 2) all.push(vals);
      const [a, b] = firstTwo(u.human).map((c) => c.values[f.id]);
      if (a !== undefined && b !== undefined) pairs.push([a, b]);
    }
    return fieldAgreement(f, pairs, all);
  });
}

/**
 * The AI (current guidance) against the human codes, on one half of the calibration set or all of it. An answer two
 * colleagues coded differently is left out, also once it is settled: the team sees the AI's code while settling.
 */
export function aiAgreement(task: Task, units: UnitState[], half?: "tune" | "check"): FieldAgreement[] {
  return task.fields.map((f) => {
    const pairs: Pair[] = [];
    for (const u of units) {
      if (!u.cal || (half && u.half !== half) || !u.ai) continue;
      const [x, y] = firstTwo(u.human).map((c) => c.values[f.id]);
      const h = y === undefined || x === y ? x : undefined;
      const a = u.ai.values[f.id];
      if (h && a) pairs.push([h, a]);
    }
    return fieldAgreement(f, pairs);
  });
}

/** Colleague against colleague, per pair of colleagues: to find one who reads the codebook differently. */
export function pairwise(task: Task, units: UnitState[]) {
  const byPair = new Map<string, Map<string, Pair[]>>();
  for (const u of units) {
    const two = firstTwo(u.human);
    if (two.length < 2) continue;
    const [a, b] = [...two].sort((x, y) => x.coder.localeCompare(y.coder));
    const key = `${a!.coder}\u0000${b!.coder}`;
    const m = byPair.get(key) ?? new Map<string, Pair[]>();
    for (const f of u.fields) {
      const va = a!.values[f.id];
      const vb = b!.values[f.id];
      if (va !== undefined && vb !== undefined) m.set(f.id, [...(m.get(f.id) ?? []), [va, vb]]);
    }
    byPair.set(key, m);
  }
  return [...byPair].map(([key, m]) => ({
    coders: key.split("\u0000") as [string, string],
    fields: task.fields.map((f) => ({ field: f.id, units: (m.get(f.id) ?? []).length, kappa: cohenKappa(m.get(f.id) ?? [], f.codes.map((c) => c.value), f.ordinal ? "quadratic" : "none") })),
  }));
}

export type Gate = { open: boolean; why: string; agreement: FieldAgreement[] };

/**
 * May one rater go on alone? With a colleague as second rater: once every calibration unit has two human codes and
 * every field agrees substantially. With the AI: once every calibration unit has a human code and the AI, with the
 * current guidance, agrees substantially with them on the held-out half.
 */
export function gate(task: Task, units: UnitState[], cfg: TaskConfig): Gate {
  const cal = units.filter((u) => u.cal);
  if (!cal.length) return { open: false, why: "No answers to code yet.", agreement: [] };
  if (cfg.second === "human") {
    const missing = cal.filter((u) => firstTwo(u.human).length < 2).length;
    const agreement = humanAgreement(task, units);
    if (missing) return { open: false, why: `${missing} of ${cal.length} calibration answers still need two colleagues' codes.`, agreement };
    const weak = weakOf(task, agreement);
    if (weak.length) return { open: false, why: `Below κ ${KAPPA_MIN} on ${weak.map((a) => a.label).join(", ")}: sharpen the codebook together, recode the calibration set, then go on.`, agreement };
    return { open: true, why: "Two colleagues agree substantially on the calibration set: one code per answer from here.", agreement };
  }
  const missing = cal.filter((u) => !u.human.length).length;
  const agreement = aiAgreement(task, units, "check");
  if (missing) return { open: false, why: `${missing} of ${cal.length} calibration answers still need a colleague's code.`, agreement };
  const noAi = cal.filter((u) => !u.ai).length;
  if (noAi) return { open: false, why: `The AI hasn't coded ${noAi} calibration answers with the current guidance yet.`, agreement };
  // people coded every answer themselves: nothing rests on the AI
  if (units.every((u) => u.cal && u.fields.every((f) => u.final[f.id] !== null))) return { open: true, why: "People coded and settled every answer; none of the AI's codes are used.", agreement };
  const weak = weakOf(task, agreement);
  if (weak.length) return { open: false, why: `The AI is below κ ${KAPPA_MIN} on the held-out half for ${weak.map((a) => a.label).join(", ")}: improve its guidance from the tuning half and run it again.`, agreement };
  return { open: true, why: "The AI agrees substantially with your codes on the held-out half: it may code the rest.", agreement };
}

/**
 * How many human codes a unit still wants from colleagues: two (colleague as second rater) or one (AI as second rater)
 * in the calibration set; outside it, one, but only once the gate is open and nobody (the AI included) has coded it.
 */
export function humanNeed(u: UnitState, cfg: TaskConfig, open: boolean): number {
  if (u.cal) return Math.max(0, (cfg.second === "human" ? 2 : 1) - u.human.length);
  return open && !u.human.length && !u.ai && !u.aiOld ? 1 : 0;
}

/**
 * What a unit is to a colleague: one they should code (`needed`), a second opinion they may give (a calibration unit
 * one other colleague has coded, with the AI as second rater: nothing waits for it, but it compares colleague with
 * colleague), or nothing (theirs already, or it wants no more codes).
 */
export function mayCode(u: UnitState, coder: string, cfg: TaskConfig, open: boolean): "needed" | "second" | null {
  if (u.human.some((c) => c.coder === coder)) return null;
  if (humanNeed(u, cfg, open) > 0) return "needed";
  return u.cal && u.human.length === 1 ? "second" : null;
}

/** The next unit for a colleague: needed ones first (calibration, then coding order), then second opinions. */
export function nextFor<U extends UnitState>(units: U[], coder: string, cfg: TaskConfig, open: boolean): U | null {
  const free = units.filter((u) => mayCode(u, coder, cfg, open));
  if (!free.length) return null;
  const rank = (u: U) => [mayCode(u, coder, cfg, open) === "needed" ? 0 : 1, u.cal ? 0 : 1, u.groupIx, u.human.length ? 0 : 1, u.shuffle];
  return free.sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
    return 0;
  })[0]!;
}
