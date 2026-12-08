// The research log as tables: one row per session, chat turn, practice problem, test answer and video event.
// Shared by `pnpm events export` (CSV files) and the admin dashboard, so both always count the same way.
// Pure: no file or network access here.

import { seedOf } from "./order";

export type Ev = { t: string; sid: string; at: string; [k: string]: unknown };
export type Tables = ReturnType<typeof tables>;


export const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return "";
  let s = typeof v === "object" ? JSON.stringify(v) : String(v);
  // what learners type ends up here: a cell starting with = + - @ (or a tab/CR) would run as a formula in Excel or
  // Sheets, so it gets a leading apostrophe (shown as text). Plain negative numbers stay numbers.
  if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: Record<string, unknown>[]) => {
  if (!rows.length) return "";
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
};
// browser events carry their own timestamp (clientAt); the server stamps `at` when a batch arrives
const ms = (e: Ev | undefined) => (e ? (typeof e.clientAt === "number" ? e.clientAt : Date.parse(e.at)) : null);
const minutes = (a: number | null, b: number | null) => (a !== null && b !== null ? Math.round(((b - a) / 60_000) * 100) / 100 : null);
const count = <T,>(xs: T[], f: (x: T) => boolean) => xs.filter(f).length;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export const mean = (xs: number[]) => (xs.length ? Math.round((sum(xs) / xs.length) * 10) / 10 : null);

/** Whose sessions a view counts: participants (their own code, not demo), the team's and test sessions, or all. */
export type Scope = "participants" | "team" | "all";
export const scopeOf = (v: string | undefined): Scope => (v === "team" || v === "all" ? v : "participants");
export const inScope = (s: Record<string, unknown>, scope: Scope) => {
  const participant = s.entry === "participant" && !s.demo;
  return scope === "all" || (scope === "participants" ? participant : !participant);
};

/** The parts of a session that each have a time (Study setup), as the export's column names: time<Part>Min. */
export const TIME_PARTS = [
  ["Pretest1", "Pretest, part 1"],
  ["Pretest2", "Pretest, part 2"],
  ["Watch", "Lesson"],
  ["Teach", "Teaching Kai"],
  ["Practice", "Practice"],
  ["Test1", "Test, part 1"],
  ["Test2", "Test, part 2"],
] as const;
type Timed = { step?: unknown; part?: unknown; ms?: unknown; limitMs?: unknown };
const partKey = (t: Timed) => {
  const step = String(t.step ?? "");
  const n = typeof t.part === "number" ? t.part : 1;
  return step === "pretest" ? `Pretest${n}` : step === "test" || step === "followup" ? `Test${n}` : step === "watch" ? "Watch" : step === "teach" ? "Teach" : step === "practice" ? "Practice" : null;
};
const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * How long each step and part took against its time (components/StepClock.tsx): the pretest's and the test's from
 * their graded records (sent with the answers), the others from the browser's step_time events; the first of each.
 * <part>Min spent, <part>RecMin the time it had, <part>DiffMin spent minus it (negative: under it).
 */
function timeColumns(evs: Ev[]): Record<string, number | null> {
  const server = evs.filter((e) => e.t === "pretest" || e.t === "grade").flatMap((e) => (Array.isArray(e.times) ? (e.times as Timed[]) : []));
  const client = evs.filter((e) => e.t === "client_step_time") as Timed[];
  const out: Record<string, number | null> = {};
  for (const t of [...server, ...client]) {
    const k = partKey(t);
    if (!k || out[`time${k}Min`] !== undefined || typeof t.ms !== "number" || typeof t.limitMs !== "number") continue;
    out[`time${k}Min`] = round2(t.ms / 60_000);
    out[`time${k}RecMin`] = round2(t.limitMs / 60_000);
    out[`time${k}DiffMin`] = round2((t.ms - t.limitMs) / 60_000);
  }
  return out;
}

/**
 * Starts from one browser with a participant code for everyone (2026-11-17): each such session's priorNumber (the
 * cookie, or the page's storage) points to the number that browser got before, so the starts form a chain. Per
 * session: firstNumber, the first number that browser got (its own when it is the first); startNo, its place in the
 * chain; browserStarts, how many starts the chain has. A second start is the same person starting again, or someone
 * else on the same computer: a flag for the analysis, never a merge. Other sessions: null.
 */
function browserStarts(sessions: Record<string, unknown>[]) {
  const isNumber = (v: unknown) => typeof v === "string" && /^[1-9]\d{7}$/.test(v);
  const main = sessions.filter((s) => s.phase === "main" && isNumber(s.pid));
  const before = new Map(main.map((s) => [String(s.pid), isNumber(s.priorNumber) ? String(s.priorNumber) : null]));
  const chain = (n: string) => {
    const seen = new Set<string>();
    let at = n;
    while (before.get(at) && !seen.has(at)) {
      seen.add(at);
      at = before.get(at)!;
    }
    return { first: at, no: seen.size + 1 };
  };
  const count = new Map<string, number>();
  for (const s of main) {
    const { first } = chain(String(s.pid));
    count.set(first, (count.get(first) ?? 0) + 1);
  }
  for (const s of sessions) {
    const c = s.phase === "main" && isNumber(s.pid) ? chain(String(s.pid)) : null;
    s.firstNumber = c?.first ?? null;
    s.startNo = c?.no ?? null;
    // an earlier start whose session isn't in the log counts as one too
    s.browserStarts = c ? Math.max(c.no, count.get(c.first) ?? 1) : null;
  }
}

/**
 * Mark the sessions the team hid from the results (the admin panel's session page; lib/server/admindata.ts: listHidden):
 * `hidden` true or false, `hiddenNote` (the reason given) and `hiddenAt`. Shared by the admin panel and `pnpm events export`.
 */
export function markHidden<T extends Record<string, unknown>>(sessions: T[], hidden: Record<string, { note?: string; at?: string }>) {
  return sessions.map((s) => {
    const h = hidden[String(s.sid)];
    return { ...s, hidden: !!h, hiddenNote: h?.note || null, hiddenAt: h?.at || null };
  });
}

