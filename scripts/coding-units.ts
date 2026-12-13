// The answers to code by hand, built from a research export (offline, read-only): the same units, ids, codebook and
// calibration set as the admin panel's Coding page (lib/coding.ts), so codes made either way can be compared.
//   tsx scripts/coding-units.ts data/export-<time>   → data/coding/units.json
// data/ is gitignored: the file holds what learners wrote.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { letters, refOf, tables, type Ev } from "../lib/analytics";
import { fieldsFor, halfOf, pickCalibration, TASKS, type TaskId, type UnitCore } from "../lib/coding";
import { seedOf } from "../lib/order";

const dir = process.argv[2];
if (!dir) throw new Error("Usage: tsx scripts/coding-units.ts data/export-<time>");

type Item = { id: string; form?: string; title: string; prompt: string; question?: string; table?: { head: string[]; rows: string[][] }; options?: string[]; answer: unknown; rubric?: string };
const read = <T,>(f: string) => JSON.parse(readFileSync(f, "utf8")) as T;
const exercises = read<{ items: Item[] }>("topics/bandits/exercises.json").items;
const practice = read<{ items: Item[] }>("topics/bandits/practice.json").items;

const events = readFileSync(join(dir, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Ev);
const t = tables(events);

// the last word on each session: hidden or shown (the admin panel logs every change)
const hidden = new Map<string, boolean>();
for (const e of events) if (e.t === "admin_session_hidden") hidden.set(String(e.session), !!e.hidden);
const settings = process.env.DOCENDO_SETTINGS ?? "a504ebbe"; // the main study's settings version: no pilots
const sessions = new Map(
  t.sessions.filter((s) => s.entry === "participant" && s.settingsVersion === settings && s.testScore !== null).map((s) => [String(s.sid), s]),
);

type Unit = UnitCore & { task: TaskId; sid: string; item: string; hidden: boolean; view: Record<string, unknown> };
const units: Unit[] = [];
const fields = (id: TaskId) => TASKS.find((x) => x.id === id)!.fields;
const text = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
const question = (q: Item) => ({ title: q.title, prompt: q.prompt, table: q.table ?? null, question: q.question ?? null, options: q.options ?? [], key: letters(q.answer) });

for (const r of t.test) {
  const s = sessions.get(String(r.sid));
  const reason = text(r.reason);
  const item = exercises.find((q) => q.id === r.id);
  if (!s || !reason || !item || r.phase !== "main") continue;
  const order = exercises.filter((q) => q.form === item.form).map((q) => q.id);
  units.push({ task: "reasons", id: String(r.ref), sid: String(r.sid), item: item.id, hidden: !!hidden.get(String(r.sid)), groupIx: order.indexOf(item.id), shuffle: seedOf(`reasons:${String(r.ref)}`), fields: fields("reasons"), view: { ...question(item), chosen: letters(r.chosen), rubric: item.rubric ?? "", reason } });
}

for (const s of sessions.values()) {
  const beforeCall = text(s.surveyBeforeCall);
  const decided = text(s.surveyDecided);
  if (!beforeCall && !decided) continue;
  const id = refOf(String(s.sid), "survey:practice");
  units.push({ task: "survey", id, sid: String(s.sid), item: "", hidden: !!hidden.get(String(s.sid)), groupIx: 0, shuffle: seedOf(`survey:${id}`), fields: fieldsFor(TASKS.find((x) => x.id === "survey")!, (p) => p === "beforeCall" && !!beforeCall), view: { beforeCall, decided } });
}

const kaiFirst = new Map(events.filter((e) => e.t === "practice_kai_solve" && e.attempt === 1).map((e) => [`${e.sid}|${String(e.id)}`, e]));
// a choice is logged as its index in text ("1"): as the letter the learner saw
const letter = (x: unknown) => (typeof x === "string" && /^[0-5]$/.test(x) ? letters(Number(x)) : letters(x));
const tries = new Map<string, string[]>();
for (const e of events) if (e.t === "practice_check") tries.set(`${e.sid}|${String(e.id)}`, [...(tries.get(`${e.sid}|${String(e.id)}`) ?? []), letter(e.answer)]);
for (const r of t.practice) {
  const s = sessions.get(String(r.sid));
  const p = practice.find((x) => x.id === r.id);
  const [work, mistake, correction] = [text(r.lastWork), text(r.mistake), text(r.reteach)];
  if (!s || !p || (!work && !mistake && !correction)) continue;
  const key = `${String(r.sid)}|${String(r.id)}`;
  const kai = kaiFirst.get(key);
  const own = !correction;
  const id = refOf(String(r.sid), `writing:${String(r.id)}`);
  units.push({
    task: "writing", id, sid: String(r.sid), item: p.id, hidden: !!hidden.get(String(r.sid)), groupIx: practice.indexOf(p), shuffle: seedOf(`writing:${id}`), fields: fields("writing"),
    view: { ...question(p), whose: own ? "own" : "kai", tries: own ? (tries.get(key) ?? []) : kai ? [String(kai.answer ?? "")] : [], kaiSteps: !own && kai ? ((kai.steps as { text?: string }[]) ?? []).map((x) => String(x.text ?? "")) : [], work: own ? work : null, text: own ? mistake : correction },
  });
}

const out = TASKS.map((task) => {
  const mine = units.filter((u) => u.task === task.id).sort((a, b) => a.groupIx - b.groupIx || a.shuffle - b.shuffle);
  const cal = pickCalibration(mine.filter((u) => !u.hidden)); // hidden sessions never enter the calibration set
  return { ...task, units: mine.map((u) => ({ id: u.id, sid: u.sid, item: u.item, hidden: u.hidden, half: halfOf(cal, u.id), fields: u.fields.map((f) => f.id), view: u.view })) };
});
mkdirSync("data/coding", { recursive: true });
writeFileSync("data/coding/units.json", JSON.stringify({ export: dir, tasks: out }, null, 1));
for (const x of out) console.log(x.id, { shown: x.units.filter((u) => !u.hidden).length, hidden: x.units.filter((u) => u.hidden).length, round1: x.units.filter((u) => u.half === "tune").length, round2: x.units.filter((u) => u.half === "check").length });
