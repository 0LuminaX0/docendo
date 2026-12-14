import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Redis } from "@upstash/redis";
import { z } from "zod";
import { config } from "./env";
import { hashOf, loadTables } from "./admindata";
import { packFor } from "./content";
import { inScope, letters, refOf } from "../analytics";
import { seedOf } from "../order";
import { chatJson, hasApiKey, MODELS } from "../../engine/llm";
import {
  AI,
  aiAgreement,
  fieldsFor,
  gate,
  humanAgreement,
  pairwise,
  pickCalibration,
  promptVersion,
  TASKS,
  unitState,
  type CodeRecord,
  type Field,
  type Settled,
  type Task,
  type TaskConfig,
  type TaskId,
  type UnitCore,
  type UnitState,
} from "../coding";

// Coding the learners' written answers on the admin panel (2026-12-08; the codebooks and rules are in lib/coding.ts).
// Units come from the participants' sessions (their own code, not demo); a session hidden from the results leaves the
// coding with it, its codes kept. Kept in Upstash (`docendo:coding:v1`: a field per unit and coder, so two coders saving
// at once never overwrite each other, a field per settled unit, and one per task for its setup) or in
// .data/coding.json on a developer machine.

const redis = config.upstash ? new Redis({ ...config.upstash, automaticDeserialization: false }) : null;
const KEY = "docendo:coding:v1";
const FILE = join(process.cwd(), ".data", "coding.json");
const SETTLED = "="; // the coder part of a settled code's field: no name can be "="
const CONFIG = "=config"; // a task's setup: `${task}|=config`

/** What a coder (and the AI) sees of a unit: never the session, the learner's number or, where avoidable, the condition. */
export type UnitView =
  | { kind: "reasons"; item: string; title: string; prompt: string; options: string[]; key: string; chosen: string; correct: boolean; rubric: string; reason: string }
  | { kind: "survey"; beforeCall: string | null; decided: string | null }
  | {
      kind: "writing";
      problem: string;
      title: string;
      prompt: string;
      options: string[];
      key: string;
      /** direct: the learner's own tries; recursive: Kai's first attempt, which the correction answers */
      whose: "own" | "kai";
      tries: string[];
      kaiSteps: string[];
      work: string | null;
      text: string | null;
    };

export type Unit = UnitCore & { task: TaskId; sid: string; hidden: boolean; group: string; view: UnitView };

// ---------- the units ----------

