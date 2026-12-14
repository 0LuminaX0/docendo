import Link from "next/link";
import { CircleAlert, CircleCheck, CircleDashed } from "lucide-react";
import { requireAdmin } from "@/lib/server/admin";
import { eventStore } from "@/lib/server/events";
import { loadTables } from "@/lib/server/admindata";
import { hasTopic, packFor } from "@/lib/server/content";
import { allViews, summaryOf, type TaskView } from "@/lib/server/coding";
import { KAPPA_MIN, substantial, type FieldAgreement } from "@/lib/coding";
import { dInterval, mean } from "@/lib/stats";
import {
  byCond,
  codedResults,
  CONDS,
  flaggedResults,
  FLAGGED,
  groundResults,
  itemResults,
  leftOutResults,
  ORIGINAL,
  practiceResults,
  ratingResults,
  RECRUITMENT,
  sampleOf,
  sizeResults,
  testResult,
  type Coded,
  type PerCond,
} from "@/lib/results";
import report from "@/analysis/results.json";
import AdminShell from "@/components/admin/AdminShell";
import { Legend } from "@/components/admin/Charts";
import { Effects, PretestLines, Strips } from "@/components/admin/StudyCharts";

// The study's results (2026-12-13), computed from the log and the final codes each time the page opens (lib/results.ts),
// with the checks that say whether it all adds up: the sample, the coding, and the same numbers as the written report.

export const dynamic = "force-dynamic";
export const metadata = { title: "Docendo: analysis", robots: { index: false, follow: false } };

const n2 = (x: number | null | undefined) => (x === null || x === undefined ? "–" : x.toFixed(2).replace("-", "−"));
const pv = (p: number | null | undefined) => (p === null || p === undefined ? "–" : p < 0.001 ? "< .001" : p >= 0.995 ? "1.00" : p.toFixed(p < 0.1 ? 3 : 2).replace(/^0/, ""));
const range = (ci: [number, number] | undefined) => (ci ? `${n2(ci[0])} to ${n2(ci[1])}` : "–");
const both = (v: PerCond<number>) => v.direct + v.recursive;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Check = { ok: boolean | null; what: string; detail: React.ReactNode };

