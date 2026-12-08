"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Bot, Play, Save, UsersRound } from "lucide-react";

type Props = {
  task: string;
  second: "human" | "ai";
  guidance: string;
  version: string;
  model: string;
  available: boolean;
  gateOpen: boolean;
  calLeft: number;
  restLeft: number;
  coder: string | null;
};

/**
 * A task's second rater (a colleague or the AI) and, with the AI, its guidance and runs. A run calls the server in
 * batches until nothing is left, so it survives the 60 s a request may take, and shows how far it got.
 */
export default function AiRater({ task, second, guidance, version, model, available, gateOpen, calLeft, restLeft, coder }: Props) {
  const router = useRouter();
  const [text, setText] = useState(guidance);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const post = async (body: object) => {
    const r = await fetch("/api/admin/coding/ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task, ...body }) });
    const j = (await r.json().catch(() => null)) as { error?: string; coded?: number; left?: number; errors?: string[] } | null;
    if (!r.ok) throw new Error(j?.error ?? `Failed (${r.status}).`);
    return j ?? {};
  };
  const act = async (label: string, fn: () => Promise<string | null>) => {
    setBusy(label);
    setMsg(null);
    try {
      setMsg(await fn());
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed.");
    } finally {
      setBusy(null);
      router.refresh();
    }
  };
  const run = (scope: "calibration" | "rest") =>
    act(scope, async () => {
      let total = 0;
      const errs: string[] = [];
      for (let i = 0; i < 200; i++) {
        const j = await post({ action: "run", scope });
        total += j.coded ?? 0;
        errs.push(...(j.errors ?? []));
        setMsg(`Coded ${total}, ${j.left ?? 0} left…`);
        if (!j.left) break;
      }
      return `The AI coded ${total} answer${total === 1 ? "" : "s"}.${errs.length ? ` ${errs.length} failed (they stay uncoded; run again): ${errs[0]}` : ""}`;
    });
  const changed = text.trim() !== guidance.trim();

  return (
    <div className="cd-ai">
      <div className="cd-second" role="radiogroup" aria-label="Second rater">
        <span className="note">Second rater</span>
        {(["human", "ai"] as const).map((s) => (
          <button key={s} type="button" role="radio" aria-checked={second === s} className="adm-filter" disabled={!!busy} onClick={() => act("second", async () => (await post({ action: "second", second: s }), null))}>
            {s === "human" ? <UsersRound size={14} aria-hidden="true" /> : <Bot size={14} aria-hidden="true" />} {s === "human" ? "A colleague" : "The AI"}
          </button>
        ))}
      </div>
      {second === "ai" && (
        <>
          <label className="cd-guidance">
            <span>
              The AI&apos;s guidance <span className="note">(on top of the codebook; write it from the disagreements on the tuning half below, never from the held-out half; version {version}, model {model})</span>
            </span>
            <textarea className="input" rows={5} maxLength={6000} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. A reason that only restates the chosen option scores 0, even when the option is right." />
          </label>
          <div className="cd-save">
            <button type="button" className="btn ghost small" disabled={!changed || !!busy} onClick={() => act("guidance", async () => (await post({ action: "guidance", guidance: text, by: coder ?? "" }), "Saved: run the AI on the calibration set again."))}>
              <Save size={14} /> Save guidance
            </button>
            <button type="button" className="btn small" disabled={!available || changed || !!busy || calLeft === 0} onClick={() => run("calibration")} title={!available ? "No model key on this server" : undefined}>
              <Play size={14} /> {busy === "calibration" ? "Coding…" : `Code the calibration set (${calLeft})`}
            </button>
            <button type="button" className="btn small" disabled={!available || !gateOpen || !!busy || restLeft === 0} onClick={() => run("rest")} title={!gateOpen ? "Opens once the AI agrees substantially on the held-out half" : undefined}>
              <Play size={14} /> {busy === "rest" ? "Coding…" : `Code the rest (${restLeft})`}
            </button>
            {!available && <span className="note">No model key on this server: the AI rater runs on the deployed site.</span>}
            {changed && <span className="note">Save the guidance before running.</span>}
          </div>
        </>
      )}
      {msg && <p className="note">{msg}</p>}
    </div>
  );
}
