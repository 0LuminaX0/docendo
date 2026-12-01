import type { NextRequest } from "next/server";
import { z } from "zod";
import { ConfigError, config } from "@/lib/server/env";
import { clientIp, fail, ok, readBody, sameOrigin } from "@/lib/server/http";
import { limit } from "@/lib/server/limit";
import { codeMatches, issueToken, verifyToken, type Entry } from "@/lib/server/token";
import { deviceOf, record } from "@/lib/server/events";
import { formatNumber, isShared, readCode, readNumber, type Condition, type Tally } from "@/lib/codes";
import { conditionFor, findCode, useCode } from "@/lib/server/admindata";
import { DEFAULT_TOPIC, otherForm, packFor } from "@/lib/server/content";
import { activeCounts, followUpOpens, freshNumber, getParticipant, nextAssignment, putParticipant, type Participant } from "@/lib/server/participants";
import { getSettings } from "@/lib/server/settings";
import type { Settings } from "@/lib/settings";
import { flowOf } from "@/lib/flow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  consent: z.boolean().optional(), // the study consent on the welcome page: required
  accessCode: z.string().max(64).optional(),
  pid: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).optional(), // team sessions: an id from the link (?pid=…), to join with other data
  followUp: z.string().max(400).optional(), // a finished session's token on the same device: start its delayed test
  prior: z.string().max(20).optional(), // the participant number this browser had before (a person starting again)
});
// the wording the learner agreed to is in components/Intro.tsx (CONSENT); change this date when it changes
const CONSENT_VERSION = "2026-11-17"; // "I have read the participant information (a link to the pack's sheet) and agree to take part"; 2026-11-02: the note names reading time (the text lesson)

// The participant number cookie (2026-11-17): set by the server when a participant code for everyone starts a session
// (only after the consent), sent back by the browser with its next start, so a second start in the same browser is
// linked to the first even if the page's own storage was cleared or never sent. HttpOnly: the page's scripts never
// see it. It holds the number only, and lasts 60 days (the study, and a follow-up test after it).
const NUMBER_COOKIE = "docendo_pn";

/**
 * The participant number this browser had before: the cookie first, else the one the page kept (`prior`). Only a
 * number we gave out counts (a record made through a participant code for everyone), so nothing made up reaches the log.
 */
async function priorOf(req: NextRequest, sent: string | undefined): Promise<{ priorNumber: string; priorFrom: "cookie" | "browser" | "both" } | null> {
  const cookie = readNumber(req.cookies.get(NUMBER_COOKIE)?.value ?? "");
  const page = readNumber(sent ?? "");
  for (const n of [cookie, page]) {
    if (!n || !(await getParticipant(n).catch(() => null))?.code) continue;
    return { priorNumber: n, priorFrom: cookie === n && page === n ? "both" : cookie === n ? "cookie" : "browser" };
  }
  return null;
}

const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Zurich" });

/**
 * A participant who already took the final test comes back (their code again, or the same device): the delayed
 * test, with the other form, once it is open. null: no delayed test applies, so the code works as before.
 */
async function delayedTest(p: Participant, req: NextRequest, st: { settings: Settings; version: string }): Promise<Response | null> {
  const pack = packFor(p.topic ?? DEFAULT_TOPIC);
  if (!st.settings.test.followUp || !p.testAt || pack.forms.length < 2 || pack.finalForm || p.both) return null;
  if (p.delayedAt) return fail(409, "You've done both tests. Thank you for taking part!");
  // the schedule (days after the final test), or earlier if the admin panel opened it
  const opens = followUpOpens(p, st.settings.test.followUpDays)!;
  if (Date.now() < opens) return fail(409, `Your follow-up test opens on ${day(opens)}. Come back then with the same code.`, { opensAt: opens });
  const who = { cond: p.cond, entry: p.trial ? ("trial" as const) : ("participant" as const), pid: p.pid, form: otherForm(p.form), phase: "delayed" as const, topic: pack.slug };
  const { token, sid, expiresAt } = issueToken(who, st.settings.sessionDays);
  record({ t: "session_start", sid, pid: p.pid, condition: p.cond, entry: who.entry, phase: "delayed", form: who.form, topic: pack.slug, consent: CONSENT_VERSION, settings: st.version, daysSinceTest: Math.round((Date.now() - Date.parse(p.testAt)) / 864e5 * 10) / 10, openedEarly: !!p.opensAt, demo: config.demo, device: deviceOf(req.headers.get("user-agent")) });
  return ok({ token, expiresAt, demo: config.demo, team: false, condition: p.cond, phase: "delayed", ...(p.code ? { number: formatNumber(p.pid) } : {}) });
}

