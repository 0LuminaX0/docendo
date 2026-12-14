import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { requireAdmin } from "@/lib/server/admin";
import { eventStore } from "@/lib/server/events";
import { answerOf, itemOf, viewOfTask, type Unit } from "@/lib/server/coding";
import { CODER_COOKIE, coderKey, firstTwo, gate, mayCode, nextFor, taskOf, toReview, type CodeRecord, type Field, type Task, type UnitState } from "@/lib/coding";
import AdminShell from "@/components/admin/AdminShell";
import CoderName from "@/components/admin/CoderName";
import CodeUnit from "@/components/admin/CodeUnit";
import ReviewCodes, { type ReviewRow } from "@/components/admin/ReviewCodes";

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

const day = (iso: string) => iso.slice(0, 10);
const cut = (s: string, n = 180) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

/** When the coder gave a code, and last changed it. */
const codedWhen = (c: CodeRecord) => `${day(c.at)}${c.changedAt ? `, changed ${day(c.changedAt)}` : ""}`;

/** A colleague's own codes in this task, in coding order, to look at again and change: nobody else's are shown. */
function MyCodes({ task, list, all, items, item, coder, href }: { task: Task; list: UnitState<Unit>[]; all: number; items: [string, string][]; item: string | null; coder: string; href: (unit?: string, item?: string | null) => string }) {
  const grouped = items.length > 0;
  return (
    <>
      {items.length > 1 && (
        <p className="adm-filters cd-items">
          <Link className="adm-filter" href={href(undefined, null)} aria-current={item ? undefined : "page"}>
            All ({all})
          </Link>
          {items.map(([id, title]) => (
            <Link key={id} className="adm-filter" href={href(undefined, id)} aria-current={item === id ? "page" : undefined}>
              {title}
            </Link>
          ))}
        </p>
      )}
      <section className="adm-card">
        {!list.length ? (
          <p className="note">You haven&apos;t coded any {task.unit}s here yet.</p>
        ) : (
          <table className="adm-table cd-mine">
              <thead>
                <tr>
                  {grouped && <th>{task.id === "reasons" ? "Item" : "Problem"}</th>}
                  <th>Answer</th>
                  {task.fields.map((f) => (
                    <th key={f.id}>{f.label}</th>
                  ))}
                  <th>Coded</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((u) => {
                  const c = u.human.find((x) => x.coder === coder)!;
                  return (
                    <tr key={u.id}>
                      {grouped && (
                        <td>
                          {u.group}
                          {u.cal && <span className="adm-pill">calibration</span>}
                        </td>
                      )}
                      <td className="wrap">{cut(answerOf(u.view)) || <span className="note">nothing written</span>}</td>
                      {task.fields.map((f) => {
                        const v = c.values[f.id];
                        return <td key={f.id}>{v === undefined ? <span className="note">–</span> : <b>{f.codes.find((x) => x.value === v)?.label ?? v}</b>}</td>;
                      })}
                      <td className="note">{codedWhen(c)}</td>
                      <td>
                        <Link className="btn ghost small" href={href(u.id)}>
                          Change
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
        )}
      </section>
    </>
  );
}

/**
 * One unit at a time: the next answer this colleague should code (the calibration set first), or `?unit=` to look at
 * one of theirs again; with `?settle=1`, the next calibration answer two colleagues disagreed on. `?mine=1`: the
 * colleague's own codes as a list (`?review=1`: those the AI read differently, to keep or to take the AI's) (`&item=` one item's), and with `&unit=` one of them to change, then on to the next.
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
  const reviewing = q.review === "1" && !settle;
  const browsing = q.mine === "1" && !settle && !reviewing;

  const head = (
    <div className="adm-head">
      <div>
        <Link className="note" href="/admin/coding">
          <ArrowLeft size={14} aria-hidden="true" /> Coding
        </Link>
        <h1>
          {task.label}
          {settle ? ": settling" : reviewing ? ": your codes and the AI's" : browsing ? ": your codes" : ""}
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

  // the colleague's own codes, in coding order (item by item), optionally one item's
  const myAll = units.filter((x) => x.human.some((c) => c.coder === coder));
  const items = [...new Map(myAll.map((x) => [itemOf(x.view), x.group] as [string, string])).entries()].filter(([id]) => id);
  const item = q.item && items.some(([id]) => id === q.item) ? q.item : null;
  const myList = item ? myAll.filter((x) => itemOf(x.view) === item) : myAll;
  const mineHref = (unit?: string, it: string | null = item) => `/admin/coding/${task.id}?mine=1${it ? `&item=${encodeURIComponent(it)}` : ""}${unit ? `&unit=${unit}` : ""}`;
  const allMine = (text: string) => (myAll.length ? <Link href={mineHref(undefined, null)}>{text}</Link> : null);

  if (browsing && !(asked && myList.includes(asked)))
    return (
      <AdminShell store={eventStore}>
        {head}
        <section className="adm-card">
          <CoderName name={name} />
          <p className="note">
            Every {task.unit} you have coded here, item by item, with your code: change any of them at any time. Only your own codes are shown, never a colleague&apos;s or the AI&apos;s.{" "}
            <Link href={`/admin/coding/${task.id}`}>Back to coding</Link>
          </p>
        </section>
        <MyCodes task={task} list={myList} all={myAll.length} items={items} item={item} coder={coder} href={mineHref} />
      </AdminShell>
    );

  if (reviewing) {
    const label = (f: Field, v: string) => f.codes.find((c) => c.value === v)?.label ?? v;
    const rows: ReviewRow[] = toReview(task, units)
      .filter(({ u }) => u.human[0]!.coder === coder)
      .flatMap(({ u, fields }) =>
        fields.map((f) => {
          const [m, a] = [u.reference[f.id]!, u.ai!.values[f.id]!];
          return { unit: u.id, field: f.id, label: f.label, context: u.group || task.label, answer: answerOf(u.view), mine: { value: m, label: label(f, m) }, ai: { value: a, label: label(f, a), why: u.ai!.reasons?.[f.id] ?? "" } };
        }),
      );
    return (
      <AdminShell store={eventStore}>
        {head}
        <section className="adm-card">
          <CoderName name={name} />
          <p className="note">
            {rows.length
              ? "The AI read these differently from you. Take its code where it convinces you, keep yours where it doesn't. What you choose counts in the results; the agreement (κ) keeps the codes you gave first."
              : "Nothing to review under this name: everything is decided, or a colleague coded it."}{" "}
            <Link href="/admin/coding">Back to Coding</Link>
          </p>
        </section>
        {rows.length > 0 && <ReviewCodes task={task.id} coder={name!} rows={rows} />}
      </AdminShell>
    );
  }

  let u: UnitState<Unit> | null | undefined;
  if (settle) u = asked?.open.length ? asked : units.find((x) => x.open.length);
  else if (browsing) u = asked;
  else u = asked && (asked.human.some((c) => c.coder === coder) || mayCode(asked, coder, cfg, open)) ? asked : nextFor(units, coder, cfg, open);
  const left = units.filter((x) => mayCode(x, coder, cfg, open) === "needed").length;
  const second = units.filter((x) => mayCode(x, coder, cfg, open) === "second").length;
  const at = u ? mine.findIndex((m) => m.unit === u.id) : -1;
  const prev = at > 0 ? mine[at - 1] : at < 0 ? mine.at(-1) : undefined;
  const toSettle = units.filter((x) => x.open.length).length;
  const own = u && !settle ? u.human.find((c) => c.coder === coder) : undefined;
  // going through one's own codes: where this one is in the list, and the ones either side
  const pos = browsing && u ? myList.indexOf(u) : -1;
  const before = pos > 0 ? myList[pos - 1] : undefined;
  const after = pos >= 0 ? myList[pos + 1] : undefined;

  return (
    <AdminShell store={eventStore}>
      {head}
      <section className="adm-card">
        <CoderName name={name} />
        <p className="note">
          {settle ? (
            `${toSettle} disagreement${toSettle === 1 ? "" : "s"} left to settle. Settle them together: talk each one through, then pick the code you agree on.`
          ) : browsing ? (
            <>
              Your code {pos + 1} of {myList.length}
              {item ? ` on ${items.find(([id]) => id === item)?.[1] ?? item}` : ""}, given {own ? codedWhen(own) : ""}. Change it and save, or move on without changing it.
            </>
          ) : (
            <>
              {`You have coded ${mine.length} ${task.unit}${mine.length === 1 ? "" : "s"} here; ${left} waiting for you${open ? "" : " in the calibration set"}${second ? `, and ${second} a colleague has coded, where your code is a second opinion` : ""}. You never see anyone else's code.`}{" "}
              {prev && <Link href={`/admin/coding/${task.id}?unit=${prev.unit}`}>Back to your previous one</Link>}
              {prev && myAll.length > 0 && ", or "}
              {allMine(prev ? "see and change all your codes" : "See and change your codes")}
            </>
          )}
        </p>
        {browsing && (
          <p className="adm-actions cd-steps-nav">
            {before && (
              <Link className="btn ghost small" href={mineHref(before.id)}>
                <ArrowLeft size={14} aria-hidden="true" /> Previous
              </Link>
            )}
            {after && (
              <Link className="btn ghost small" href={mineHref(after.id)}>
                Next <ArrowRight size={14} aria-hidden="true" />
              </Link>
            )}
            <Link className="btn ghost small" href={mineHref()}>
              All your codes
            </Link>
          </p>
        )}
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
          <p className="adm-actions">
            <Link className="btn ghost small" href="/admin/coding">
              Back to Coding
            </Link>
            {!settle && myAll.length > 0 && (
              <Link className="btn ghost small" href={mineHref(undefined, null)}>
                Your codes ({myAll.length})
              </Link>
            )}
          </p>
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
            key={`${u.id}:${settle ? "settle" : browsing ? "mine" : "code"}`}
            task={task.id}
            unit={u.id}
            coder={name!}
            fields={u.fields}
            initial={settle ? {} : (own?.values ?? {})}
            settle={settle ? { open: u.open, codes: firstTwo(u.human).map((c) => ({ coder: c.coder, values: c.values })), ai: u.ai && { values: u.ai.values, reasons: u.ai.reasons } } : undefined}
            {...(browsing ? { after: after ? mineHref(after.id) : mineHref(), label: after ? "Save and next" : "Save and back to your codes" } : {})}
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
