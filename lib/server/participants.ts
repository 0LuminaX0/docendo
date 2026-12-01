import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Redis } from "@upstash/redis";
import { config } from "./env";
import { isActive, newNumber, type Condition, type Tally } from "../codes";
import type { Form } from "./content";
import { hashOf, listHidden } from "./admindata";

// What the server keeps per participant, for the delayed test: the condition, which test form they took first, and
// when each test was taken. For codes that name one person (a one-use code from the admin panel, or a participant
// code), keyed by the code's id; for a shared participant code (one code for everyone, 2026-11-17), keyed by the
// participant number the person got when they started (the session's pid). The team's shared codes name nobody.
// Upstash when configured (the study), else .data/participants.json. No names, no codes.

export type Participant = {
  pid: string;
  cond: Condition;
  form: Form; // the final test's form; the delayed test takes the other one
  pre?: string; // the pretest's set (with every set on, the one taken first); older records: none
  both?: boolean; // the final test had both forms (a pilot): no delayed test, nothing unseen is left
  trial?: boolean; // a dry run's code: the delayed test works the same, counted with the tests
  code?: string; // a shared code's id: the pid is a participant number the person got with it
  topic?: string; // the topic pack of the first session (older records: the default topic); the delayed test keeps it
  sid?: string; // the first session's id (2026-12-01; older records: none), to match a session hidden from the results
  startedAt: string;
  testAt?: string; // the final test was graded (the delayed test opens some days later)
  opensAt?: string; // set in the admin panel: the follow-up is open from this moment (earlier than the schedule)
  delayedAt?: string; // the delayed test was graded
};

const redis = config.upstash ? new Redis({ ...config.upstash, automaticDeserialization: false }) : null;
const KEY = "docendo:participants:v1";
const FORMS = "docendo:forms:v1";
const FILE = join(process.cwd(), ".data", "participants.json");

type FileData = { participants: Record<string, Participant>; forms: Record<string, number> };
async function readData(): Promise<FileData> {
  try {
    return JSON.parse(await readFile(FILE, "utf8")) as FileData;
  } catch {
    return { participants: {}, forms: {} };
  }
}
async function writeData(d: FileData) {
  await mkdir(join(process.cwd(), ".data"), { recursive: true });
  await writeFile(FILE, JSON.stringify(d, null, 2));
}

export async function getParticipant(pid: string): Promise<Participant | null> {
  if (redis) {
    const v = (await redis.hget(KEY, pid)) as string | null;
    return v ? (typeof v === "string" ? (JSON.parse(v) as Participant) : (v as Participant)) : null;
  }
  return (await readData()).participants[pid] ?? null;
}

/** A participant number no one has yet (lib/codes.ts: newNumber; 90 million of them, so a clash is rare). */
export async function freshNumber(): Promise<string> {
  for (;;) {
    const n = newNumber();
    if (!(await getParticipant(n))) return n;
  }
}

/** Everyone the server keeps a record for, newest first. */
export async function listParticipants(): Promise<Participant[]> {
  let all: Participant[];
  if (redis) all = Object.values(hashOf(await redis.hgetall(KEY))).flatMap((v) => {
    try {
      return [JSON.parse(v) as Participant];
    } catch {
      return [];
    }
  });
  else all = Object.values((await readData()).participants);
  return all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/**
 * Active participants per condition, for balancing a code for everyone (lib/codes.ts: balanceCondition): every record
 * of the same kind (participants, or trial runs) and topic that finished the final test or is still in progress, and
 * whose first session the team hasn't hidden from the results. Across codes, so a new code carries on the balance.
 */
export async function activeCounts(trial: boolean, topic: string, defaultTopic: string): Promise<Tally> {
  const [all, hidden] = await Promise.all([listParticipants(), listHidden()]);
  return tally(all, hidden, trial, topic, defaultTopic, Date.now());
}

export function tally(all: Participant[], hidden: Record<string, { pid?: string }>, trial: boolean, topic: string, defaultTopic: string, now: number): Tally {
  const out: Tally = { direct: 0, recursive: 0 };
  const hiddenPids = new Set(Object.values(hidden).flatMap((h) => (h.pid ? [h.pid] : [])));
  for (const p of all) {
    if (!!p.trial !== trial || (p.topic ?? defaultTopic) !== topic) continue;
    if (isActive(p, hiddenPids.has(p.pid) || (!!p.sid && !!hidden[p.sid]), now)) out[p.cond]++;
  }
  return out;
}

/** When a person's follow-up opens: the admin panel's early opening, else the schedule (null: no final test yet). */
export function followUpOpens(p: Participant, days: number): number | null {
  if (!p.testAt) return null;
  const scheduled = Date.parse(p.testAt) + days * 86_400_000;
  return p.opensAt ? Math.min(scheduled, Date.parse(p.opensAt)) : scheduled;
}

/** Open the follow-up now for these people, or (open: false) put them back on the schedule. */
export async function setFollowUpOpen(pids: string[], open: boolean): Promise<number> {
  let n = 0;
  for (const pid of pids) {
    const p = await getParticipant(pid);
    if (!p || !p.testAt || p.delayedAt) continue;
    const { opensAt: _o, ...rest } = p;
    await putParticipant(open ? { ...rest, opensAt: new Date().toISOString() } : rest);
    n++;
  }
  return n;
}

export async function putParticipant(p: Participant) {
  if (redis) await redis.hset(KEY, { [p.pid]: JSON.stringify(p) });
  else {
    const d = await readData();
    d.participants[p.pid] = p;
    await writeData(d);
  }
}

/** Mark a test as taken (the first time only). */
export async function markTest(pid: string, phase: "main" | "delayed") {
  const p = await getParticipant(pid);
  if (!p) return;
  const field = phase === "main" ? "testAt" : "delayedAt";
  if (p[field]) return;
  await putParticipant({ ...p, [field]: new Date().toISOString() });
}

/**
 * A new session's test form and pretest set: within each group (a condition, or "team"), every block of
 * forms × sets sessions takes each pairing once, and every two sessions take both forms (2026-11-05: before, the
 * pretest set was the first for everyone). So each condition gets every form and every set equally often, in every
 * pairing, and a form or set that turns out harder can't favour one condition.
 */
export async function nextAssignment(group: string, forms: Form[], sets: string[]): Promise<{ form: Form; pre: string | null }> {
  let n: number;
  if (redis) n = Number(await redis.hincrby(FORMS, group, 1));
  else {
    const d = await readData();
    n = d.forms[group] = (d.forms[group] ?? 0) + 1;
    await writeData(d);
  }
  return assignment(n, forms, sets);
}

/** The n-th session's (1-based) pairing: forms alternate; sets move on every other session, offset by the form, so
 * two forms and two sets go (A, 1), (B, 2), (A, 2), (B, 1). */
export function assignment(n: number, forms: Form[], sets: string[]): { form: Form; pre: string | null } {
  const k = n - 1;
  const form = forms.length > 1 ? forms[k % forms.length]! : (forms[0] ?? "A");
  const pre = sets.length ? sets[(Math.floor(k / 2) + (k % 2)) % sets.length]! : null;
  return { form, pre };
}
