import type { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest } from "@/lib/server/admin";
import { fail, ok, readBody, sameOrigin } from "@/lib/server/http";
import { limit } from "@/lib/server/limit";
import { record } from "@/lib/server/events";
import { aiAvailable, aiCode, coderModel, saveAiCodes, saveConfig, viewOfTask } from "@/lib/server/coding";
import { coderKey, gate, promptVersion, taskOf } from "@/lib/coding";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("second"), task: z.enum(["reasons", "survey", "writing"]), second: z.enum(["human", "ai"]) }),
  z.object({ action: z.literal("guidance"), task: z.enum(["reasons", "survey", "writing"]), guidance: z.string().max(6000), by: z.string().trim().max(40) }),
  z.object({ action: z.literal("run"), task: z.enum(["reasons", "survey", "writing"]), scope: z.enum(["calibration", "rest"]) }),
]);

const BATCH = 6; // answers coded in parallel per request; the page calls again until none are left

/**
 * The second rater and the AI: choose a colleague or the AI as the second rater; save the AI's guidance (a new version:
 * the AI's codes with older guidance no longer count for agreement); run the AI on the calibration set (every answer
 * without a code from the current guidance) or, once the gate is open, on the answers nobody has coded.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, "Requests from other sites are not allowed.");
  if (!adminFromRequest(req)) return fail(401, "Sign in to the admin panel first.");
  const r = await limit("admin:coding-ai", 120, 60);
  if (!r.ok) return fail(429, "Too many requests in a short time.");
  const body = Body.safeParse(await readBody(req, 12_000));
  if (!body.success) return fail(400, "Bad request.");
  const b = body.data;
  const task = taskOf(b.task)!;
  const v = await viewOfTask(task);

  if (b.action === "second") {
    await saveConfig(task.id, { ...v.cfg, second: b.second });
    record({ t: "admin_coding_second", sid: "admin", task: task.id, second: b.second });
    return ok({ saved: true });
  }
  if (b.action === "guidance") {
    const guidance = b.guidance.trim();
    await saveConfig(task.id, { ...v.cfg, guidance, guidanceAt: new Date().toISOString(), guidanceBy: coderKey(b.by) });
    record({ t: "admin_coding_guidance", sid: "admin", task: task.id, version: promptVersion(guidance), guidance });
    return ok({ saved: true, version: promptVersion(guidance) });
  }

  if (!aiAvailable()) return fail(503, "No model key on this server (demo mode): the AI rater needs OPENROUTER_API_KEY.");
  if (v.cfg.second !== "ai") return fail(409, "Choose the AI as second rater first.");
  const g = gate(task, v.units, v.cfg);
  if (b.scope === "rest" && !g.open) return fail(409, `Not yet: ${g.why}`);
  const todo = b.scope === "calibration" ? v.units.filter((u) => u.cal && !u.ai) : v.units.filter((u) => !u.cal && !u.human.length && !u.ai);
  const batch = todo.slice(0, BATCH);
  const results = await Promise.allSettled(batch.map((u) => aiCode(task, u, v.cfg)));
  const done = results.flatMap((x, i) => (x.status === "fulfilled" ? [{ unit: batch[i]!.id, ...x.value }] : []));
  const errors = results.flatMap((x) => (x.status === "rejected" ? [String(x.reason instanceof Error ? x.reason.message : x.reason).slice(0, 200)] : []));
  await saveAiCodes(task.id, done);
  record({
    t: "admin_coding_ai",
    sid: "admin",
    task: task.id,
    scope: b.scope,
    model: coderModel(),
    version: promptVersion(v.cfg.guidance),
    coded: done.length,
    errors,
    llm: done.map((d) => ({ role: "coder", model: coderModel(), ms: d.ms, usage: d.usage })),
  });
  // nothing coded and every call failed: stop the page's loop rather than calling again and again
  if (!done.length && errors.length) return fail(502, `The AI failed: ${errors[0]}`);
  return ok({ coded: done.length, left: todo.length - done.length, errors });
}