function Checks({ rows }: { rows: Check[] }) {
  return (
    <ul className="an-checks">
      {rows.map((c) => (
        <li key={c.what} className={c.ok === true ? "ok" : c.ok === false ? "bad" : "wait"}>
          {c.ok === true ? <CircleCheck size={18} aria-label="Yes" /> : c.ok === false ? <CircleAlert size={18} aria-label="Look at this" /> : <CircleDashed size={18} aria-label="Waiting" />}
          <span>
            <b>{c.what}</b> {c.detail}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** κ with the answers it rests on, marked against the threshold. */
function Kappa({ a }: { a: FieldAgreement | undefined }) {
  if (!a?.units) return <span className="note">not yet</span>;
  return (
    <>
      <b>{a.kappa === null ? (a.agree === 1 ? "all the same" : "–") : n2(a.kappa)}</b> <span className="note">on {a.units}</span>
      {a.outcome ? (
        <span className="note">
          , {a.outcome.label}: <b>{a.outcome.kappa === null ? "–" : n2(a.outcome.kappa)}</b>{" "}
        </span>
      ) : null}
      <span className={`adm-pill ${substantial(a) ? "ok" : "bad"}`}>{substantial(a) ? "agree" : `below ${KAPPA_MIN}`}</span>
    </>
  );
}

/** One field's final codes for the sample's answers, and how many of them there are. */
function codesOf(v: TaskView, field: string, sids: Set<string>) {
  const units = v.units.filter((u) => sids.has(u.sid));
  const done = units.filter((u) => typeof u.final[field] === "string");
  const codes: Coded[] = done.map((u) => ({ sid: u.sid, item: u.view.kind === "writing" ? u.view.problem : u.view.kind === "reasons" ? u.view.item : "", value: u.final[field]! }));
  return { of: units.length, done: done.length, people: done.filter((u) => u.human.length).length, complete: units.length > 0 && done.length === units.length, codes };
}

export default async function Page() {
  await requireAdmin();
  const [t, views] = await Promise.all([loadTables(), allViews()]);
  const s = sampleOf(t.sessions);
  const rows = s.sample;

  const head = (
    <div className="adm-head">
      <div>
        <h1>Analysis</h1>
        <p className="note">The study&apos;s results, computed from the log and the codes whenever this page opens, with the same tests as the notebook and the report. Every difference is recursive minus direct.</p>
      </div>
      <Legend />
    </div>
  );
  if (!rows.length)
    return (
      <AdminShell store={eventStore}>
        {head}
        <section className="adm-card adm-empty">
          <h2>No finished participants yet</h2>
          <p className="note">Results appear here once participants have finished the final test. Team and trial sessions never count.</p>
        </section>
      </AdminShell>
    );

  const sids = new Set(rows.map((r) => String(r.sid)));
  const n = byCond(rows);
  const perGroup = Math.min(n.direct, n.recursive);
  const topic = String(rows[0]!.topic ?? "");
  const pack = hasTopic(topic) ? packFor(topic) : null;
  const testOf = Math.max(...rows.map((r) => Number(r.testOf ?? 0)));
  const preOf = Math.max(...rows.map((r) => Number(r.pretestOf ?? 0)));
  const tests = t.test.filter((x) => sids.has(String(x.sid)) && x.phase === "main");

  // the coded answers: H2 and H3 wait until every answer of the sample has a final code
  const tasks = views.map((v) => ({ v, sum: summaryOf(v) }));
  const of = (id: string) => tasks.find((x) => x.v.task.id === id)!;
  const reasons = codesOf(of("reasons").v, "score", sids);
  const writing = codesOf(of("writing").v, "mode", sids);
  const coded = codedResults(rows, { reasons: reasons.complete ? reasons.codes : null, writing: writing.complete ? writing.codes : null });
  const points = new Set(tests.map((x) => x.id)).size * 2;
  const problems = new Set(t.practice.filter((x) => sids.has(String(x.sid))).map((x) => x.id)).size;

  const h1 = testResult(rows);
  const items = itemResults(rows, t.test);
  const practice = practiceResults(rows, t.practice, writing.complete ? writing.codes : null);
  const ratings = ratingResults(rows);
  const ground = groundResults(rows);
  const size = sizeResults(perGroup, h1.plain?.d ?? null);
  const left = leftOutResults(s);
  const flagged = flaggedResults(s);

  const status = (id: "reasons" | "writing", c: ReturnType<typeof codesOf>) => {
    const { gate, open } = of(id).sum;
    if (!c.complete) return { word: "waiting for codes", tone: "part", text: `${c.done} of ${c.of} answers have a final code${open ? `, ${plural(open, "disagreement")} to settle` : ""}.` };
    const who = `${c.people} coded by a person, ${c.done - c.people} by the AI.`;
    return gate.open ? { word: "coded", tone: "ok", text: `${who} Two raters agree (κ ≥ ${KAPPA_MIN}).` } : { word: "provisional", tone: "part", text: `${who} Agreement isn't shown yet: ${gate.why}` };
  };
  const st2 = status("reasons", reasons);
  const st3 = status("writing", writing);

  // the written report's numbers (analysis/results.json, from the notebook): the same log must give them again
  const r16 = report.h1["16"];
  const m16 = report.declared["16"];
  const same = (a: number | null | undefined, b: number | undefined) => typeof a === "number" && b !== undefined && Math.abs(a - b) < 0.001;
  const compared: [string, boolean][] = [
    ["both means", same(h1.plain?.mean2, r16.direct[1]) && same(h1.plain?.mean1, r16.recursive[1])],
    ["Cohen's d and its interval", same(h1.plain?.d, r16.d) && same(h1.plain?.dCi[0], r16.d_ci[0]) && same(h1.plain?.dCi[1], r16.d_ci[1])],
    ["the declared model", same(h1.model?.effect, m16.effect) && same(h1.model?.p, m16.p) && same(h1.model?.interaction, m16["interaction p"])],
    ["responsibility for Kai", same(ratings.find((r) => r.id === "responsible")?.p, report.ratings["responsible for how Kai learned"]["p 16"])],
  ];
  const differs = compared.filter(([, ok]) => !ok).map(([what]) => what);
  const versions = new Set(tests.map((x) => `${x.form}:${x.version}`)).size;
  const noPre = rows.filter((r) => typeof r.pretestScore !== "number").length;
  const reasonOf = (r: Record<string, unknown>) => (typeof r.hiddenNote === "string" && r.hiddenNote.trim().length >= 8 ? r.hiddenNote.trim() : null); // a stray character is no reason
  const unexplained = s.leftOut.filter((r) => !reasonOf(r)).length;

  const checks: Check[] = [
    { ok: n.direct === n.recursive, what: "The conditions are balanced.", detail: `${n.direct} direct, ${n.recursive} recursive.` },
    { ok: versions === 1, what: "Everybody took the same test.", detail: versions === 1 ? `One version, ${testOf} questions.` : `No: ${versions} versions or forms, whose scores may not compare.` },
    { ok: noPre === 0, what: "Everybody has a pretest score.", detail: noPre ? `No: ${noPre} without one, whom the declared model leaves out.` : "The declared model uses them all." },
    ...(s.leftOut.length
      ? [{ ok: unexplained === 0, what: "Whoever was left out has a reason.", detail: unexplained ? `${plural(unexplained, "finished session")} hidden from the results without one: show the session again on its page and hide it with the reason.` : "See the end of this page." }]
      : []),
    {
      ok: differs.length === 0,
      what: "The written report says the same.",
      detail: differs.length
        ? `No: ${differs.join(", ")} ${differs.length === 1 ? "differs" : "differ"}. If the sample changed, run analysis/quantitative.ipynb again and rebuild the report.`
        : `Compared to three decimals: ${compared.map(([w]) => w).join(", ")}.`,
    },
    ...tasks.map(
      ({ v, sum }): Check => ({
        ok: sum.gate.open && sum.units > 0 && sum.final === sum.units ? true : null,
        what: `${v.task.label}:`,
        detail: (
          <>
            {sum.final} of {sum.units} with a final code. {sum.gate.why} <Link href="/admin/coding">Go to Coding</Link>
          </>
        ),
      }),
    ),
  ];
  const wrong = checks.filter((c) => c.ok === false).length;
  const waiting = checks.filter((c) => c.ok === null).length;

  const flow: [string, PerCond<number>][] = [
    ["Started with a participant code", byCond(s.people)],
    ["Pilots, under another setup", byCond(s.pilots)],
    ["Stopped before the final test", byCond(s.unfinished)],
    ["Left out after finishing", byCond(s.leftOut)],
    ["In the study", n],
  ];
  const groundLabel: Record<string, string> = { pretest: `Pretest (0 to ${preOf})`, facts: "Facts taught to Kai", minTeach: "Minutes teaching", minPractice: "Minutes in practice", minTest: "Minutes on the final test" };
  const family = [
    { h: "H1", what: "Final test", test: "ANCOVA with the pretest", p: h1.model?.p, effect: h1.model ? `${n2(h1.model.effect)} items (${range(h1.model.ci)})` : "–", word: "from the log", tone: "ok" },
    { h: "H2", what: "Scores of the written reasons", test: "ANCOVA with the pretest", p: coded.h2?.model?.p, effect: coded.h2?.model ? `${n2(coded.h2.model.effect)} points (${range(coded.h2.model.ci)})` : "–", ...st2 },
    { h: "H3", what: "Problems with constructive writing", test: "Mann-Whitney", p: coded.h3?.test?.p, effect: coded.h3 ? `${n2(mean(coded.h3.values.recursive) - mean(coded.h3.values.direct))} problems` : "–", ...st3 },
  ];

  return (
    <AdminShell store={eventStore}>
      {head}

      <section className="adm-card">
        <h2>Does it add up?</h2>
        <p className="note">
          {wrong ? `${plural(wrong, "check")} to look at.` : "Nothing contradicts."}
          {waiting ? ` ${waiting} waiting for the coding.` : ""}
        </p>
        <Checks rows={checks} />
      </section>

      <section className="adm-card">
        <h2>Who is counted</h2>
        <p className="an-text">{RECRUITMENT}</p>
        <div className="an-two">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Learners</th>
                <th>Direct</th>
                <th>Recursive</th>
                <th>All</th>
              </tr>
            </thead>
            <tbody>
              {flow.map(([label, v], i) => (
                <tr key={label} className={i === flow.length - 1 ? "an-total" : undefined}>
                  <td>{label}</td>
                  <td>{v.direct}</td>
                  <td>{v.recursive}</td>
                  <td>{both(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="adm-table">
            <thead>
              <tr>
                <th>Where the groups stood (means)</th>
                <th>Direct</th>
                <th>Recursive</th>
              </tr>
            </thead>
            <tbody>
              {ground.means.map((g) => (
                <tr key={g.id}>
                  <td>{groundLabel[g.id]}</td>
                  <td>{n2(g.mean.direct)}</td>
                  <td>{n2(g.mean.recursive)}</td>
                </tr>
              ))}
              <tr>
                <td>Tests ended by the clock</td>
                <td>{ground.timedOut.direct}</td>
                <td>{ground.timedOut.recursive}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {flagged && (
          <p className="an-text">
            <b>{plural(both(flagged.n), "learner")} in the study {both(flagged.n) === 1 ? "was" : "were"} flagged by the app.</b> {FLAGGED} The result does not rest on them: without them the difference on the test is {n2(flagged.without.plain?.diff)} items and d = {n2(flagged.without.plain?.d)}, with them {n2(h1.plain?.diff)} and {n2(h1.plain?.d)}.
          </p>
        )}
      </section>

      <section className="adm-card">
        <h2>The final test</h2>
        <div className="adm-kpis">
          <div>
            <b>
              {n2(h1.plain?.mean2)} / {n2(h1.plain?.mean1)}
            </b>
            <span>mean of {testOf}, direct / recursive</span>
          </div>
          <div>
            <b>{n2(h1.plain?.diff)}</b>
            <span>items more, 95% interval {range(h1.plain?.ci)}</span>
          </div>
          <div>
            <b>d = {n2(h1.plain?.d)}</b>
            <span>95% interval {range(h1.plain?.dCi)}</span>
          </div>
          <div>
            <b>p = {pv(h1.plain?.p)}</b>
            <span>plain comparison (ANOVA); by ranks {pv(h1.rank?.p)}</span>
          </div>
          <div>
            <b>p = {pv(h1.model?.p)}</b>
            <span>declared model (ANCOVA with the pretest)</span>
          </div>
        </div>
        <div className="an-two">
          <div>
            <h3 className="adm-sub">Items right, one mark per learner</h3>
            <Strips values={h1.values} max={testOf} label="Final test" />
            <p className="note">The line under each group is its mean with the 95% interval.</p>
          </div>
          <div>
            <h3 className="adm-sub">By pretest</h3>
            <PretestLines points={rows.filter((r) => typeof r.pretestScore === "number").map((r) => ({ pre: Number(r.pretestScore), y: Number(r.testScore), cond: r.condition === "recursive" ? "recursive" : "direct" }))} preMax={preOf} max={testOf} />
          </div>
        </div>
        {h1.model && h1.loo && (
          <p className="an-text">
            The declared model {h1.model.kept ? "keeps" : "drops"} the interaction of condition and pretest (p = {pv(h1.model.interaction)}) and puts the difference at {n2(h1.model.effect)} items for the average pretest. Leaving out one learner at a time moves its p between {pv(h1.loo.lo)} and {pv(h1.loo.hi)}; it stays below .05 in {h1.loo.below} of {h1.loo.of} cases.
          </p>
        )}
        <div className="an-two">
          <div>
            <h3 className="adm-sub">Next to the original study</h3>
            <Effects rows={[...ORIGINAL.map((o) => ({ label: o.label, d: o.d, ci: dInterval(o.d, o.n[0], o.n[1]) })), ...(h1.plain ? [{ label: `This study (${rows.length} learners)`, d: h1.plain.d, ci: h1.plain.dCi, ours: true }] : [])]} />
            <p className="note">Cohen&apos;s d on the test with 95% intervals; right of 0, recursive is better. Okita and Schwartz (2013), Experiment 2.</p>
          </div>
          <div>
            <h3 className="adm-sub">Item by item</h3>
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Right answers</th>
                  <th>Direct</th>
                  <th>Recursive</th>
                  <th>Left open</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id}>
                    <td>{pack?.exercises.find((q) => q.id === i.id)?.title ?? i.id}</td>
                    <td>
                      {i.right.direct} of {n.direct}
                    </td>
                    <td>
                      {i.right.recursive} of {n.recursive}
                    </td>
                    <td>{both(i.open)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="note">Left open: no answer, or “I don&apos;t know”.</p>
          </div>
        </div>
      </section>

      <section className="adm-card">
        <h2>The three declared tests</h2>
        <p className="note">One family, corrected together with Holm&apos;s method. H2 and H3 come from the coded answers and appear once every answer has a final code.</p>
        <table className="adm-table">
          <thead>
            <tr>
              <th />
              <th>Outcome</th>
              <th>Test</th>
              <th>Recursive minus direct</th>
              <th>p</th>
              <th>Holm p</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {family.map((f, i) => (
              <tr key={f.h}>
                <td>
                  <b>{f.h}</b>
                </td>
                <td>{f.what}</td>
                <td>{f.test}</td>
                <td>{f.effect}</td>
                <td>{pv(f.p)}</td>
                <td>{coded.family ? pv(coded.family[i]) : <span className="note">needs all three</span>}</td>
                <td>
                  <span className={`adm-pill ${f.tone}`}>{f.word}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="an-two">
          <div>
            <h3 className="adm-sub">H2: points for the reasons, 0 to {points}</h3>
            {coded.h2 && <Strips values={coded.h2.values} max={points} label="Points for the reasons" />}
            <p className="note">{st2.text}</p>
          </div>
          <div>
            <h3 className="adm-sub">H3: problems with constructive writing, 0 to {problems}</h3>
            {coded.h3 && <Strips values={coded.h3.values} max={problems} label="Problems with constructive writing" />}
            <p className="note">{st3.text}</p>
          </div>
        </div>
      </section>

      <section className="adm-card">
        <h2>Do the raters agree?</h2>
        <p className="note">
          Cohen&apos;s κ; {KAPPA_MIN} or more lets one rater go on alone. A colleague codes the calibration set and so does the AI; the held-out half decides whether the AI may code the rest. A second colleague&apos;s codes show whether two people read the codebook alike. The codes are made on <Link href="/admin/coding">Coding</Link>.
        </p>
        <table className="adm-table">
          <thead>
            <tr>
              <th>Answers</th>
              <th>Field</th>
              <th>Person and person</th>
              <th>Person and AI, held-out half</th>
              <th>Person and AI, tuning half</th>
              <th>Coded by</th>
            </tr>
          </thead>
          <tbody>
            {tasks.flatMap(({ v, sum }) =>
              v.task.fields.map((f, i) => (
                <tr key={`${v.task.id}:${f.id}`}>
                  <td className="wrap">{i === 0 ? <b>{v.task.label}</b> : null}</td>
                  <td>{f.label}</td>
                  <td>
                    <Kappa a={sum.human.find((a) => a.field === f.id)} />
                  </td>
                  <td>
                    <Kappa a={sum.aiCheck.find((a) => a.field === f.id)} />
                  </td>
                  <td>
                    <Kappa a={sum.aiTune.find((a) => a.field === f.id)} />
                  </td>
                  <td className="wrap">
                    {i > 0 ? null : sum.coders.length || sum.byAi ? [...sum.coders.map(([c, k]) => `${c} ${k}`), ...(sum.byAi ? [`the AI alone ${sum.byAi}`] : [])].join(", ") : <span className="note">nobody yet</span>}
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </section>

      <section className="adm-card">
        <h2>Practice and ratings</h2>
        <table className="adm-table an-narrow">
          <thead>
            <tr>
              <th>Practice problems</th>
              <th>Direct</th>
              <th>Recursive</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>First answer wrong (the learner&apos;s own, or Kai&apos;s)</td>
              {CONDS.map((c) => (
                <td key={c}>
                  {practice.wrong[c]} of {practice.problems[c]}
                </td>
              ))}
            </tr>
            <tr>
              <td>Of those, explained constructively</td>
              {CONDS.map((c) => (
                <td key={c}>{practice.explained ? `${practice.explained[c]} of ${practice.wrong[c]}` : <span className="note">needs the codes</span>}</td>
              ))}
            </tr>
            <tr>
              <td>Of those, right on the second try</td>
              {CONDS.map((c) => (
                <td key={c}>
                  {practice.fixed[c]} of {practice.wrong[c]}
                </td>
              ))}
            </tr>
            <tr>
              <td>Learner called Kai&apos;s first answer correctly</td>
              <td />
              <td>
                {practice.calls.right} of {practice.calls.of}
              </td>
            </tr>
          </tbody>
        </table>
        {ratings.length > 0 && (
          <>
            <h3 className="adm-sub">Ratings after the test, 1 to 7</h3>
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Question</th>
                  <th>Direct</th>
                  <th>Recursive</th>
                  <th>p</th>
                  <th>Holm p</th>
                </tr>
              </thead>
              <tbody>
                {ratings.map((r) => {
                  const q = pack?.survey.find((x) => x.id === r.id);
                  return (
                    <tr key={r.id}>
                      <td className="wrap">
                        {q?.prompt ?? r.id}
                        {q?.kind === "scale" && (
                          <span className="note">
                            {" "}
                            (1: {q.low}, 7: {q.high})
                          </span>
                        )}
                      </td>
                      <td>{n2(r.mean.direct)}</td>
                      <td>{n2(r.mean.recursive)}</td>
                      <td>{pv(r.p)}</td>
                      <td>{pv(r.holm)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="note">Mann-Whitney, exploratory, corrected among themselves.</p>
          </>
        )}
      </section>

      <section className="adm-card">
        <h2>How many learners it would take</h2>
        <table className="adm-table an-narrow">
          <thead>
            <tr>
              <th>If the true effect is that of</th>
              <th>d</th>
              <th>Chance to find it with {perGroup} per group</th>
              <th>Per group for 80%</th>
              <th>Per group for 90%</th>
            </tr>
          </thead>
          <tbody>
            {size.map((x) => (
              <tr key={x.label}>
                <td>{x.label}</td>
                <td>{n2(x.d)}</td>
                <td>{x.power === null ? "–" : `${Math.round(x.power * 100)}%`}</td>
                <td>{x.n80}</td>
                <td>{x.n90}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {left && (
        <section className="adm-card">
          <h2>{left.cases.length === 1 ? "The learner left out" : "The learners left out"}</h2>
          {left.cases.map((c, i) => (
            <p key={i} className="an-text">
              {c.condition === "recursive" ? "Recursive" : "Direct"}, {c.score} of {c.of} on the final test{c.note && c.note.trim().length >= 8 ? `. Reason on the session's page: “${c.note.trim()}”` : ""}.
              {c.grubbs && (
                <>
                  {" "}
                  Grubbs&apos; test on the final scores of that group: G = {n2(c.grubbs.G)} against a limit of {n2(c.grubbs.limit)}, so its furthest score {c.grubbs.G > c.grubbs.limit ? "does not fit the rest" : "still fits the rest"}.
                </>
              )}{" "}
              The team decided after the score was known.
            </p>
          ))}
          <p className="an-text">
            With {left.cases.length === 1 ? "this learner" : "them"} in, the difference is {n2(left.withThem.plain?.diff)} items, d = {n2(left.withThem.plain?.d)} ({range(left.withThem.plain?.dCi)}) and p = {pv(left.withThem.plain?.p)}; the declared model gives p = {pv(left.withThem.model?.p)}. Everything above leaves {left.cases.length === 1 ? "this learner" : "them"} out.
          </p>
        </section>
      )}
    </AdminShell>
  );
}