export function tables(events: Ev[]) {
  events.sort((a, b) => a.at.localeCompare(b.at) || Number(a.seq ?? 0) - Number(b.seq ?? 0));
  const bySid = new Map<string, Ev[]>();
  for (const e of events) (bySid.get(e.sid) ?? bySid.set(e.sid, []).get(e.sid)!).push(e);

  const sessions: Record<string, unknown>[] = [];
  const turns: Record<string, unknown>[] = [];
  const practice: Record<string, unknown>[] = [];
  const test: Record<string, unknown>[] = [];
  const reasons: Record<string, unknown>[] = [];
  const video: Record<string, unknown>[] = [];
  const feedback: Record<string, unknown>[] = [];
  const survey: Record<string, unknown>[] = [];

  for (const [sid, evs] of bySid) {
    const of = (t: string) => evs.filter((e) => e.t === t);
    const first = (t: string, f: (e: Ev) => boolean = () => true) => evs.find((e) => e.t === t && f(e));
    const view = (path: string) => first("client_page_view", (e) => e.path === path);
    const start = first("session_start");
    const chat = of("chat_turn");
    const grade = first("grade");
    const lastTurn = chat[chat.length - 1];
    const watchDone = first("client_watch_continue");
    const tAt = { start: ms(start), watch: ms(view("/watch")), teach: ms(view("/teach")), practice: ms(view("/practice")), test: ms(view("/exercises")), results: ms(first("client_test_submit")) ?? ms(grade) };
    const llm = [...chat, ...of("practice_kai_solve"), ...of("practice_kai_reteach"), ...of("voice"), ...of("voice_preview")].flatMap((c) => (c.llm as { ms: number; usage: { promptTokens: number; completionTokens: number; costUsd?: number } }[]) ?? []);
    const moods = chat.map((c) => String(c.mood));
    const moves = chat.map((c) => String((c.move as { type: string })?.type));
    const intents = chat.map((c) => String(c.intent));

    sessions.push({
      sid,
      pid: start?.pid ?? null,
      condition: start?.condition ?? "direct", // sessions before conditions existed were all direct
      entry: start?.entry ?? null, // participant (own code), trial, team (shared or team code) or open
      codeLabel: (start?.code as { label?: string } | null | undefined)?.label || null, // the label of a code made in the admin panel
      codeId: (start?.code as { id?: string } | null | undefined)?.id || null, // its id (a participant code for everyone: pid is the person's number)
      // a participant code for everyone: the number this browser had before (the same person starting again, or someone
      // else on the same computer); null: none
      priorNumber: start?.priorNumber ?? null,
      priorFrom: start?.priorFrom ?? null, // where the browser's earlier number came from: cookie, browser (the page's storage) or both
      numberCopied: of("client_number_copy").length, // copied their participant number at the end
      phase: start?.phase ?? "main", // main: the whole session; delayed: the follow-up test on its own, days later
      form: start?.form ?? "A", // the test form this session took (the delayed test takes the other)
      pretestSet: start?.pretestSet ?? null, // the pretest set assigned at the start (balanced with the form; older sessions: none)
      topic: start?.topic ?? "bandits", // the topic pack (sessions before topics were selectable: bandits)
      settingsVersion: start?.settings ?? null, // the study settings it started under (admin panel, Settings)
      flow: ((start?.config as { flow?: string[] } | undefined)?.flow ?? []).join(" ") || null, // the steps it ran (lib/flow.ts)
      lastAt: evs[evs.length - 1]?.at ?? null, // the last thing logged (for the Live page)
      lastPath: [...of("client_page_view")].pop()?.path ?? null,
      consent: start?.consent ?? null,
      infoSheetOpened: of("client_info_sheet_open").length, // opened the participant information sheet from the consent (2026-11-17: before Start, sent once the session began)
      daysSinceTest: start?.daysSinceTest ?? null, // delayed sessions: days between the final test and this one
      openedEarly: start?.openedEarly ?? null, // delayed sessions: opened early from the admin panel (Follow-up), not on the schedule
      since: grade?.since ?? null, // delayed sessions: studied the topic since? (no, a little, a lot)
      // after the final test, before the score (topics/bandits/survey.json): scales 1 to 7; lightScale = the manipulation
      // check since 2026-11-13 (1 my own understanding … 7 Kai's); lights = the earlier choice (0 my own, 1 Kai's, 2 not
      // sure); calls (recursive only): what a call on Kai's answer rested on (0 its steps, 1 my own answer, 2 Kai sounded
      // sure, 3 a guess); leak: Kai seemed to know something it wasn't told (0 no, 1 yes, 2 not sure); help besides a
      // dictionary (0 none, 1 own notes, 2 the web or another AI, 3 something else)
      surveyOn: (start?.config as { survey?: boolean } | undefined)?.survey ?? null, // the questions were on at the start (null: before 2026-11-17, not logged)
      surveySkipped: first("client_survey")?.skipped ?? null,
      surveyEffort: first("client_survey")?.effort ?? null,
      surveyResponsible: first("client_survey")?.responsible ?? null,
      surveyUnderstand: first("client_survey")?.understand ?? null,
      surveyPractice: first("client_survey")?.practice ?? null,
      surveyEnjoy: first("client_survey")?.enjoy ?? null,
      surveyLights: first("client_survey")?.lights ?? null,
      surveyLightScale: first("client_survey")?.lightScale ?? null,
      surveyDiscouraging: first("client_survey")?.discouraging ?? null, // 2026-11-17: how discouraging a wrong mark in practice was (1 not at all … 7 very)
      surveyCalls: first("client_survey")?.calls ?? null,
      surveyLeak: first("client_survey")?.leak ?? null,
      surveyHelp: first("client_survey")?.help ?? null,
      // the open questions (qualitative analysis): the learner's own words
      surveyHelped: first("client_survey")?.helped ?? null,
      surveyDifficulty: first("client_survey")?.difficulty ?? null,
      surveyDecided: first("client_survey")?.decided ?? null,
      surveyBeforeCall: first("client_survey")?.beforeCall ?? null, // recursive only: what the learner did before calling Kai's answer
      // the practice the learner actually did: their condition, or the view a team session switched to
      practiceView: of("practice_kai_solve").length ? "recursive" : of("practice_check").length ? "direct" : null,
      demo: start?.demo ?? null,
      browser: (start?.device as { browser?: string })?.browser ?? null,
      os: (start?.device as { os?: string })?.os ?? null,
      mobile: (start?.device as { mobile?: boolean })?.mobile ?? null,
      startedAt: start?.at ?? evs[0]?.at,
      minWatch: minutes(tAt.watch, tAt.teach),
      minTeach: minutes(tAt.teach, tAt.practice),
      minPractice: minutes(tAt.practice, tAt.test),
      minTest: minutes(tAt.test, tAt.results),
      minTotal: minutes(tAt.start, tAt.results),
      reachedStep: tAt.results ? "results" : tAt.test ? "test" : tAt.practice ? "practice" : tAt.teach ? "teach" : tAt.watch ? "watch" : first("pretest") || view("/pretest") ? "pretest" : "start",
      watchedSec: watchDone?.watchedTotal ?? null,
      lessonSec: watchDone?.totalSec ?? null,
      watchedAll: watchDone?.allWatched ?? null,
      videoSeeks: of("client_video_seek").length,
      videoPauses: of("client_video_pause").length,
      videoRateChanges: of("client_video_rate").length,
      turns: chat.length,
      learnerChars: sum(chat.map((c) => Number(c.chars))),
      meanChars: mean(chat.map((c) => Number(c.chars))),
      meanWords: mean(chat.map((c) => Number(c.words))),
      meanComposeSec: mean(chat.filter((c) => c.composeMs != null).map((c) => Number(c.composeMs) / 1000)),
      pastes: of("client_paste").length,
      pastesBlocked: of("client_paste_blocked").length, // a text lesson: pasting into the chat is off
      // a text lesson: time on the reading page, how far down it the learner got, copy attempts, messages Kai answered
      // as copied, and the share of the learner's words in runs of 8 or more taken from the text
      readSec: first("client_read_continue")?.readSec ?? null,
      readReachedPct: first("client_read_continue")?.reachedPct ?? null,
      readCopyAttempts: of("client_read_copy_attempt").length,
      copiedMessages: chat.filter((c) => c.copied === true).length,
      lessonOverlapShare: (() => {
        const ov = chat.map((c) => c.overlap as { words: number; inRuns: number } | null | undefined).filter((o): o is { words: number; inRuns: number } => !!o);
        const words = sum(ov.map((o) => o.words));
        return words ? Math.round((sum(ov.map((o) => o.inRuns)) / words) * 1000) / 1000 : null;
      })(),
      pastedChars: sum(chat.map((c) => Number(c.pastedChars ?? 0))),
      dictatedChars: sum(chat.map((c) => Number(c.dictatedChars ?? 0))),
      voiceSec: Math.round(sum(of("voice").map((e) => Number(e.sec ?? 0)))),
      kaiConfused: count(moods, (m) => m === "confused"),
      kaiOkay: count(moods, (m) => m === "okay"),
      kaiGreat: count(moods, (m) => m === "great"),
      kaiNeutral: count(moods, (m) => m === "neutral"),
      kaiUnhappyShare: chat.length ? Math.round((count(moods, (m) => m === "confused") / chat.length) * 100) / 100 : null,
      followUps: count(moves, (m) => m === "followUp"),
      nudges: count(moves, (m) => m === "nudge"),
      ideasOpened: count(moves, (m) => m === "open"),
      ideasParked: chat.filter((c) => (c.move as { closure?: string })?.closure === "parked").length,
      answersToLearner: count(moves, (m) => m === "answer"),
      misconceptionMoves: count(moves, (m) => m === "misconception"),
      misconceptionsStated: sum(chat.map((c) => ((c.misconceptions as unknown[]) ?? []).length)),
      contradictions: count(moves, (m) => m === "contradict"),
      intentOffTopic: count(intents, (i) => i === "off_topic"),
      intentUnsure: count(intents, (i) => i === "unsure"),
      intentMoveOn: count(intents, (i) => i === "move_on"),
      intentAskKai: count(intents, (i) => i === "ask_kai"),
      droppedVerdicts: sum(chat.map((c) => ((c.dropped as unknown[]) ?? []).length)),
      leakTurns: count(chat, (c) => ((c.leaked as unknown[]) ?? []).length > 0),
      fallbacks: count(chat, (c) => !!c.fallback),
      degradedTurns: count(chat, (c) => ((c.degraded as unknown[]) ?? []).length > 0), // offline judge or writer: the model account was out of credits
      chatErrors: of("chat_error").length,
      factsCorrect: (lastTurn?.score as { correct?: number })?.correct ?? 0,
      factsPartial: (lastTurn?.score as { partial?: number })?.partial ?? 0,
      factsTotal: (lastTurn?.score as { total?: number })?.total ?? null,
      finalProgress: lastTurn?.progress ?? 0,
      readyReason: chat.find((c) => c.readyReason)?.readyReason ?? (first("client_skip_confirm") ? "skipped" : null),
      teachElapsedMinAtEnd: lastTurn?.elapsedMs != null ? Math.round((Number(lastTurn.elapsedMs) / 60_000) * 100) / 100 : null,
      helpOpens: of("client_help_open").length,
      mindViews: count(of("client_view_toggle"), (e) => e.to === "mind"),
      skipOpened: of("client_skip_open").length,
      notebookEntriesAtEnd: (() => {
        const snap = [...of("notebook_snapshot")].pop();
        return snap ? ((snap.notebook as unknown[]) ?? []).length : null;
      })(),
      practiceChecks: of("practice_check").length,
      practiceSolved: new Set(of("practice_check").filter((e) => e.correct).map((e) => e.id)).size,
      practiceFirstTry: count(of("practice_check"), (e) => e.correct === true && Number(e.attempt ?? 1) === 1),
      practiceOnRetry: count(of("practice_check"), (e) => e.correct === true && Number(e.attempt ?? 1) > 1),
      practiceRound1: new Set(of("practice_check").filter((e) => e.correct && Number(e.round) === 1).map((e) => e.id)).size,
      practiceRound2: new Set(of("practice_check").filter((e) => e.correct && Number(e.round) === 2).map((e) => e.id)).size,
      practiceSkipped: of("client_practice_skip").length,
      // recursive feedback: Kai's attempts from its notebook
      kaiSolved: of("practice_kai_solve").length,
      kaiFirstTry: count(of("practice_kai_solve"), (e) => e.correct === true),
      kaiOnRetry: count(of("practice_kai_reteach"), (e) => e.correct === true),
      reteaches: of("practice_kai_reteach").length,
      kaiStepClicks: of("client_practice_kai_step_click").length,
      kaiOffline: count([...of("practice_kai_solve"), ...of("practice_kai_reteach")], (e) => e.by === "offline"),
      kaiLeakSteps: count([...of("practice_kai_solve"), ...of("practice_kai_reteach")], (e) => ((e.leaked as unknown[]) ?? []).length > 0),
      // the solver's replies set aside because they named a point Kai wasn't taught (2026-11-17: never shown; a high
      // count means the model keeps trying, and learners wait for the retries or get the offline attempt)
      kaiLeaksSetAside: [...of("practice_kai_solve"), ...of("practice_kai_reteach")].reduce((n, e) => n + ((e.errors as unknown[]) ?? []).filter((x) => String(x).startsWith("leak:")).length, 0),
      practiceHints: of("practice_hint").length,
      practiceSolutions: of("practice_solution").length, // older sessions only: solutions now come after the test
      practiceTimeUp: of("client_practice_time_up").length > 0,
      practiceLeftSec: first("client_practice_leave")?.leftMs != null ? Math.round(Number(first("client_practice_leave")!.leftMs) / 1000) : null,
      // going back over the problems with the time left (2026-11-16): problems opened again and the seconds on them, and
      // how often the pop-up "Go on to the final test?" (going on with time left) was answered "Keep preparing"
      practiceRevisits: count(of("client_practice_problem_show"), (e) => e.revisit === true),
      practiceReviewSec: Math.round(sum(of("client_practice_problem_leave").filter((e) => e.revisit === true).map((e) => Number(e.ms ?? 0))) / 1000),
      practiceKeptPreparing: count(of("client_practice_ready"), (e) => e.go === false),
      pretestScore: first("pretest")?.score ?? null, // knowledge items right, of pretestOf
      pretestOf: first("pretest")?.of ?? null,
      pretestDontKnow: first("pretest")?.dontKnow ?? null,
      // the time limits: which steps ended because their time ran out
      pretestTimedOut: first("pretest") ? !!first("pretest")!.timedOut : null,
      pretestUnanswered: first("pretest")?.unanswered ?? null,
      readTimedOut: first("client_read_continue") ? !!first("client_read_continue")!.timedOut : null,
      teachTimedOut: of("client_teach_time_up").length > 0,
      testTimedOut: grade ? !!grade.timedOut : null,
      // the shared code's debug skip: steps skipped without waiting (team sessions only)
      debugSkips: of("client_debug_skip").length,
      // each step's and part's time against its recommended time (the pilot's soft timing; hard limits too)
      ...timeColumns(evs),
      // every pretest answer, by item id (any topic pack), with the pretest's version; the three after it are the bandits
      // pack's background items, kept as named columns for the analysis scripts (q1 to q3; b1 and b2 before 2026-11-02)
      pretestAnswers: first("pretest")?.answers ?? null,
      pretestVersion: first("pretest")?.version ?? null,
      rlCourse: ((a) => (a ? (a.q1 ?? a.b1) === 0 : null))(first("pretest")?.answers as Record<string, number> | undefined), // or bandits covered in a course
      heardOfBandits: ((a) => a?.q2 ?? a?.b2 ?? null)(first("pretest")?.answers as Record<string, number> | undefined), // q2: 0 never heard, 1 the name, 2 roughly how they work, 3 could explain one (b2: 0 to 2)
      statsCourse: (first("pretest")?.answers as Record<string, number> | undefined)?.q3 ?? null, // 0 passed one, 1 taking one now, 2 no
      // the knowledge sets taken, in order (a pilot: every set), and the score in each
      pretestSets: ((first("pretest")?.sets as string[] | undefined) ?? []).join(" ") || null,
      ...Object.fromEntries(Object.entries((first("pretest")?.setScores as Record<string, { score: number; of: number }> | undefined) ?? {}).flatMap(([set, v]) => [[`pretestScore_${set}`, v.score], [`pretestOf_${set}`, v.of]])),
      excluded: first("pretest")?.excluded ?? null, // an RL course, or could explain a bandit algorithm: keep the data, leave out of the main analysis
      minPretest: minutes(ms(view("/pretest")), tAt.watch),
      testScore: grade?.score ?? null,
      feedbackRating: [...of("client_feedback")].pop()?.rating ?? null,
      feedback: [...of("client_feedback")].pop()?.text ?? null,
      testOf: grade?.of ?? null,
      // the pilot's two-form test: the forms in the order taken, each form's score (complete: the anchor counts in
      // both), "I don't know" answers, reasons written, and minutes on each part
      testForms: ((grade?.forms as string[] | undefined) ?? (grade ? [String(grade.form ?? "A")] : [])).join(" ") || null,
      testScoreA: (grade?.formScores as Record<string, { score: number }> | undefined)?.A?.score ?? null,
      testOfA: (grade?.formScores as Record<string, { of: number }> | undefined)?.A?.of ?? null,
      testScoreB: (grade?.formScores as Record<string, { score: number }> | undefined)?.B?.score ?? null,
      testOfB: (grade?.formScores as Record<string, { of: number }> | undefined)?.B?.of ?? null,
      testDontKnow: grade?.dontKnow ?? null,
      testReasons: grade ? count((grade.items as { reason?: string | null }[]) ?? [], (it) => !!it.reason?.trim()) : null,
      minTestPart1: first("client_test_part") ? minutes(tAt.test, ms(first("client_test_part"))) : null,
      minTestPart2: first("client_test_part") ? minutes(ms(first("client_test_part")), tAt.results) : null,
      tabHidden: of("client_tab_hidden").length,
      tabAwaySec: Math.round(sum(of("client_tab_visible").map((e) => Number(e.awayMs ?? 0))) / 1000),
      llmCalls: llm.length,
      llmSec: Math.round(sum(llm.map((c) => c.ms)) / 100) / 10,
      tokensIn: sum(llm.map((c) => c.usage.promptTokens)),
      tokensOut: sum(llm.map((c) => c.usage.completionTokens)),
      costUsd: Math.round(sum(llm.map((c) => c.usage.costUsd ?? 0)) * 10000) / 10000,
    });

    for (const c of chat) {
      const mv = c.move as { type: string; node: string | null; fact: string | null; closure: string | null; cue: string | null };
      turns.push({
        sid,
        turn: c.turn,
        at: c.at,
        elapsedSec: c.elapsedMs != null ? Math.round(Number(c.elapsedMs) / 1000) : null,
        composeSec: c.composeMs != null ? Math.round(Number(c.composeMs) / 1000) : null,
        chars: c.chars,
        words: c.words,
        pastedChars: c.pastedChars,
        dictatedChars: c.dictatedChars ?? 0,
        // a text lesson: the longest run of words from the text, the message's words in shared runs of 8 or more, and
        // whether Kai answered it as copied (nothing judged)
        lessonRun: (c.overlap as { longest?: number } | null | undefined)?.longest ?? null,
        lessonWordsInRuns: (c.overlap as { inRuns?: number } | null | undefined)?.inRuns ?? null,
        copied: c.copied === true,
        intent: c.intent,
        judged: ((c.judged as { fact: string; verdict: string }[]) ?? []).map((v) => `${v.fact}:${v.verdict}`).join(" "),
        newCorrect: ((c.newCorrect as string[]) ?? []).join(" "),
        dropped: ((c.dropped as unknown[]) ?? []).length,
        mood: c.mood,
        kaiHappy: c.kaiHappy,
        move: mv?.type,
        node: mv?.node,
        fact: mv?.fact,
        closure: mv?.closure,
        cue: mv?.cue,
        // Kai's fixed questions (script.json): the question this message answered, and whether Kai asked to say more
        scriptQuestion: (c.script as { asked?: string } | null | undefined)?.asked ?? null,
        sayMore: (c.script as { sayMore?: boolean } | null | undefined)?.sayMore ?? null,
        scriptBack: (c.script as { back?: boolean } | null | undefined)?.back ?? null, // the next question is one left unanswered, asked again
        reaction: (c.script as { reaction?: string } | null | undefined)?.reaction ?? null, // what Kai reacted to: answered, more, again, askedKai, unsure, moveOn, end
        scriptProbe: (c.script as { probe?: string | null } | null | undefined)?.probe ?? null, // the fact Kai's next follow-up asks about
        scriptCovered: ((c.script as { covered?: string[] } | null | undefined)?.covered ?? []).join(" ") || null, // questions skipped: their facts already taught
        scriptGated: ((c.script as { gated?: string[] } | null | undefined)?.gated ?? []).join(" ") || null, // questions waiting: they name a term the learner hasn't used
        scriptRestart: (c.script as { restart?: boolean } | null | undefined)?.restart ?? null, // the session was saved under an earlier version of the questions
        // the wrong beliefs this message stated, as the fact each contradicts (or its idea, when none)
        misconceptionFacts: ((c.misconceptions as { node?: string; fact?: string | null }[]) ?? []).map((m) => m.fact ?? `${m.node}:none`).join(" ") || null,
        // the checks around the judge this turn: verdicts dropped, downgraded or un-pinned (the dropped list says which)
        judgeChecks: ((c.dropped as { fact?: string }[]) ?? []).map((d) => d.fact).join("; ") || null,
        leaked: ((c.leaked as string[]) ?? []).join(" "),
        // Kai's notes (notes.ts): how many verdicts got Kai's words around the learner's, and how many it refused
        notesWithAdded: [...((c.judged as { note?: string | null }[]) ?? []), ...((c.misconceptions as { note?: string | null }[]) ?? [])].filter((v) => v.note).length,
        notesRefused: ((c.notesDropped as unknown[]) ?? []).length,
        fallback: c.fallback,
        progress: c.progress,
        factsCorrect: (c.score as { correct: number })?.correct,
        done: c.done,
        readyReason: c.readyReason,
        latencyMs: c.latencyMs,
        message: c.message,
        reply: c.reply,
      });
    }

    const ids = [...new Set([...of("practice_check"), ...of("practice_hint"), ...of("practice_solution"), ...of("practice_kai_solve"), ...of("client_practice_problem_show")].map((e) => String(e.id)))].sort();
    for (const id of ids) {
      const checks = of("practice_check").filter((e) => e.id === id);
      const firstRight = checks.findIndex((e) => e.correct);
      const sol = first("practice_solution", (e) => e.id === id);
      practice.push({
        sid,
        condition: start?.condition ?? "direct",
        id,
        round: checks[0]?.round ?? first("practice_kai_solve", (e) => e.id === id)?.round ?? first("client_practice_problem_show", (e) => e.id === id)?.round ?? null,
        // time on the problem, from when it was shown until the learner moved on
        sec: Math.round(sum(of("client_practice_problem_leave").filter((e) => e.id === id).map((e) => Number(e.ms ?? 0))) / 1000),
        kaiFirstTry: first("practice_kai_solve", (e) => e.id === id)?.correct ?? null,
        kaiRetry: first("practice_kai_reteach", (e) => e.id === id)?.correct ?? null,
        reteach: first("practice_kai_reteach", (e) => e.id === id)?.message ?? null,
        // the learner's call on Kai's attempts before the light ("right"/"wrong"), and whether it matched
        kaiCallFirst: first("client_practice_kai_call", (e) => e.id === id && e.attempt === 1)?.call ?? null,
        kaiCallRetry: first("client_practice_kai_call", (e) => e.id === id && e.attempt === 2)?.call ?? null,
        kaiCallsRight: of("client_practice_kai_call").filter((e) => e.id === id && e.agreed === true).length,
        kaiCalls: of("client_practice_kai_call").filter((e) => e.id === id).length,
        firstTryCorrect: checks.length ? !!checks[0]!.correct : null,
        // direct feedback: the learner's sentence on why their right answer is right (2026-11-12); the latest, since a
        // learner going back over the problems may rewrite it (2026-11-16)
        explanation: of("client_practice_explain").filter((e) => e.id === id).at(-1)?.text ?? null,
        // direct feedback: what the learner thought went wrong after a wrong first try, written before the retry
        // (2026-11-17, the counterpart of the correction to Kai in `reteach`)
        mistake: checks.find((e) => typeof e.mistake === "string")?.mistake ?? null,
        retryCorrect: checks.length > 1 ? !!checks[1]!.correct : null,
        skipped: of("client_practice_skip").some((e) => e.id === id),
        checks: checks.length,
        solved: firstRight >= 0,
        checksToSolve: firstRight >= 0 ? firstRight + 1 : null,
        solvedBeforeSolution: firstRight >= 0 && (!sol || Date.parse(checks[firstRight]!.at) < Date.parse(sol.at)),
        hints: of("practice_hint").filter((e) => e.id === id).length,
        solutionOpened: !!sol,
        answers: checks.map((e) => e.answer).join(" | "),
        lastWork: checks.length ? checks[checks.length - 1]!.work : null,
      });
    }

    type TestRow = { id: string; form?: string; version?: string; kind?: string; pos?: number | null; chosen: unknown; answer: unknown; correct: boolean; work?: string | null; reason?: string | null };
    for (const it of (grade?.items as TestRow[]) ?? []) {
      // ref: the key that joins a reason scored blind (the reasons table) back to its session
      const ref = refOf(sid, it.id);
      test.push({ sid, phase: grade?.phase ?? "main", form: it.form ?? grade?.form ?? "A", version: it.version ?? grade?.version ?? null, id: it.id, kind: it.kind ?? null, pos: it.pos ?? null, chosen: it.chosen, answer: it.answer, correct: it.correct, dontKnow: it.chosen === "idk", work: it.work ?? null, reason: it.reason ?? null, ref });
      if (it.reason?.trim()) reasons.push({ ref, item: it.id, form: it.form ?? grade?.form ?? "A", chosen: letters(it.chosen), reason: it.reason.trim(), score: "" });
    }

    // the questions after the test, one row per answer (the session's first client_survey; a skipped one gives no rows,
    // sessions.csv has surveySkipped): every scale, choice and open answer under its question's id, retired ones too
    const sv = first("client_survey");
    if (sv && !sv.skipped) {
      const practised = of("practice_kai_solve").length ? "recursive" : of("practice_check").length ? "direct" : null;
      for (const [question, answer] of Object.entries(sv)) {
        if (SURVEY_META.has(question) || answer === null || answer === undefined || answer === "") continue;
        survey.push({ sid, at: new Date(ms(sv)!).toISOString(), pid: start?.pid ?? null, topic: start?.topic ?? "bandits", condition: start?.condition ?? "direct", practised, entry: start?.entry ?? null, demo: start?.demo ?? null, question, answer, testScore: grade?.score ?? null, testOf: grade?.of ?? null });
      }
    }

    for (const e of of("client_feedback"))
      feedback.push({ sid, at: e.at, pid: start?.pid ?? null, condition: start?.condition ?? "direct", entry: start?.entry ?? null, rating: e.rating ?? null, text: e.text ?? "", testScore: grade?.score ?? null, testOf: grade?.of ?? null });

    for (const e of evs.filter((x) => x.t.startsWith("client_video_")))
      video.push({ sid, at: new Date(ms(e)!).toISOString(), event: e.t.replace("client_video_", ""), seg: e.seg ?? null, pos: e.pos ?? null, from: e.from ?? null, to: e.to ?? null, rate: e.rate ?? null, code: e.code ?? null });
  }
  // the reasons, for scoring against the rubrics without seeing who wrote them or in which condition: shuffled by ref
  reasons.sort((a, b) => String(a.ref).localeCompare(String(b.ref)));
  browserStarts(sessions);
  return { sessions, turns, practice, test, video, feedback, reasons, survey };
}

