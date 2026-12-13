import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireAdmin } from "@/lib/server/admin";
import { eventStore } from "@/lib/server/events";
import { viewOfTask, type Unit } from "@/lib/server/coding";
import { CODER_COOKIE, coderKey, firstTwo, gate, mayCode, nextFor, taskOf, type UnitState } from "@/lib/coding";
import AdminShell from "@/components/admin/AdminShell";
import CoderName from "@/components/admin/CoderName";
import CodeUnit from "@/components/admin/CodeUnit";

export const dynamic = "force-dynamic";
export const metadata = { title: "Docendo: coding", robots: { index: false, follow: false } };

const LETTERS = "ABCDEF";

function Options({ options, mark }: { options: string[]; mark: (l: string) => React.ReactNode }) {
  return (
    <ol className="cd-options">
      {options.map((o, i) => (
        <li key={i}>
          <b>{LETTERS[i]}</b> {o}
          {mark(LETTERS[i]!)}
        </li>
      ))}
    </ol>
  );
}

/** What the coder reads: the answer and what it answers. Nothing that tells whose it is. */
function View({ u }: { u: UnitState<Unit> }) {
  const v = u.view;
  if (v.kind === "reasons")
    return (
      <>
        <p className="cd-kicker">
          {v.title} <span className="note">({v.item})</span>
        </p>
        <p className="cd-prompt">{v.prompt}</p>
        {v.options.length > 0 && (
          <Options
            options={v.options}
            mark={(l) => (
              <>
                {v.key === l ? <span className="adm-pill ok">key</span> : null}
                {v.chosen === l ? <span className="adm-pill">chosen</span> : null}
              </>
            )}
          />
        )}
        {(!v.options.length || !/^[A-F]( [A-F])*$/.test(v.chosen)) && (
          <p className="note">
            Answer: <b>{v.chosen || "none"}</b> (key {v.key})
          </p>
        )}
        <p className="cd-rubric">
          <b>Rubric</b> {v.rubric}
        </p>
        <blockquote className="cd-text">{v.reason}</blockquote>
      </>
    );
  if (v.kind === "survey")
    return (
      <>
        {v.beforeCall !== null && (
          <>
            <p className="cd-kicker">In the practice problems, what did you do before you called Kai&apos;s answer right or wrong?</p>
            <blockquote className="cd-text">{v.beforeCall}</blockquote>
          </>
        )}
        <p className="cd-kicker">In the practice problems, how did you decide what to do after an answer was marked wrong?</p>
        {v.decided !== null ? <blockquote className="cd-text">{v.decided}</blockquote> : <p className="note">Not answered: code it as not codable or nobody named.</p>}
      </>
    );
  return (
    <>
      <p className="cd-kicker">
        Practice: {v.title} <span className="note">({v.problem})</span>
      </p>
      <p className="cd-prompt">{v.prompt}</p>
      <Options options={v.options} mark={(l) => (v.key === l ? <span className="adm-pill ok">key</span> : null)} />
      {v.whose === "own" ? (
        <>
          <p className="note">The learner solved it themselves; their tries: {v.tries.join(", ") || "none"}.</p>
          {v.work && (
            <>
              <p className="cd-kicker">Their working</p>
              <blockquote className="cd-text">{v.work}</blockquote>
            </>
          )}
          {v.text && (
            <>
              <p className="cd-kicker">After a wrong first try: what they thought went wrong</p>
              <blockquote className="cd-text">{v.text}</blockquote>
            </>
          )}
        </>
      ) : (
        <>
          <p className="cd-kicker">Kai&apos;s first attempt (answer {v.tries[0] ?? "?"}, wrong)</p>
          <ol className="cd-steps">
            {v.kaiSteps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          <p className="cd-kicker">The learner&apos;s correction to Kai</p>
          <blockquote className="cd-text">{v.text}</blockquote>
        </>
      )}
    </>
  );
}

/**
 * One unit at a time: the next answer this colleague should code (the calibration set first), or `?unit=` to look at
 * one of theirs again; with `?settle=1`, the next calibration answer two colleagues disagreed on.
 */
export default async function Page({ params, searchParams }: { params: Promise<{ task: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const task = taskOf((await params).task);
  if (!task) notFound();
  const q = await searchParams;
  const jar = await cookies();
  const raw = jar.get(CODER_COOKIE)?.value;
  const name = raw ? decodeURIComponent(raw).trim().slice(0, 40) || null : null;
  const coder = name ? coderKey(name) : null;
  const { cfg, units } = await viewOfTask(task);
  const open = gate(task, units, cfg).open;
  const settle = q.settle === "1";

  const head = (
    <div className="adm-head">
      <div>
        <Link className="note" href="/admin/coding">
          <ArrowLeft size={14} aria-hidden="true" /> Coding
        </Link>
        <h1>
          {task.label}
          {settle ? ": settling" : ""}
        </h1>
      </div>
    </div>
  );
  if (!coder)
    return (
      <AdminShell store={eventStore}>
        {head}
        <section className="adm-card">
          <CoderName name={null} />
        </section>
      </AdminShell>
    );

  const mine = units
    .flatMap((u) => u.human.filter((c) => c.coder === coder).map((c) => ({ unit: u.id, at: c.at })))
    .sort((a, b) => a.at.localeCompare(b.at));
  const asked = q.unit ? units.find((u) => u.id === q.unit) : undefined;
  let u: UnitState<Unit> | null | undefined;
  if (settle) u = asked?.open.length ? asked : units.find((x) => x.open.length);
  else u = asked && (asked.human.some((c) => c.coder === coder) || mayCode(asked, coder, cfg, open)) ? asked : nextFor(units, coder, cfg, open);
  const left = units.filter((x) => mayCode(x, coder, cfg, open) === "needed").length;
  const second = units.filter((x) => mayCode(x, coder, cfg, open) === "second").length;
  const at = u ? mine.findIndex((m) => m.unit === u.id) : -1;
  const prev = at > 0 ? mine[at - 1] : at < 0 ? mine.at(-1) : undefined;
  const toSettle = units.filter((x) => x.open.length).length;

  return (
    <AdminShell store={eventStore}>
      {head}
      <section className="adm-card">
        <CoderName name={name} />
        <p className="note">
          {settle
            ? `${toSettle} disagreement${toSettle === 1 ? "" : "s"} left to settle. Settle them together: talk each one through, then pick the code you agree on.`
            : `You have coded ${mine.length} ${task.unit}${mine.length === 1 ? "" : "s"} here; ${left} waiting for you${open ? "" : " in the calibration set"}${second ? `, and ${second} a colleague has coded, where your code is a second opinion` : ""}. You never see anyone else's code.`}{" "}
          {!settle && prev && <Link href={`/admin/coding/${task.id}?unit=${prev.unit}`}>Back to your previous one</Link>}
        </p>
      </section>
      {!u ? (
        <section className="adm-card">
          <p>
            {settle
              ? "Nothing to settle."
              : open
                ? `Nothing left for you in this task.`
                : cfg.second === "ai"
                  ? "You have coded the calibration set. Next: run the AI on it and compare (Coding page); the rest opens once it agrees."
                  : "You have coded the calibration set; the rest opens once two colleagues agree substantially on it."}
          </p>
          <Link className="btn ghost small" href="/admin/coding">
            Back to Coding
          </Link>
        </section>
      ) : (
        <section className="adm-card cd-unit">
          {u.cal && !settle && <span className="adm-pill">calibration set</span>}
          <View u={u} />
          {settle && u.fields.some((f) => !u.open.includes(f.id)) && (
            <p className="note">
              Agreed:{" "}
              {u.fields
                .filter((f) => !u.open.includes(f.id))
                .map((f) => `${f.label}: ${f.codes.find((c) => c.value === u.reference[f.id])?.label ?? "–"}`)
                .join("; ")}
            </p>
          )}
          <CodeUnit
            key={`${u.id}:${settle ? "settle" : "code"}`}
            task={task.id}
            unit={u.id}
            coder={name!}
            fields={u.fields}
            initial={settle ? {} : (u.human.find((c) => c.coder === coder)?.values ?? {})}
            settle={settle ? { open: u.open, codes: firstTwo(u.human).map((c) => ({ coder: c.coder, values: c.values })) } : undefined}
          />
          <details className="cd-book">
            <summary>How to code</summary>
            <p className="note">{task.about}</p>
          </details>
        </section>
      )}
    </AdminShell>
  );
}