/** Every unit of every task, from the participants' sessions (hidden ones marked). */
export async function loadUnits(): Promise<Unit[]> {
  const t = await loadTables();
  const sessions = new Map(t.sessions.filter((s) => inScope(s, "participants")).map((s) => [String(s.sid), s]));
  const units: Unit[] = [];
  const task = (id: TaskId) => TASKS.find((x) => x.id === id)!;

  for (const r of t.test) {
    const s = sessions.get(String(r.sid));
    const reason = typeof r.reason === "string" ? r.reason.trim() : "";
    if (!s || r.phase !== "main" || !reason) continue; // an empty reason scores 0 without coding
    const pack = packFor(String(s.topic ?? ""));
    const item = pack.exercises.find((q) => q.id === r.id);
    if (!item) continue;
    const order = pack.exercises.filter((q) => q.form === item.form).map((q) => q.id);
    units.push({
      task: "reasons",
      id: String(r.ref),
      sid: String(r.sid),
      hidden: !!s.hidden,
      group: item.title ?? item.id,
      groupIx: order.indexOf(item.id),
      shuffle: seedOf(`reasons:${String(r.ref)}`),
      fields: task("reasons").fields,
      view: { kind: "reasons", item: item.id, title: item.title ?? item.id, prompt: item.prompt, options: item.options ?? [], key: letters(item.answer), chosen: letters(r.chosen), correct: !!r.correct, rubric: item.rubric ?? "", reason },
    });
  }

  const answers = new Map<string, Record<string, string>>();
  for (const r of t.survey) {
    if ((r.question !== "beforeCall" && r.question !== "decided") || typeof r.answer !== "string" || !r.answer.trim()) continue;
    answers.set(String(r.sid), { ...(answers.get(String(r.sid)) ?? {}), [String(r.question)]: r.answer.trim() });
  }
  for (const [sid, a] of answers) {
    const s = sessions.get(sid);
    if (!s) continue;
    const id = refOf(sid, "survey:practice");
    units.push({ task: "survey", id, sid, hidden: !!s.hidden, group: "", groupIx: 0, shuffle: seedOf(`survey:${id}`), fields: fieldsFor(task("survey"), (part) => !!a[part]), view: { kind: "survey", beforeCall: a.beforeCall ?? null, decided: a.decided ?? null } });
  }

  // practice writing: a problem on which the learner wrote anything (direct: working or what went wrong; recursive:
  // the correction to Kai). A problem with nothing written is no unit: the notebook counts it as no writing.
  const kaiFirst = new Map(t.events.filter((e) => e.t === "practice_kai_solve" && e.attempt === 1).map((e) => [`${e.sid}|${String(e.id)}`, e]));
  const tries = new Map<string, unknown[]>();
  for (const e of t.events) if (e.t === "practice_check") tries.set(`${e.sid}|${String(e.id)}`, [...(tries.get(`${e.sid}|${String(e.id)}`) ?? []), e.answer]);
  const clean = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
  for (const r of t.practice) {
    const s = sessions.get(String(r.sid));
    if (!s) continue;
    const work = clean(r.lastWork);
    const mistake = clean(r.mistake);
    const correction = clean(r.reteach);
    if (!work && !mistake && !correction) continue;
    const pack = packFor(String(s.topic ?? ""));
    const p = pack.practice.find((x) => x.id === r.id);
    if (!p) continue;
    const key = `${String(r.sid)}|${String(r.id)}`;
    const kai = kaiFirst.get(key);
    const whose = correction ? "kai" : "own";
    const id = refOf(String(r.sid), `writing:${String(r.id)}`);
    units.push({
      task: "writing",
      id,
      sid: String(r.sid),
      hidden: !!s.hidden,
      group: p.title,
      groupIx: pack.practice.indexOf(p),
      shuffle: seedOf(`writing:${id}`),
      fields: task("writing").fields,
      view: {
        kind: "writing",
        problem: p.id,
        title: p.title,
        prompt: p.prompt,
        options: p.options ?? [],
        key: letters(p.answer),
        whose,
        tries: whose === "own" ? (tries.get(key) ?? []).map((a) => (p.options?.length && typeof a === "string" && /^[0-5]$/.test(a) ? letters(Number(a)) : letters(a))) : kai ? [String(kai.answer ?? "")] : [],
        kaiSteps: whose === "kai" && kai ? ((kai.steps as { text?: string }[] | undefined) ?? []).map((x) => String(x.text ?? "")) : [],
        work: whose === "own" ? work : null,
        text: whose === "own" ? mistake : correction,
      },
    });
  }
  return units;
}

// ---------- the store ----------

export type Stored = { codes: Map<string, CodeRecord[]>; settled: Map<string, Settled>; configs: Map<string, Partial<TaskConfig>> };
const unitKey = (task: string, unit: string) => `${task}|${unit}`;

