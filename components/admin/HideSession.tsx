"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

/**
 * A session page's switch: hide this session from the results (dashboard, statistics, Feedback), with a short note on
 * why (a test run, a pilot under other limits, a run that broke the protocol), or bring it back. Nothing is deleted.
 */
export default function HideSession({ sid, hidden, note, at }: { sid: string; hidden: boolean; note: string | null; at: string | null }) {
  const router = useRouter();
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async (hide: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/admin/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sid, hidden: hide, note: hide ? why : undefined }) });
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Failed (${r.status}).`);
      setWhy("");
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`sd-hide${hidden ? " on" : ""}`}>
      {hidden ? (
        <>
          <p>
            <b>Hidden from the results.</b> Not counted on the dashboard, in the statistics or on the Feedback page{at ? ` since ${at.slice(0, 10)}` : ""}
            {note ? <>: “{note}”</> : "."} Its data and exports stay as they are (column <code>hidden</code>).
          </p>
          <button className="btn ghost small" disabled={busy} onClick={() => send(false)}>
            <Eye size={15} /> Show in results again
          </button>
        </>
      ) : (
        <>
          <input className="input" value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} placeholder="Why (optional): test run, pilot, broke the rules…" aria-label="Why hide this session" />
          <button className="btn ghost small" disabled={busy} onClick={() => send(true)}>
            <EyeOff size={15} /> Hide from results
          </button>
        </>
      )}
      {err && <p className="sd-hide-err">{err}</p>}
    </div>
  );
}
