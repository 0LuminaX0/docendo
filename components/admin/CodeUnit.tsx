"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Check } from "lucide-react";
import type { Field } from "@/lib/coding";

type Other = { coder: string; values: Record<string, string> };

/**
 * The codes for one unit: a choice per field, then Save, which goes on to the next unit (or `after`: going through
 * one's own codes, the next of them). A code of one's own starts from what was saved, and saving it unchanged writes
 * nothing. Settling: only the fields the two coders disagreed on, with each one's code and the AI's marked, the AI's
 * reason, and a note on what the team decided. Scores (0, 1, 2) can be typed as keys, and Enter saves. The page keys it by unit, so each unit starts
 * fresh.
 */
export default function CodeUnit({
  task,
  unit,
  coder,
  fields,
  initial,
  settle,
  after,
  label,
}: {
  task: string;
  unit: string;
  coder: string;
  fields: Field[];
  initial: Record<string, string>;
  settle?: { open: string[]; codes: Other[]; ai?: { values: Record<string, string>; reasons?: Record<string, string> } };
  after?: string;
  label?: string;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const shown = settle ? fields.filter((f) => settle.open.includes(f.id)) : fields;
  const complete = shown.every((f) => values[f.id]);
  const unchanged = !settle && shown.every((f) => values[f.id] === initial[f.id]);

  const save = useCallback(async () => {
    if (!complete || busy) return;
    setBusy(true);
    setErr(null);
    try {
      if (!unchanged) {
        const r = await fetch("/api/admin/coding", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task, unit, coder, values, settle: !!settle, note: settle ? note : undefined }) });
        if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Failed (${r.status}).`);
      }
      router.push(after ?? `/admin/coding/${task}${settle ? "?settle=1" : ""}`);
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed.");
      setBusy(false);
    }
  }, [after, busy, coder, complete, note, router, settle, task, unchanged, unit, values]);

  // keys: a score's digit picks it (a one-field ordinal task), Enter saves
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (e.key === "Enter" && complete) {
        e.preventDefault();
        void save();
        return;
      }
      const only = shown.length === 1 ? shown[0] : undefined;
      if (only?.ordinal && only.codes.some((c) => c.value === e.key)) setValues((v) => ({ ...v, [only.id]: e.key }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [complete, save, shown]);

  return (
    <div className="cd-form">
      {shown.map((f) => (
        <fieldset key={f.id} className={`cd-field${f.ordinal ? " cd-scale" : ""}`}>
          <legend>{f.label}</legend>
          <div className="cd-codes">
            {f.codes.map((c) => {
              const by = settle ? [...settle.codes.filter((o) => o.values[f.id] === c.value).map((o) => o.coder), ...(settle.ai?.values[f.id] === c.value ? ["the AI"] : [])] : [];
              return (
                <button key={c.value} type="button" className="cd-code" aria-pressed={values[f.id] === c.value} onClick={() => setValues((v) => ({ ...v, [f.id]: c.value }))}>
                  <span className="cd-code-h">
                    <b>{c.label}</b>
                    {values[f.id] === c.value && <Check size={15} aria-hidden="true" />}
                    {by.map((name) => (
                      <span key={name} className="adm-pill">
                        {name}
                      </span>
                    ))}
                  </span>
                  <span className="cd-code-d">{c.desc}</span>
                </button>
              );
            })}
          </div>
          {settle?.ai?.reasons?.[f.id] && <p className="note">The AI&apos;s reason: “{settle.ai.reasons[f.id]}”</p>}
        </fieldset>
      ))}
      {settle && <input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="What the team decided, and why (optional)" aria-label="Note on the settled code" />}
      <div className="cd-save">
        <button type="button" className="btn" disabled={!complete || busy} onClick={() => void save()}>
          {label ?? (settle ? "Settle and next" : "Save and next")}
        </button>
        <span className="note">{shown.some((f) => f.ordinal) && shown.length === 1 ? "Keys: 0, 1, 2 to score, Enter to save." : "Enter saves."}</span>
        {err && <span className="sd-hide-err">{err}</span>}
      </div>
    </div>
  );
}
