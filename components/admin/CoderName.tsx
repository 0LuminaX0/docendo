"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { UserRound } from "lucide-react";
import { CODER_COOKIE } from "@/lib/coding";

/**
 * Who is coding: the name a team member gives on the Coding pages, kept in a cookie on this browser for a year, so
 * they can come back and carry on where they left off. Everyone shares the admin password, so the name is the only
 * thing that tells coders apart: use the same one each time.
 */
export default function CoderName({ name }: { name: string | null }) {
  const router = useRouter();
  const [edit, setEdit] = useState(!name);
  const [value, setValue] = useState(name ?? "");
  const save = () => {
    const v = value.trim().slice(0, 40);
    if (!v) return;
    document.cookie = `${CODER_COOKIE}=${encodeURIComponent(v)}; path=/admin; max-age=31536000; samesite=lax`;
    setEdit(false);
    router.refresh();
  };
  if (!edit && name)
    return (
      <p className="cd-name">
        <UserRound size={16} aria-hidden="true" /> Coding as <b>{name}</b>
        <button type="button" className="btn ghost small" onClick={() => setEdit(true)}>
          Not you?
        </button>
      </p>
    );
  return (
    <form
      className="cd-name"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label>
        Your name <span className="note">(the same each time: it is how your codes are kept apart from your colleagues&apos;)</span>
        <input className="input" value={value} maxLength={40} onChange={(e) => setValue(e.target.value)} placeholder="e.g. Phil" autoFocus />
      </label>
      <button className="btn small" type="submit" disabled={!value.trim()}>
        Start coding
      </button>
    </form>
  );
}