/** Start a session: returns a signed token the other endpoints require. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, "Requests from other sites are not allowed.");
  const ip = clientIp(req);
  const r = await limit(`session:ip:${ip}`, config.ipSessionsPerHour, 3600);
  if (!r.ok) return fail(429, "Too many new sessions from your network. Try again later.", {}, { "Retry-After": String(r.retryAfter) });

  const body = Body.safeParse(await readBody(req, 2_000));
  if (!body.success) return fail(400, "Bad request.");
  if (body.data.consent !== true) return fail(400, "Tick the box to agree to the study first.");
  const st = await getSettings();

  // the same device, days later: the finished session's token starts the delayed test
  if (body.data.followUp) {
    const prev = verifyToken(body.data.followUp);
    if (!prev) return fail(401, "This session has expired. Enter your access code instead.");
    if ((prev.entry !== "participant" && prev.entry !== "trial") || !prev.pid || prev.phase !== "main") return fail(400, "There is no follow-up test for this session.");
    const p = await getParticipant(prev.pid);
    return (p && (await delayedTest(p, req, st))) ?? fail(409, "There is no follow-up test for this session.");
  }
  // a code made in the admin panel, or a participant's own code, decides the condition; the shared code and open
  // access get the direct condition
  const given = body.data.accessCode ?? "";
  const stored = given ? await findCode(given).catch(() => null) : null;
  // a participant number (a person who started with a shared participant code) in the code field: they come back,
  // for the follow-up test. It never starts a session of the study again
  const number = !stored ? readNumber(given) : null;
  const numbered = number ? await getParticipant(number).catch(() => null) : null;
  if (numbered?.code) {
    const d = await delayedTest(numbered, req, st);
    return d ?? fail(409, "That is your participant number. There is no follow-up test open for it at the moment.");
  }
  const participant = !stored && config.codeSecret && given ? readCode(config.codeSecret, given) : null;
  let who: { cond: Condition; entry: Entry; pid: string | null };
  let debug = false; // the shared codes (ACCESS_CODE, PILOT_CODE) only: a skip button on every step, for trying the flow without the clocks
  // the pilot's code: every pretest set and both test forms; the other shared code: one of each, as the study will run.
  // Both decide this themselves, whatever Study setup says (participants and trial codes follow Study setup)
  let pilot: boolean | null = null;
  if (stored && !stored.active) return fail(401, "That access code is no longer active.");
  let code: { id: string; label: string; use: number } | null = null;
  let balance: Tally | null = null; // a random code for everyone: active participants per condition before this start
  // a code that names one person (a one-use code, or a participant code) keeps a record, for the delayed test; a shared
  // participant code gives each person a number of their own, with its record (below)
  const shared = !!stored && isShared(stored);
  let person = stored ? (stored.maxUses === 1 && !stored.team ? stored.id : null) : (participant?.id ?? null);
  const known = person ? await getParticipant(person).catch(() => null) : null;
  if (known) {
    const d = await delayedTest(known, req, st);
    if (d) return d; // checked before counting a use: coming back for the delayed test doesn't use the code up
  }
  if (stored) {
    const use = await useCode(stored);
    if (stored.maxUses && use > stored.maxUses) return fail(401, "That access code has already been used.");
    code = { id: stored.id, label: stored.label, use };
    // a shared code: a new participant number for this person, the session's pid; a random one gives the condition with
    // fewer active participants (finished the final test or still in progress, not hidden; 2026-12-01), so runs given
    // up or hidden are made up for
    if (shared) person = await freshNumber();
    if (shared && stored.condition === "random") balance = await activeCounts(!!stored.trial, known?.topic ?? st.settings.topic, DEFAULT_TOPIC);
    who = { cond: conditionFor(stored, use, balance ?? undefined), entry: stored.team ? "team" : stored.trial ? "trial" : "participant", pid: person ?? stored.id };
  } else if (participant) who = { cond: participant.condition, entry: "participant", pid: participant.id };
  else if (config.pilotCode && codeMatches(given, config.pilotCode)) (who = { cond: "direct", entry: "team", pid: body.data.pid ?? null }), (debug = true), (pilot = true);
  else if (config.accessCode && codeMatches(given, config.accessCode)) (who = { cond: "direct", entry: "team", pid: body.data.pid ?? null }), (debug = true), (pilot = config.accessAsPilot);
  else if (!config.accessCode && !config.pilotCode && !config.codeSecret && !config.adminPassword) who = { cond: "direct", entry: "open", pid: body.data.pid ?? null };
  else {
    // wrong codes: 10 per 15 minutes per network, then a pause (a lab room's typos fit; guessing doesn't)
    const tries = await limit(`session:badcode:${ip}`, 10, 900);
    if (!tries.ok) return fail(429, "Too many wrong codes. Wait a few minutes and try again.", { retryAfter: tries.retryAfter }, { "Retry-After": String(tries.retryAfter) });
    return fail(401, "That access code isn't right.");
  }
  try {
    // the topic: a person who started before keeps theirs, else the study's current one
    const pack = packFor(known?.topic ?? st.settings.topic);
    // the final test's form and the pretest's set: kept from an earlier start of the same person, else balanced within
    // the condition, every pairing equally often (lib/server/participants.ts: nextAssignment)
    const sets = pack.pretestSets.filter(Boolean);
    // a pack with a final form: everyone takes it (the other form holds the pilot's candidates, asked after it with both)
    const drawn = known ? null : await nextAssignment(who.entry === "participant" ? who.cond : who.entry === "trial" ? `trial-${who.cond}` : "team", pack.finalForm ? [pack.finalForm] : pack.forms, sets);
    const form = pack.finalForm ?? (pack.forms.length < 2 ? pack.forms[0]! : (known?.form ?? drawn!.form));
    const pre = known ? (known.pre ?? sets[0] ?? null) : drawn!.pre;
    // the pilot (settings test.both): both forms in the final test, this form first, so the order alternates with the
    // form within each condition. A person who started before keeps how their test was set up.
    const both = pack.forms.length > 1 && (known ? known.both === true : (pilot ?? st.settings.test.both));
    // the pretest: every set (the pilot) or the session's own one, fixed now like the test's forms
    const preBoth = sets.length > 1 && (pilot ?? st.settings.pretest.both);
    // the clocks: the pilot's code soft (suggested times, nothing ends), the other shared code hard limits, as the study
    // runs (2026-11-13); everyone else follows Study setup
    const soft = pilot ?? undefined;
    // a participant code for everyone: the number this browser had before, if any (logged below)
    const prior = shared ? await priorOf(req, body.data.prior) : null;
    const { token, sid, expiresAt } = issueToken({ ...who, form, phase: "main", topic: pack.slug, ...(both ? { both: true } : {}), ...(pre ? { pre } : {}), preBoth, ...(soft !== undefined ? { soft } : {}) }, st.settings.sessionDays);
    if (person && !known) await putParticipant({ pid: person, sid, cond: who.cond, form, topic: pack.slug, ...(shared ? { code: stored!.id } : {}), ...(who.entry === "trial" ? { trial: true } : {}), ...(both ? { both: true } : {}), ...(pre ? { pre } : {}), startedAt: new Date().toISOString() });
    record({
      t: "session_start",
      sid,
      pid: who.pid,
      condition: who.cond,
      phase: "main",
      form, // the final test's form (A or B); the delayed test takes the other
      testForms: both ? [form, otherForm(form)] : [form], // the pilot: both forms, this one first
      pretestSet: pre, // the pretest set this session takes (with every set on: first), balanced with the form
      topic: pack.slug, // the topic pack (Settings); the session keeps it
      consent: CONSENT_VERSION,
      settings: st.version, // the study settings this session started under (admin panel, Settings)
      entry: who.entry, // participant (own code), trial (a dry run's code), team (shared or team code) or open
      code, // a code made in the admin panel: its id, label and which use this is (never the code itself)
      ...(balance ? { balance } : {}), // a random code for everyone: active participants per condition the choice was made on
      // a shared code: the participant number this browser had before, if any (the same person starting again, or
      // someone else on the same computer), and where it came from (the cookie, the page's storage, or both); the pid is
      // this session's own number
      ...(shared ? { priorNumber: prior?.priorNumber ?? null, priorFrom: prior?.priorFrom ?? null } : {}),
      demo: config.demo,
      ...(debug ? { debug: true } : {}), // the shared code: steps may be skipped (logged as debug_skip)
      ...(pilot ? { pilot: true } : {}), // the pilot's code: every pretest set and both test forms
      ...(preBoth ? { pretestBoth: true } : {}), // the pretest takes every set (the pilot)
      softTiming: soft ?? st.settings.timing.soft, // the clocks this session runs with (a shared code fixes them)
      device: deviceOf(req.headers.get("user-agent")),
      // survey: the questions after the test were on when the session started (2026-11-17; before, not logged)
      config: { practiceTries: st.settings.practice.tries, practiceMinutes: st.settings.practice.minutes, flow: flowOf(st.settings), survey: st.settings.survey.on && pack.survey.length > 0 },
    });
    // the browser needs the condition to show the right practice (never displayed); team sessions may switch views
    // trial codes get a participant's experience: no shortcuts, no condition switch
    // number: a shared code's participant number, shown to the person at the end (and kept in the browser)
    const res = ok({ token, expiresAt, demo: config.demo, team: who.entry === "team" || who.entry === "open", condition: who.cond, ...(debug ? { debug: true } : {}), ...(soft !== undefined ? { soft } : {}), ...(shared && person ? { number: formatNumber(person) } : {}) });
    if (shared && person) res.cookies.set(NUMBER_COOKIE, person, { httpOnly: true, sameSite: "lax", secure: req.nextUrl.protocol === "https:", path: "/", maxAge: 60 * 86_400 });
    return res;
  } catch (e) {
    if (e instanceof ConfigError) return fail(500, "The server isn't fully configured yet.");
    throw e;
  }
}