/** A client_survey event's own fields; everything else in it is an answer, under its question's id. */
const SURVEY_META = new Set(["v", "t", "sid", "at", "clientAt", "path", "seq", "skipped"]);

/** A short, stable key for one answer (session and item), that tells nothing about the session. */
export const refOf = (sid: string, id: string) => `${seedOf(`${sid}:${id}`).toString(36)}${seedOf(`${id}:${sid}`).toString(36)}`.slice(0, 12);
/** A test answer as letters: 2 → "C", [1, 3] → "B D", "idk" → "I don't know". */
export const letters = (a: unknown) => (a === "idk" ? "I don't know" : Array.isArray(a) ? a.map((k) => "ABCDEF"[Number(k)] ?? "?").join(" ") : typeof a === "number" ? ("ABCDEF"[a] ?? "?") : a === null || a === undefined ? "" : String(a));

// ---------- the admin dashboard's summary ----------

export const STEPS = ["start", "pretest", "watch", "teach", "practice", "test", "results"] as const;
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : null);
export const median = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length / 2;
  return Math.round((v.length % 2 ? v[Math.floor(m)]! : (v[m - 1]! + v[m]!) / 2) * 10) / 10;
};
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : null);

/** Which practice a session did: its condition, or the view a team session switched to. */
const viewOf = (s: Record<string, unknown>) => String(s.practiceView ?? s.condition ?? "direct");

