"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export type ReviewRow = { unit: string; field: string; label: string; context: string; answer: string; mine: { value: string; label: string }; ai: { value: string; label: string; why: string } };

/**
 * The answers one colleague coded and the AI read differently, side by side: keep one's own code or take the AI's, one
 * by one or all together. What is chosen becomes the final code; the agreement keeps the codes given before.
 */
export default function ReviewCodes({ task, coder, rows }: { task: string; coder: string; rows: ReviewRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save(list: ReviewRow[], take: "mine" | "ai") {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      for (const r of list) {
        const res = await fetch("/api/admin/coding", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task, unit: r.unit, coder, values: { [r.field]: r[take].value }, review: true }) });
        if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `Failed (${res.status}).`);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed.");
    }
    router.refresh();
    setBusy(false);
  }

  return (
    <section className="adm-card">
      <div className="cd-save">
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save(rows, "ai")}>
          {busy ? "Saving…" : `Take the AI's code on all ${rows.length}`}
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void save(rows, "mine")}>
          Keep mine on all
        </button>
        {err && <span className="sd-hide-err" role="alert">{err}</span>}
      </div>
      <ul className="cd-dis">
        {rows.map((r) => (
          <li key={`${r.unit}:${r.field}`}>
            <p className="note">
              {r.context}, {r.label}
            </p>
            <blockquote className="cd-text">{r.answer}</blockquote>
            <p>
              <b>You:</b> {r.mine.label}
            </p>
            <p>
              <b>The AI:</b> {r.ai.label}
              {r.ai.why && <span className="note"> “{r.ai.why}”</span>}
            </p>
            <p className="adm-actions">
              <button type="button" className="btn ghost small" disabled={busy} onClick={() => void save([r], "ai")}>
                Take the AI&apos;s
              </button>
              <button type="button" className="btn ghost small" disabled={busy} onClick={() => void save([r], "mine")}>
                Keep mine
              </button>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
