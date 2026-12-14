import Link from "next/link";
import { cookies } from "next/headers";
import { requireAdmin } from "@/lib/server/admin";
import { eventStore } from "@/lib/server/events";
import { aiAvailable, allViews, coderModel, summaryOf, unitText, type TaskView } from "@/lib/server/coding";
import { CODER_COOKIE, coderKey, kappaReading, KAPPA_MIN, mayCode, nextFor, promptVersion, type FieldAgreement } from "@/lib/coding";
import AdminShell from "@/components/admin/AdminShell";
import CoderName from "@/components/admin/CoderName";
import AiRater from "@/components/admin/AiRater";

export const dynamic = "force-dynamic";
export const metadata = { title: "Docendo: coding", robots: { index: false, follow: false } };

const num = (x: number | null) => (x === null ? "–" : x.toFixed(2));
const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);

function AgreeTable({ rows, label }: { rows: FieldAgreement[]; label: string }) {
  return (
    <table className="adm-table">
      <thead>
        <tr>
          <th>{label}</th>
          <th>Answers</th>
          <th>Same code</th>
          <th>Cohen&apos;s κ</th>
          <th>Krippendorff&apos;s α</th>
          <th>Reading</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.field} className={a.units ? undefined : "off"}>
            <td>{a.label}</td>
            <td>{a.units}</td>
            <td>{pct(a.agree)}</td>
            <td>
              <b>{num(a.kappa)}</b>
              {a.weighted ? <span className="note"> quadratic weights</span> : null}
              {a.units ? a.kappa !== null && a.kappa >= KAPPA_MIN ? <span className="adm-pill ok">✓ ≥ {KAPPA_MIN}</span> : <span className="adm-pill bad">below {KAPPA_MIN}</span> : null}
            </td>
            <td>
              {num(a.alpha)}
              <span className="note"> {a.weighted ? "ordinal" : "nominal"}</span>
            </td>
            <td>{a.units ? kappaReading(a.kappa) : ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Where the AI and the team disagree on the tuning half: what to write the guidance from. */
function Disagreements({ v }: { v: TaskView }) {
  const rows = v.units.filter((u) => u.half === "tune" && u.ai && u.fields.some((f) => u.reference[f.id] && u.reference[f.id] !== u.ai!.values[f.id]));
  if (!rows.length) return null;
  const label = (fid: string, val: string | null | undefined) => v.task.fields.find((f) => f.id === fid)?.codes.find((c) => c.value === val)?.label ?? val ?? "–";
  return (
    <details className="cd-book">
      <summary>Where the AI disagrees with you on the tuning half ({rows.length})</summary>
      <ul className="cd-dis">
        {rows.map((u) => (
          <li key={u.id}>
            <pre className="cd-unit-text">{unitText(u.view)}</pre>
            {u.fields
              .filter((f) => u.reference[f.id] && u.reference[f.id] !== u.ai!.values[f.id])
              .map((f) => (
                <p key={f.id}>
                  <b>{f.label}:</b> you <span className="adm-pill">{label(f.id, u.reference[f.id])}</span>, the AI <span className="adm-pill">{label(f.id, u.ai!.values[f.id])}</span>
                  <span className="note"> “{u.ai!.reasons?.[f.id] ?? ""}”</span>
                </p>
              ))}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * Coding the learners' written answers: per task, the second rater (a colleague or the AI), the calibration set and
 * its agreement, the gate to one rater per answer, the AI's guidance and runs, who has coded how much, the codebook.
 */
export default async function Page() {
  await requireAdmin();
  const jar = await cookies();
  const raw = jar.get(CODER_COOKIE)?.value;
  const name = raw ? decodeURIComponent(raw).trim().slice(0, 40) || null : null;
  const coder = name ? coderKey(name) : null;
  const views = await allViews();
  const available = aiAvailable();

  return (
    <AdminShell store={eventStore}>
      <div className="adm-head">
        <div>
          <h1>Coding</h1>
          <p className="note">
            Two raters code a calibration set (a quarter of the answers, at least 20, every item represented) until they agree substantially (Cohen&apos;s κ ≥ {KAPPA_MIN}); then one rater per answer is enough. The second rater is the AI
            (each calibration answer needs one code from you, and the AI must agree with you on the held-out half before it codes the rest) or a colleague. A second colleague may code the calibration set either way. The results are on <Link href="/admin/analysis">Analysis</Link>. Participants&apos; sessions only; a hidden session leaves the coding.
          </p>
        </div>
        <div className="adm-actions">
          <span className="note">Export</span>
          <a className="btn ghost small" href="/api/admin/export?table=coding">coding.csv</a>
        </div>
      </div>
      <section className="adm-card">
        <CoderName name={name} />
      </section>

      {views.map((v) => {
        const { task, cfg, units } = v;
        const s = summaryOf(v);
        const g = s.gate;
        const left = coder ? units.filter((u) => mayCode(u, coder, cfg, g.open) === "needed").length : 0;
        const second = coder ? units.filter((u) => mayCode(u, coder, cfg, g.open) === "second").length : 0;
        const next = coder ? nextFor(units, coder, cfg, g.open) : null;
        const mine = coder ? units.filter((u) => u.human.some((c) => c.coder === coder)).length : 0;
        return (
          <section key={task.id} className="adm-card cd-task">
            <div className="cd-task-h">
              <div>
                <h2>{task.label}</h2>
                <p className="note">{task.about}</p>
              </div>
              <div className="adm-actions">
                {coder && next && (
                  <Link className={left ? "btn small" : "btn ghost small"} href={`/admin/coding/${task.id}`}>
                    {left ? `${mine ? "Continue" : "Start"} (${left} for you)` : `Give a second opinion (${second})`}
                  </Link>
                )}
                {coder && !next && units.length > 0 && <span className="adm-pill ok">Nothing for you now</span>}
                {coder && mine > 0 && (
                  <Link className="btn ghost small" href={`/admin/coding/${task.id}?mine=1`}>
                    Your codes ({mine})
                  </Link>
                )}
                {s.open > 0 && (
                  <Link className="btn ghost small" href={`/admin/coding/${task.id}?settle=1`}>
                    Settle {s.open} disagreement{s.open === 1 ? "" : "s"}
                  </Link>
                )}
              </div>
            </div>
            {!units.length ? (
              <p className="note">No answers to code yet.</p>
            ) : (
              <>
                <div className="adm-kpis">
                  <div>
                    <b>{s.units}</b>
                    <span>{task.unit}s</span>
                  </div>
                  <div>
                    <b>
                      {s.calDone} / {s.cal}
                    </b>
                    <span>calibration set coded {cfg.second === "human" ? "twice" : "by you"}</span>
                  </div>
                  <div>
                    <b>{s.final}</b>
                    <span>with a final code</span>
                  </div>
                  {cfg.second === "ai" && (
                    <div>
                      <b>{s.byAi}</b>
                      <span>coded by the AI alone{s.aiStale ? ` (${s.aiStale} with older guidance)` : ""}</span>
                    </div>
                  )}
                  <div>
                    <b>{s.open}</b>
                    <span>to settle together</span>
                  </div>
                </div>
                <p className={`cd-gate${g.open ? " open" : ""}`}>
                  <b>{g.open ? "One rater from here." : "Two raters for now."}</b> {g.why}
                </p>
                <AiRater
                  task={task.id}
                  second={cfg.second}
                  guidance={cfg.guidance}
                  version={promptVersion(cfg.guidance)}
                  model={coderModel()}
                  available={available}
                  gateOpen={g.open}
                  calLeft={units.filter((u) => u.cal && !u.ai).length}
                  restLeft={units.filter((u) => !u.cal && !u.human.length && !u.ai).length}
                  coder={name}
                />
                {cfg.second === "ai" && (
                  <>
                    <h3 className="adm-sub">The AI against you (current guidance)</h3>
                    <AgreeTable rows={s.aiCheck} label="Held-out half (decides)" />
                    <AgreeTable rows={s.aiTune} label="Tuning half" />
                    <Disagreements v={v} />
                  </>
                )}
                {(cfg.second === "human" || s.human.some((a) => a.units)) && (
                  <>
                    <h3 className="adm-sub">Colleague against colleague (calibration set)</h3>
                    <AgreeTable rows={s.human} label="Code" />
                  </>
                )}
                {s.pairs.length > 1 && (
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>Colleagues</th>
                        {task.fields.map((f) => (
                          <th key={f.id}>κ {f.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.pairs.map((p) => (
                        <tr key={p.coders.join("+")}>
                          <td>{p.coders.join(" and ")}</td>
                          {p.fields.map((f) => (
                            <td key={f.field}>
                              {num(f.kappa)} <span className="note">n = {f.units}</span>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <p className="note cd-foot">
                  κ: Cohen&apos;s, the lecture&apos;s measure (quadratic weights for the scores); α: Krippendorff&apos;s, which allows for raters changing from answer to answer. Agreement is measured before settling. “–”: too few codes, or one code
                  used throughout.{s.coders.length > 0 && <> Coded so far: {s.coders.map(([c, n]) => `${c} ${n}`).join(", ")}.</>}
                </p>
              </>
            )}
            <details className="cd-book">
              <summary>Codebook</summary>
              {task.fields.map((f) => (
                <div key={f.id}>
                  <h4>
                    {f.label}
                    {f.needs ? <span className="note"> (only where the learner answered it: the recursive condition)</span> : null}
                  </h4>
                  <dl>
                    {f.codes.map((c) => (
                      <div key={c.value}>
                        <dt>{c.label}</dt>
                        <dd>{c.desc}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </details>
          </section>
        );
      })}
    </AdminShell>
  );
}