/**
 * The dashboard's numbers. By default only participants' sessions (their own code): team, open and demo
 * sessions are tests. `all` counts every session.
 */
export function summarize(t: Pick<Tables, "sessions" | "practice" | "test">, opts: { all?: boolean; testVersions?: string[] } = {}) {
  const counted = t.sessions.filter((s) => opts.all || (s.entry === "participant" && !s.demo));
  // follow-up (delayed) tests are sessions of their own: summarised apart, never in the funnel or the main numbers
  const sessions = counted.filter((s) => s.phase !== "delayed");
  const followUps = counted.filter((s) => s.phase === "delayed");
  const sids = new Set(sessions.map((s) => s.sid));
  const view = new Map(sessions.map((s) => [s.sid, viewOf(s)]));
  const conds = ["direct", "recursive"] as const;
  const inCond = (c: string) => sessions.filter((s) => viewOf(s) === c);
  const reached = (s: Record<string, unknown>) => STEPS.indexOf(String(s.reachedStep ?? "start") as (typeof STEPS)[number]);

  const practice = t.practice.filter((p) => sids.has(p.sid));
  const ids = [...new Set(practice.map((p) => String(p.id)))].sort();
  // per-item numbers only from answers to the current version of the test (an edited item keeps its id)
  const testAll = t.test.filter((r) => sids.has(r.sid));
  const test = (opts.testVersions ? testAll.filter((r) => opts.testVersions!.includes(String(r.version))) : testAll).filter((r) => r.phase !== "delayed");
  const testIds = [...new Set(test.map((r) => String(r.id)))].sort();

  return {
    sessions: sessions.length,
    finished: sessions.filter((s) => s.testScore !== null && s.testScore !== undefined).length,
    excluded: sessions.filter((s) => s.excluded === true).length,
    byCondition: Object.fromEntries(conds.map((c) => [c, inCond(c).length])) as Record<(typeof conds)[number], number>,
    funnel: STEPS.map((step, i) => ({ step, n: sessions.filter((s) => reached(s) >= i).length })),
    minutes: (["minPretest", "minWatch", "minTeach", "minPractice", "minTest", "minTotal"] as const).map((k) => ({
      chapter: k.replace("min", ""),
      all: median(sessions.map((s) => num(s[k]))),
      direct: median(inCond("direct").map((s) => num(s[k]))),
      recursive: median(inCond("recursive").map((s) => num(s[k]))),
    })),
    practice: ids.map((id) => {
      const rows = practice.filter((p) => p.id === id);
      const d = rows.filter((p) => view.get(String(p.sid)) === "direct" && Number(p.checks) > 0);
      const r = rows.filter((p) => p.kaiFirstTry !== null && p.kaiFirstTry !== undefined && p.kaiFirstTry !== "");
      return {
        id,
        round: rows.find((p) => p.round !== null && p.round !== undefined)?.round ?? null,
        direct: { tried: d.length, firstTry: pct(d.filter((p) => p.firstTryCorrect === true).length, d.length), solved: pct(d.filter((p) => p.solved === true).length, d.length), sec: median(d.map((p) => num(p.sec))) },
        recursive: {
          tried: r.length,
          kaiFirst: pct(r.filter((p) => p.kaiFirstTry === true).length, r.length),
          kaiAfter: pct(r.filter((p) => p.kaiFirstTry === true || p.kaiRetry === true).length, r.length),
          reteaches: r.filter((p) => p.reteach).length,
          // how often learners judged Kai's answer correctly before the light
          callsRight: pct(sum(r.map((p) => Number(p.kaiCallsRight ?? 0))), sum(r.map((p) => Number(p.kaiCalls ?? 0)))),
          sec: median(r.map((p) => num(p.sec))),
        },
      };
    }),
    test: testIds.map((id) => {
      const rows = test.filter((r) => r.id === id);
      const by = (c: string) => rows.filter((r) => view.get(String(r.sid)) === c);
      return { id, n: rows.length, all: pct(rows.filter((r) => r.correct === true).length, rows.length), direct: pct(by("direct").filter((r) => r.correct === true).length, by("direct").length), recursive: pct(by("recursive").filter((r) => r.correct === true).length, by("recursive").length) };
    }),
    testOtherVersions: testAll.filter((r) => r.phase !== "delayed").length - test.length,
    // each part's time against its recommended time: how many took it, the median spent, the time, the median
    // difference and how many went over
    timing: TIME_PARTS.map(([k, label]) => {
      const done = sessions.filter((s) => num(s[`time${k}Min`]) !== null);
      const diffs = done.map((s) => num(s[`time${k}DiffMin`])).filter((x): x is number => x !== null);
      return { key: k, label, n: done.length, spent: median(done.map((s) => num(s[`time${k}Min`]))), rec: median(done.map((s) => num(s[`time${k}RecMin`]))), diff: median(diffs), over: diffs.filter((d) => d > 0).length };
    }).filter((x) => x.n > 0),
    delayed: {
      n: followUps.length,
      finished: followUps.filter((s) => s.testScore !== null && s.testScore !== undefined).length,
      mean: Object.fromEntries(conds.map((c) => [c, mean(followUps.filter((s) => s.condition === c).map((s) => num(s.testScore)).filter((x): x is number => x !== null))])) as Record<(typeof conds)[number], number | null>,
      days: median(followUps.map((s) => num(s.daysSinceTest))),
      studiedSince: followUps.filter((s) => s.since === "a little" || s.since === "a lot").length,
    },
    testMean: Object.fromEntries(conds.map((c) => [c, mean(inCond(c).map((s) => num(s.testScore)).filter((x): x is number => x !== null))])) as Record<(typeof conds)[number], number | null>,
    teaching: {
      readyReasons: sessions.reduce<Record<string, number>>((a, s) => {
        const k = String(s.readyReason ?? (Number(s.turns) ? "still teaching" : "not started"));
        a[k] = (a[k] ?? 0) + 1;
        return a;
      }, {}),
      turns: median(sessions.filter((s) => Number(s.turns) > 0).map((s) => num(s.turns))),
      facts: median(sessions.filter((s) => Number(s.turns) > 0).map((s) => num(s.factsCorrect))),
      factsTotal: num(sessions.find((s) => s.factsTotal)?.factsTotal) ?? null,
      misconceptions: mean(sessions.filter((s) => Number(s.turns) > 0).map((s) => Number(s.misconceptionsStated ?? 0))),
      degraded: sessions.reduce((a, s) => a + Number(s.degradedTurns ?? 0), 0),
      leaks: sessions.reduce((a, s) => a + Number(s.leakTurns ?? 0), 0),
    },
    pretest: { mean: mean(sessions.map((s) => num(s.pretestScore)).filter((x): x is number => x !== null)), of: num(sessions.find((s) => s.pretestOf)?.pretestOf) ?? 3 },
    cost: Math.round(sessions.reduce((a, s) => a + Number(s.costUsd ?? 0), 0) * 100) / 100,
  };
}

