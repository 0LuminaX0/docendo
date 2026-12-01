import type { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest } from "@/lib/server/admin";
import { fail, ok, readBody, sameOrigin } from "@/lib/server/http";
import { limit } from "@/lib/server/limit";
import { record } from "@/lib/server/events";
import { hiddenPid, loadEvents, setHidden } from "@/lib/server/admindata";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  sid: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  hidden: z.boolean(),
  note: z.string().max(300).optional(),
});

/** Hide a session from the results (dashboard, statistics, Feedback) or bring it back; its data stays as it is. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, "Requests from other sites are not allowed.");
  if (!adminFromRequest(req)) return fail(401, "Sign in to the admin panel first.");
  const r = await limit("admin:hide", 60, 60);
  if (!r.ok) return fail(429, "Too many changes in a short time.");
  const body = Body.safeParse(await readBody(req, 4_000));
  if (!body.success) return fail(400, "Bad request.");
  const { sid, hidden, note } = body.data;
  // the person behind it (a participant's first session), so the run stops counting when a code for everyone balances
  // its conditions (lib/server/participants.ts: activeCounts)
  const pid = hidden ? hiddenPid(await loadEvents(), sid) : undefined;
  await setHidden(sid, hidden, note ?? "", pid);
  record({ t: "admin_session_hidden", sid: "admin", session: sid, hidden, note: hidden ? (note ?? "").trim().slice(0, 300) : "" });
  return ok({ hidden });
}
