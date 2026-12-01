import { createHmac, randomInt } from "node:crypto";

// Participant codes. Each participant gets their own access code, and the code
// itself decides the study condition: an HMAC of the code's id under a secret
// (CODE_SECRET) gives a check part, so made-up codes fail, and one condition
// bit. The server needs no table and no shared counter, and reading the
// repository reveals nothing. Codes are generated in balanced blocks
// (scripts/codes.ts), so conditions stay even however many people take part.
// Pure: used by the server (lib/server/participants.ts) and by the script.

export const CONDITIONS = ["direct", "recursive"] as const;
export type Condition = (typeof CONDITIONS)[number];

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32: no I, L, O, U
const ID_LEN = 5;
const CHECK_LEN = 3;

const mac = (secret: string, what: string) => createHmac("sha256", secret).update(`docendo:${what}`).digest();

function base32(bytes: Buffer, len: number): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5 && out.length < len) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    if (out.length >= len) break;
  }
  return out;
}

export const conditionOf = (secret: string, id: string): Condition => CONDITIONS[mac(secret, `cond:${id}`)[0]! & 1]!;
const checkOf = (secret: string, id: string) => base32(mac(secret, `check:${id}`), CHECK_LEN);

/** Typed codes are forgiving: any case, spaces or dashes, O for 0 and I or L for 1. */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
}

/** The participant id and condition behind a code, or null if it isn't one of ours. */
export function readCode(secret: string, raw: string): { id: string; condition: Condition } | null {
  const c = normalizeCode(raw);
  if (c.length !== ID_LEN + CHECK_LEN) return null;
  const id = c.slice(0, ID_LEN);
  if (!/^[0-9A-HJKMNP-TV-Z]+$/.test(c) || c.slice(ID_LEN) !== checkOf(secret, id)) return null;
  return { id, condition: conditionOf(secret, id) };
}

export const formatCode = (secret: string, id: string) => `${id}-${checkOf(secret, id)}`;

/**
 * `n` codes in blocks of `block` (default 4): each block holds the same number
 * of codes per condition, in random order. Hand them out in order; a code that
 * goes unused is replaced by the next unused one of the same condition.
 */
export function generateCodes(secret: string, n: number, block = 4, taken: Set<string> = new Set()) {
  if (block % CONDITIONS.length) throw new Error(`block size must be a multiple of ${CONDITIONS.length}`);
  const out: { block: number; code: string; id: string; condition: Condition }[] = [];
  for (let b = 0; out.length < n; b++) {
    const want = CONDITIONS.flatMap((c) => Array<Condition>(block / CONDITIONS.length).fill(c));
    for (let i = want.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [want[i], want[j]] = [want[j]!, want[i]!];
    }
    for (const condition of want) {
      if (out.length >= n) break;
      let id: string;
      do id = Array.from({ length: ID_LEN }, () => ALPHABET[randomInt(32)]).join("");
      while (taken.has(id) || conditionOf(secret, id) !== condition);
      taken.add(id);
      out.push({ block: b + 1, code: formatCode(secret, id), id, condition });
    }
  }
  return out;
}

// ---------- codes made in the admin panel (lib/server/admindata.ts stores them) ----------

type PanelCode = { id: string; condition: "direct" | "recursive" | "random"; draw?: "direct" | "recursive"; maxUses?: number | null };

/** A code more than one person uses (no limit, or more than one use; not a team code): one code for everyone, each
 * person a participant number of their own (2026-11-17). */
export const isShared = (c: { team: boolean; maxUses: number | null }) => !c.team && c.maxUses !== 1;

/**
 * The condition for this use: fixed, or for "random" on a one-use code the condition drawn when the batch was made
 * (balanced blocks of 4 within the batch, like the HMAC codes), and on a code with more uses the condition with fewer
 * active participants (`counts`, `balanceCondition`; 2026-12-01). Without counts (older callers) a code with more uses
 * alternates from its draw.
 */
export function conditionFor(c: PanelCode, use: number, counts?: Tally): Condition {
  if (c.condition !== "random") return c.condition;
  const first = c.draw ?? (c.id.charCodeAt(c.id.length - 1) % 2 ? "recursive" : "direct");
  if (c.maxUses === 1) return first;
  if (counts) return balanceCondition(counts);
  return use % 2 === 1 ? first : first === "direct" ? "recursive" : "direct";
}

// ---------- balancing a code for everyone over the runs that count (2026-12-01) ----------
// Until 2026-12-01 a shared code assigned its uses in permuted blocks of 4, so the starts split evenly, but runs given
// up part-way or hidden from the results by the team (a test, a broken protocol) still took their place, and the gap
// they left stayed. Now each start goes to the condition with fewer active participants: those who finished the final
// test, or are still within `ACTIVE_HOURS` of their start (in progress: a lab room starting together must not all go
// to one condition), not hidden. A run given up stops counting once its window is over, so the next start refills it.
// Ties are drawn at random. The counts the decision used are logged on session_start (`balance`).

export type Tally = { direct: number; recursive: number };

/** How long a start counts while it hasn't reached the final test (a session takes about 70 minutes). */
export const ACTIVE_HOURS = 3;

/** The condition with fewer active participants; a tie drawn at random. */
export function balanceCondition(t: Tally, draw: () => number = () => randomInt(2)): Condition {
  if (t.direct !== t.recursive) return t.direct < t.recursive ? "direct" : "recursive";
  return draw() ? "recursive" : "direct";
}

/** A run counts unless hidden; once past its window without a final test it was given up. */
export function isActive(r: { startedAt: string; testAt?: string }, hidden: boolean, now: number): boolean {
  if (hidden) return false;
  if (r.testAt) return true;
  return now - Date.parse(r.startedAt) < ACTIVE_HOURS * 3_600_000;
}

// ---------- participant numbers (sessions started with a shared code) ----------
// Eight digits, no leading zero: easy to note down, and unlike the access code (letters and digits). The server keeps
// the person's record under it (lib/server/participants.ts), the log uses it as the session's pid, and the person
// sees it at the end of the session: to find their data if they ask for it to be deleted, and to come back for a
// follow-up test (typed in the code field).

export const newNumber = () => String(randomInt(10_000_000, 100_000_000));

/** A typed participant number (spaces and dashes allowed), or null if it doesn't read as one. */
export function readNumber(raw: string): string | null {
  const d = raw.replace(/[\s-]/g, "");
  return /^[1-9]\d{7}$/.test(d) ? d : null;
}

/** As shown to the person: "4821 7730". */
export const formatNumber = (n: string) => `${n.slice(0, 4)} ${n.slice(4)}`;

/** Balanced, shuffled blocks of 4 (2 direct, 2 recursive), as long as needed. */
export function balancedDraws(n: number): ("direct" | "recursive")[] {
  const out: ("direct" | "recursive")[] = [];
  while (out.length < n) {
    const block: ("direct" | "recursive")[] = ["direct", "direct", "recursive", "recursive"];
    for (let i = block.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [block[i], block[j]] = [block[j]!, block[i]!];
    }
    out.push(...block);
  }
  return out.slice(0, n);
}