async function readFileStore(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(FILE, "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

/** Every code, settled code and task setup. */
export async function loadCodes(): Promise<Stored> {
  const raw = redis ? hashOf(await redis.hgetall(KEY)) : await readFileStore();
  const codes = new Map<string, CodeRecord[]>();
  const settled = new Map<string, Settled>();
  const configs = new Map<string, Partial<TaskConfig>>();
  for (const [field, v] of Object.entries(raw)) {
    const cut = field.lastIndexOf("|");
    if (cut < 0) continue;
    const key = field.slice(0, cut);
    const who = field.slice(cut + 1);
    try {
      const rec = JSON.parse(v) as CodeRecord & Settled & TaskConfig;
      if (who === CONFIG) configs.set(key, rec);
      else if (who === SETTLED) settled.set(key, { by: rec.by, values: rec.values, at: rec.at, ...(rec.note ? { note: rec.note } : {}) });
      else
        codes.set(key, [
          ...(codes.get(key) ?? []),
          { coder: who, values: rec.values, at: rec.at, ...(rec.changedAt ? { changedAt: rec.changedAt } : {}), ...(rec.prompt ? { prompt: rec.prompt } : {}), ...(rec.reasons ? { reasons: rec.reasons } : {}) },
        ]);
    } catch {
      // a broken entry: skip it
    }
  }
  return { codes, settled, configs };
}

async function put(field: string, value: object) {
  if (redis) {
    await redis.hset(KEY, { [field]: JSON.stringify(value) });
    return;
  }
  const d = await readFileStore();
  d[field] = JSON.stringify(value);
  await mkdir(join(process.cwd(), ".data"), { recursive: true });
  await writeFile(FILE, JSON.stringify(d, null, 2));
}

/** Several fields at once (the AI's batch): one write, so parallel calls on the file store don't lose each other's. */
async function putMany(entries: [string, object][]) {
  if (!entries.length) return;
  if (redis) {
    await redis.hset(KEY, Object.fromEntries(entries.map(([k, v]) => [k, JSON.stringify(v)])));
    return;
  }
  const d = await readFileStore();
  for (const [k, v] of entries) d[k] = JSON.stringify(v);
  await mkdir(join(process.cwd(), ".data"), { recursive: true });
  await writeFile(FILE, JSON.stringify(d, null, 2));
}

/** A colleague's code, first given or changed (lib/coding.ts: revise keeps when it was first given). */
export const saveCode = (task: TaskId, unit: string, coder: string, rec: { values: Record<string, string>; at: string; changedAt?: string }) => put(`${unitKey(task, unit)}|${coder}`, rec);

export const saveAiCodes = (task: TaskId, codes: { unit: string; values: Record<string, string>; reasons: Record<string, string>; prompt: string }[]) =>
  putMany(codes.map((c) => [`${unitKey(task, c.unit)}|${AI}`, { values: c.values, reasons: c.reasons, prompt: c.prompt, at: new Date().toISOString() }]));

export const saveSettled = (task: TaskId, unit: string, by: string, values: Record<string, string>, note: string) =>
  put(`${unitKey(task, unit)}|${SETTLED}`, { by, values, at: new Date().toISOString(), ...(note ? { note } : {}) });

export const saveConfig = (task: TaskId, cfg: TaskConfig) => put(`${task}|${CONFIG}`, cfg);

// ---------- the state of a task ----------

export type TaskView = { task: Task; cfg: TaskConfig; units: UnitState<Unit>[] };

/**
 * A task's units in coding order (item by item, a fixed shuffle within), each with its codes, and its setup. The
 * calibration set is made the first time a task has units, and kept.
 */
export async function taskView(task: Task, all: Unit[], stored: Stored): Promise<TaskView> {
  const mine = all.filter((u) => u.task === task.id && !u.hidden).sort((a, b) => a.groupIx - b.groupIx || a.shuffle - b.shuffle);
  const saved = stored.configs.get(task.id) ?? {};
  const cfg: TaskConfig = {
    second: saved.second ?? task.second,
    calibration: saved.calibration ?? [],
    guidance: saved.guidance ?? "",
    ...(saved.guidanceAt ? { guidanceAt: saved.guidanceAt } : {}),
    ...(saved.guidanceBy ? { guidanceBy: saved.guidanceBy } : {}),
  };
  if (!cfg.calibration.length && mine.length) {
    cfg.calibration = pickCalibration(mine);
    await saveConfig(task.id, cfg);
  }
  const units = mine.map((u) => unitState(u, stored.codes.get(unitKey(task.id, u.id)) ?? [], stored.settled.get(unitKey(task.id, u.id)), cfg));
  return { task, cfg, units };
}

export async function allViews() {
  const [units, stored] = await Promise.all([loadUnits(), loadCodes()]);
  const views: TaskView[] = [];
  for (const task of TASKS) views.push(await taskView(task, units, stored));
  return views;
}

export async function viewOfTask(task: Task) {
  const [units, stored] = await Promise.all([loadUnits(), loadCodes()]);
  return taskView(task, units, stored);
}

export function summaryOf(v: TaskView) {
  const { task, cfg, units } = v;
  const coders = new Map<string, number>();
  for (const u of units) for (const c of u.human) coders.set(c.coder, (coders.get(c.coder) ?? 0) + 1);
  return {
    gate: gate(task, units, cfg),
    units: units.length,
    cal: units.filter((u) => u.cal).length,
    calDone: units.filter((u) => u.cal && u.human.length >= (cfg.second === "human" ? 2 : 1)).length,
    final: units.filter((u) => u.fields.every((f) => u.final[f.id] !== null)).length,
    byAi: units.filter((u) => !u.cal && !u.human.length && (u.ai || u.aiOld)).length,
    // the AI's codes outside the calibration set made with older guidance: still final, but worth a fresh run
    aiStale: units.filter((u) => !u.cal && !u.human.length && u.aiOld).length,
    open: units.filter((u) => u.open.length).length,
    coders: [...coders].sort((a, b) => b[1] - a[1]),
    human: humanAgreement(task, units),
    pairs: pairwise(task, units),
    aiTune: aiAgreement(task, units, "tune"),
    aiCheck: aiAgreement(task, units, "check"),
  };
}

// ---------- the AI rater ----------

export const coderModel = () => MODELS.coder;
export const aiAvailable = () => hasApiKey() && !config.demo;

/** The unit as text, as a colleague sees it on the page. */
export function unitText(v: UnitView): string {
  const opts = (o: string[], mark: (l: string) => string) => o.map((x, i) => `${"ABCDEF"[i]}. ${x}${mark("ABCDEF"[i]!)}`).join("\n");
  if (v.kind === "reasons")
    return [`Test item: ${v.title}`, v.prompt, opts(v.options, (l) => (l === v.key ? " (the key)" : "") + (l === v.chosen ? " (chosen)" : "")), v.options.length ? "" : `Answer: ${v.chosen} (key ${v.key})`, `Rubric: ${v.rubric}`, `The learner's reason: """${v.reason}"""`]
      .filter(Boolean)
      .join("\n\n");
  if (v.kind === "survey")
    return [
      v.beforeCall !== null ? `Question: In the practice problems, what did you do before you called Kai's answer right or wrong?\nAnswer: """${v.beforeCall}"""` : "",
      `Question: In the practice problems, how did you decide what to do after an answer was marked wrong?\nAnswer: """${v.decided ?? "(not answered)"}"""`,
    ]
      .filter(Boolean)
      .join("\n\n");
  return [
    `Practice problem: ${v.title}`,
    v.prompt,
    opts(v.options, (l) => (l === v.key ? " (the key)" : "")),
    v.whose === "own"
      ? `Direct condition: the learner solved it themselves. Their tries: ${v.tries.join(", ") || "none"}.\nTheir working: """${v.work ?? ""}"""\nAfter a wrong first try, what they thought went wrong: """${v.text ?? ""}"""`
      : `Recursive condition: Kai, the AI classmate the learner taught, solved it from its notes. Kai's steps:\n${v.kaiSteps.map((s, i) => `${i + 1}. ${s}`).join("\n")}\nKai's answer: ${v.tries[0] ?? ""} (wrong)\nThe learner's correction to Kai: """${v.text ?? ""}"""`,
  ].join("\n\n");
}

const codebookText = (fields: Field[]) => fields.map((f) => `Field "${f.id}" (${f.label}). Choose one code:\n${f.codes.map((c) => `- "${c.value}": ${c.label}. ${c.desc}`).join("\n")}`).join("\n\n");

/** The AI's instructions for a task: the codebook as the team reads it, then the team's guidance. */
export function aiSystem(task: Task, fields: Field[], guidance: string) {
  return [
    "You code learners' written answers for an education study, exactly as the research team's codebook says. You judge only what is written; you never guess what a learner meant beyond the words.",
    `The task: ${task.about}`,
    codebookText(fields),
    guidance.trim() ? `The team's guidance, from comparing your codes with theirs (follow it where it applies):\n${guidance.trim()}` : "",
    `Reply with one entry per field (${fields.map((f) => `"${f.id}"`).join(", ")}): first a short reason (one or two sentences, quoting the words that decide it), then the code's value exactly as listed.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Codes one unit with the AI: a reason first, then the code, per field (asked in that order, the AI agrees better). */
export async function aiCode(task: Task, u: UnitState<Unit>, cfg: TaskConfig) {
  const fields = u.fields;
  const schema = z.object({ fields: z.array(z.object({ field: z.enum(fields.map((f) => f.id) as [string, ...string[]]), reason: z.string(), code: z.string() })) });
  const r = await chatJson({
    model: coderModel(),
    schema,
    name: "code_answer",
    messages: [
      { role: "system", content: aiSystem(task, fields, cfg.guidance) },
      { role: "user", content: unitText(u.view) },
    ],
    temperature: 0,
    maxTokens: 900,
    retries: 1,
    timeoutMs: 40_000,
  });
  const values: Record<string, string> = {};
  const reasons: Record<string, string> = {};
  for (const f of fields) {
    const got = r.data.fields.find((x) => x.field === f.id);
    if (!got || !f.codes.some((c) => c.value === got.code)) throw new Error(`The AI gave no valid code for ${f.label}.`);
    values[f.id] = got.code;
    reasons[f.id] = got.reason.slice(0, 600);
  }
  return { values, reasons, prompt: promptVersion(cfg.guidance), usage: r.usage, ms: r.ms };
}

/** The test item or practice problem a unit is about ("" for the survey, which is one per learner). */
export const itemOf = (v: UnitView) => (v.kind === "reasons" ? v.item : v.kind === "writing" ? v.problem : "");

/** The answer itself, for a list of one's codes. */
export const answerOf = (v: UnitView) => (v.kind === "reasons" ? v.reason : v.kind === "writing" ? (v.text ?? v.work ?? "") : (v.decided ?? v.beforeCall ?? ""));

// ---------- the export ----------

/**
 * Every code and settled code as rows, for coding.csv and the notebook (sid included, to join the sessions). `at`:
 * when the code was first given; `changed`: when its coder last changed it (empty if never).
 */
export function codingRows(views: TaskView[]) {
  const rows: Record<string, unknown>[] = [];
  for (const { task, cfg, units } of views) {
    const version = promptVersion(cfg.guidance);
    for (const u of units) {
      const base = { task: task.id, second: cfg.second, unit: u.id, sid: u.sid, item: itemOf(u.view), cal: u.cal, half: u.half ?? "" };
      for (const c of [...u.human, ...(u.ai ? [u.ai] : []), ...(u.aiOld ? [u.aiOld] : [])])
        for (const f of u.fields)
          if (c.values[f.id] !== undefined)
            rows.push({ ...base, field: f.id, coder: c.coder, rater: c.coder === AI ? "ai" : "human", kind: "code", value: c.values[f.id], at: c.at, changed: c.changedAt ?? "", prompt: c.prompt ?? "", current: c.coder === AI ? c.prompt === version : "" });
      if (u.settled) for (const f of u.fields) if (u.settled.values[f.id] !== undefined) rows.push({ ...base, field: f.id, coder: u.settled.by, rater: "human", kind: "settled", value: u.settled.values[f.id], at: u.settled.at, changed: "", prompt: "", current: "" });
    }
  }
  return rows;
}