// ---------- the dashboard's charts ----------

/** Welch's comparison of two groups: mean difference (a − b) with a 95% interval, and Cohen's d (pooled SD). */
export function compare(a: number[], b: number[]) {
  const n1 = a.length;
  const n2 = b.length;
  if (n1 < 2 || n2 < 2) return null;
  const m = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
  const v = (x: number[], mu: number) => x.reduce((s, y) => s + (y - mu) ** 2, 0) / (x.length - 1);
  const m1 = m(a), m2 = m(b), v1 = v(a, m1), v2 = v(b, m2);
  const se = Math.sqrt(v1 / n1 + v2 / n2);
  const df = se > 0 ? (v1 / n1 + v2 / n2) ** 2 / ((v1 / n1) ** 2 / (n1 - 1) + (v2 / n2) ** 2 / (n2 - 1)) : n1 + n2 - 2;
  // the t distribution's 97.5% point, from the normal one (Cornish-Fisher expansion; close for df ≥ 3)
  const z = 1.959964;
  const t = z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2);
  const pooled = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2));
  const r = (x: number, k = 2) => Math.round(x * 10 ** k) / 10 ** k;
  return { n1, n2, m1: r(m1), m2: r(m2), diff: r(m1 - m2), lo: r(m1 - m2 - t * se), hi: r(m1 - m2 + t * se), d: pooled > 0 ? r((m1 - m2) / pooled) : null, df: r(df, 1) };
}

