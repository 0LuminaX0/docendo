// Research data export.
//   pnpm events export              all events → data/export-<time>/ (JSONL + CSV tables)
//   pnpm events export --from f.jsonl   use a local events file instead of Upstash
//   pnpm events summary             a quick overview in the terminal
//   pnpm events audit [--llm]       did Kai show anyone something it wasn't taught? (scripts/audit.ts)
// Reads Upstash Redis when UPSTASH_REDIS_REST_URL/TOKEN are set (.env), otherwise .data/events.jsonl.
// The output contains what learners wrote: keep it out of git (data/ is ignored) and share it carefully.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Redis } from "@upstash/redis";

import { markHidden, mean, tables, toCsv, type Ev } from "../lib/analytics";

const EVENTS_KEY = "docendo:events:v1";
const HIDDEN_KEY = "docendo:hidden:v1"; // sessions the team hid from the results (lib/server/admindata.ts)

// .env, and .env.local (what `vercel env pull .env.local` writes)
for (const f of [".env", ".env.local"]) {
  try {
    process.loadEnvFile?.(f);
  } catch {
    // file missing: use the environment as is
  }
}

async function load(from?: string): Promise<Ev[]> {
  const parse = (lines: string[]) => {
    const all = lines.filter((l) => l.trim()).map((l) => JSON.parse(l) as Ev);
    const ok = all.filter((e) => typeof e.t === "string" && typeof e.sid === "string" && typeof e.at === "string");
    if (ok.length < all.length) console.warn(`skipped ${all.length - ok.length} malformed events`);
    return ok;
  };
  if (from) return parse(readFileSync(from, "utf8").split("\n"));
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    const redis = new Redis({ url, token, automaticDeserialization: false });
    const n = await redis.llen(EVENTS_KEY);
    const out: string[] = [];
    for (let i = 0; i < n; i += 1000) out.push(...((await redis.lrange(EVENTS_KEY, i, Math.min(n, i + 1000) - 1)) as string[]));
    console.log(`read ${out.length} events from Upstash`);
    return parse(out);
  }
  const local = join(".data", "events.jsonl");
  if (!existsSync(local)) throw new Error("No events: set UPSTASH_REDIS_REST_URL/TOKEN in .env, or run the app locally first.");
  console.log(`read events from ${local}`);
  return parse(readFileSync(local, "utf8").split("\n"));
}

/** The sessions hidden from the results, by sid (Upstash, else .data/hidden.json; none with --from). */
async function loadHidden(from?: string): Promise<Record<string, { note?: string; at?: string }>> {
  if (from) return {};
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  const parse = (v: unknown) => {
    try {
      return (typeof v === "string" ? JSON.parse(v) : v) as { note?: string; at?: string };
    } catch {
      return {};
    }
  };
  if (url && token) {
    const raw = (await new Redis({ url, token, automaticDeserialization: false }).hgetall(HIDDEN_KEY)) as unknown;
    const pairs: [string, unknown][] = Array.isArray(raw) ? raw.flatMap((k, i) => (i % 2 === 0 ? [[String(k), raw[i + 1]] as [string, unknown]] : [])) : Object.entries((raw ?? {}) as Record<string, unknown>);
    return Object.fromEntries(pairs.map(([k, v]) => [k, parse(v)]));
  }
  const local = join(".data", "hidden.json");
  return existsSync(local) ? (JSON.parse(readFileSync(local, "utf8")) as Record<string, { note?: string; at?: string }>) : {};
}

// ---------- commands ----------

const [cmd = "summary", ...rest] = process.argv.slice(2);
const from = rest.includes("--from") ? rest[rest.indexOf("--from") + 1] : undefined;
const events = await load(from);
const raw = tables(events);
const t = { ...raw, sessions: markHidden(raw.sessions, await loadHidden(from)) }; // every session stays, marked

if (cmd === "export") {
  const dir = join("data", `export-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "events.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  for (const [name, rows] of Object.entries(t)) writeFileSync(join(dir, `${name}.csv`), toCsv(rows));
  console.log(`wrote ${dir}: events.jsonl (${events.length}), ${Object.entries(t).map(([n, r]) => `${n}.csv (${r.length})`).join(", ")}`);
} else if (cmd === "audit") {
  const { audit } = await import("./audit");
  await audit(events, { llm: rest.includes("--llm") });
} else {
  const done = t.sessions.filter((s) => s.testScore !== null);
  console.log(`${events.length} events, ${t.sessions.length} sessions, ${done.length} finished the test`);
  console.log(`mean turns ${mean(t.sessions.map((s) => Number(s.turns)))}, mean test score ${mean(done.map((s) => Number(s.testScore)))}, Kai unhappy in ${mean(t.sessions.filter((s) => Number(s.turns) > 0).map((s) => Number(s.kaiUnhappyShare) * 100))}% of turns`);
  console.log(`mean minutes: watch ${mean(t.sessions.filter((s) => s.minWatch !== null).map((s) => Number(s.minWatch)))}, teach ${mean(t.sessions.filter((s) => s.minTeach !== null).map((s) => Number(s.minTeach)))}, practice ${mean(t.sessions.filter((s) => s.minPractice !== null).map((s) => Number(s.minPractice)))}, test ${mean(t.sessions.filter((s) => s.minTest !== null).map((s) => Number(s.minTest)))}`);
}
