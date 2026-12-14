import type { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest } from "@/lib/server/admin";
import { fail, ok, readBody, sameOrigin } from "@/lib/server/http";
import { limit } from "@/lib/server/limit";
import { record } from "@/lib/server/events";
import { saveCode, saveSettled, viewOfTask } from "@/lib/server/coding";
import { AI, coderKey, gate, mayCode, revise, taskOf, toReview } from "@/lib/coding";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  task: z.enum(["reasons", "survey", "writing"]),
  unit: z.string().regex(/^[a-z0-9]{1,16}$/),
  coder: z.string().trim().min(1).max(40),
  values: z.record(z.string().max(20), z.string().max(20)),
  settle: z.boolean().optional(),
  review: z.boolean().optional(),
  note: z.string().max(300).optional(),
});

/**
 * Save one colleague's code for a unit, the team's settled code where two colleagues disagreed, or what a colleague
 * decided after reading the AI's code beside their own (review: their first code stays, for the agreement). A colleague may
 * change their own code at any time (it keeps when it was first given, so the order of colleagues stays; the log has
 * the code before, `from`); a unit that takes no more human codes refuses a new one (lib/coding.ts: mayCode).
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, "Requests from other sites are not allowed.");
  if (!adminFromRequest(req)) return fail(401, "Sign in to the admin panel first.");
  const r = await limit("admin:coding", 600, 60);
  if (!r.ok) return fail(429, "Too many saves in a short time.");
  const body = Body.safeParse(await readBody(req, 4_000));
  if (!body.success) return fail(400, "Bad request.");
  const { task: taskId, unit, values, settle, review, note } = body.data;
  const coder = coderKey(body.data.coder);
  if (!coder || coder === "=" || coder === AI) return fail(400, "Give your own name (not “AI”).");
  const task = taskOf(taskId)!;
  const v = await viewOfTask(task);
  const u = v.units.find((x) => x.id === unit);
  if (!u) return fail(404, "This answer is no longer in the coding (its session may have been hidden).");

  if (review) {
    const fields = toReview(task, v.units).find((x) => x.u.id === unit)?.fields.filter((f) => values[f.id] !== undefined) ?? [];
    if (!fields.length || u.human[0]?.coder !== coder) return fail(409, "Nothing to review here: it is decided already, or a colleague coded it.");
    for (const f of fields) if (![u.reference[f.id], u.ai?.values[f.id]].includes(values[f.id]!)) return fail(400, `Choose your code or the AI's for “${f.label}”.`);
    const chosen = Object.fromEntries(fields.map((f) => [f.id, values[f.id]!]));
    await saveSettled(task.id, unit, coder, { ...(u.settled?.values ?? {}), ...chosen }, "reviewed beside the AI's code");
    record({ t: "admin_coding_reviewed", sid: "admin", task: task.id, unit, by: coder, values: chosen, from: Object.fromEntries(fields.map((f) => [f.id, u.reference[f.id]])) });
    return ok({ saved: true });
  }

  // every field the unit has, each with one of its codes (settling: only the fields still open)
  const need = settle ? u.fields.filter((f) => u.open.includes(f.id)) : u.fields;
  for (const f of need) if (!f.codes.some((c) => c.value === values[f.id])) return fail(400, `Choose a code for “${f.label}”.`);
  const clean = Object.fromEntries(need.map((f) => [f.id, values[f.id]!]));

  if (settle) {
    if (!u.open.length) return fail(409, "Nothing to settle here: the two codes agree, or it is settled already.");
    await saveSettled(task.id, unit, coder, { ...(u.settled?.values ?? {}), ...clean }, (note ?? "").trim());
    record({ t: "admin_coding_settled", sid: "admin", task: task.id, unit, by: coder, values: clean });
    return ok({ saved: true });
  }
  const prev = u.human.find((c) => c.coder === coder);
  if (!prev && !mayCode(u, coder, v.cfg, gate(task, v.units, v.cfg).open)) return fail(409, "This answer needs no more codes.");
  const rec = revise(prev, clean, new Date().toISOString());
  if (!rec) return ok({ saved: false });
  await saveCode(task.id, unit, coder, rec);
  record({ t: "admin_coding", sid: "admin", task: task.id, unit, coder, values: clean, changed: !!prev, ...(prev ? { from: prev.values } : {}), cal: u.cal });
  return ok({ saved: true });
}