/**
 * Everything the dashboard draws, from the same tables as the export: who is in which condition and form, how far
 * they get, scores and their distribution, pretest against final test, minutes per chapter, a preliminary comparison
 * of the conditions, and sessions whose data may need a second look.
 */
export function charts(t: Pick<Tables, "sessions">, opts: { all?: boolean; days?: number } = {}) {
  const counted = t.sessions.filter((s) => opts.all || (s.entry === "participant" && !s.demo));
  const sessions = counted.filter((s) => s.phase !== "delayed");
  const cond = (s: Record<string, unknown>) => (viewOf(s) === "recursive" ? "recursive" : "direct");
  const conds = ["direct", "recursive"] as const;
  const by = (c: string) => sessions.filter((s) => cond(s) === c);
  const scores = (c: string) => by(c).map((s) => num(s.testScore)).filter((x): x is number => x !== null);

  // sessions started per day (the last `days` days), by condition
  const days = opts.days ?? 21;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const daily = Array.from({ length: days }, (_, i) => {
    const d = new Date(today.getTime() - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    const on = sessions.filter((s) => String(s.startedAt ?? "").slice(0, 10) === d);
    return { day: d, direct: on.filter((s) => cond(s) === "direct").length, recursive: on.filter((s) => cond(s) === "recursive").length };
  });

  const reached = (s: Record<string, unknown>) => STEPS.indexOf(String(s.reachedStep ?? "start") as (typeof STEPS)[number]);
  const funnel = STEPS.map((step, i) => ({ step, direct: by("direct").filter((s) => reached(s) >= i).length, recursive: by("recursive").filter((s) => reached(s) >= i).length }));

  // the test's length, from the graded tests in view (a pack's forms decide it; 10 when nothing is graded yet)
  const testMax = Math.max(0, ...sessions.map((s) => num(s.testOf) ?? 0)) || 10;
  const hist = (c: string) => {
    const h = Array.from({ length: testMax + 1 }, () => 0);
    for (const x of scores(c)) h[Math.max(0, Math.min(testMax, Math.round(x)))]!++;
    return h;
  };

  const minutes = (["minWatch", "minTeach", "minPractice", "minTest"] as const).map((k) => ({
    chapter: k.replace("min", ""),
    direct: median(by("direct").map((s) => num(s[k]))),
    recursive: median(by("recursive").map((s) => num(s[k]))),
  }));

  const points = sessions
    .filter((s) => num(s.testScore) !== null && num(s.pretestScore) !== null)
    .map((s) => ({ sid: String(s.sid), cond: cond(s), pre: num(s.pretestScore)!, test: num(s.testScore)! }));

  // condition × test form (forms alternate within each condition)
  const balance = conds.map((c) => ({ cond: c, A: by(c).filter((s) => (s.form ?? "A") === "A").length, B: by(c).filter((s) => s.form === "B").length }));
  // condition × test form × pretest set (each pairing equally often within a condition, since 2026-11-05)
  const sets = [...new Set(sessions.map((s) => s.pretestSet).filter((x): x is string => typeof x === "string"))].sort();
  const pairs = sets.length ? (["A", "B"] as const).flatMap((f) => sets.map((p) => ({ form: f, set: p }))) : [];
  const pairing = conds.map((c) => ({ cond: c, cells: pairs.map((k) => by(c).filter((s) => (s.form ?? "A") === k.form && s.pretestSet === k.set).length) }));

  // data quality: sessions that may need a second look before the analysis
  const flags = [
    { key: "video", label: "Watched under half the lesson", sids: sessions.filter((s) => num(s.lessonSec) && num(s.watchedSec) !== null && num(s.watchedSec)! < num(s.lessonSec)! / 2 && reached(s) >= 3).map((s) => String(s.sid)) },
    { key: "teach", label: "Taught Kai fewer than 3 messages", sids: sessions.filter((s) => reached(s) >= 4 && Number(s.turns ?? 0) < 3).map((s) => String(s.sid)) },
    { key: "test", label: "Final test in under 2 minutes", sids: sessions.filter((s) => num(s.minTest) !== null && num(s.minTest)! < 2 && num(s.testScore) !== null).map((s) => String(s.sid)) },
    { key: "away", label: "Away from the tab over 5 minutes", sids: sessions.filter((s) => Number(s.tabAwaySec ?? 0) > 300).map((s) => String(s.sid)) },
    { key: "rl", label: "Excluded by a background answer (left out of the analysis)", sids: sessions.filter((s) => s.excluded === true).map((s) => String(s.sid)) },
    // a participant code for everyone: the browser's cookie or storage had an earlier participant number (every start
    // in such a chain is flagged, the first too: the team decides which one counts)
    { key: "again", label: "Same browser as another session (started again, or a shared computer)", sids: sessions.filter((s) => Number(s.browserStarts ?? 0) > 1).map((s) => String(s.sid)) },
  ];

  const finished = sessions.filter((s) => num(s.testScore) !== null && s.excluded !== true);
  const fin = (c: string) => finished.filter((s) => cond(s) === c).map((s) => num(s.testScore)!);
  return {
    daily,
    funnel,
    hist: { direct: hist("direct"), recursive: hist("recursive") },
    testMax,
    minutes,
    points,
    balance,
    pairs,
    pairing,
    flags,
    // recursive − direct, finished and not excluded; descriptive only: not the study's planned analysis
    comparison: compare(fin("recursive"), fin("direct")),
    // the questions after the test: means per condition, and the manipulation check's answers
    survey: (["Effort", "Responsible", "Understand", "Practice", "Enjoy", "LightScale", "Discouraging"] as const).map((k) => ({
      key: k,
      direct: mean(by("direct").map((s) => num(s[`survey${k}`])).filter((x): x is number => x !== null)),
      recursive: mean(by("recursive").map((s) => num(s[`survey${k}`])).filter((x): x is number => x !== null)),
    })),
    lights: conds.map((c) => ({ cond: c, own: by(c).filter((s) => s.surveyLights === 0).length, kai: by(c).filter((s) => s.surveyLights === 1).length, unsure: by(c).filter((s) => s.surveyLights === 2).length })),
    // the questions after the test that are counted, per condition: Kai seemed to know more (yes), help besides a
    // dictionary (any), and in the recursive condition what the calls rested on
    flagsAfter: conds.map((c) => ({ cond: c, leak: by(c).filter((s) => s.surveyLeak === 1).length, help: by(c).filter((s) => typeof s.surveyHelp === "number" && s.surveyHelp > 0).length, n: by(c).filter((s) => s.surveyLeak !== null || s.surveyHelp !== null).length })),
    calls: [0, 1, 2, 3].map((k) => by("recursive").filter((s) => s.surveyCalls === k).length),
  };
}
export type Charts = ReturnType<typeof charts>;
