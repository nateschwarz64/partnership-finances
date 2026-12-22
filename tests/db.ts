import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

// A throwaway Postgres inside the test run, built from our own migrations. Made-up data only; it never talks to Supabase.
export const NATE = "00000000-0000-4000-8000-000000000001";
export const STRANGER = "00000000-0000-4000-8000-000000000002";

// Running every migration takes a couple of seconds, so each test file does it once and copies the result.
let template: Promise<PGlite> | null = null;
export async function freshDb() { return (await (template ??= build())).clone() as Promise<PGlite>; }

async function build() {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(readFileSync("tests/stubs.sql", "utf8"));
  for (const f of readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort()) {
    // Each file gets a clean start, as it does in Supabase (some make temporary helpers with the same names).
    try { await db.exec(`discard temp;\n${readFileSync(`supabase/migrations/${f}`, "utf8")}`); }
    catch (e) { throw new Error(`${f}: ${(e as Error).message}`); }
  }
  await db.exec(`insert into auth.users values ('${NATE}', 'nate@example.com'), ('${STRANGER}', 'stranger@example.com'); insert into public.profiles values ('${NATE}', 'nate@example.com');`);
  return db;
}

// Do something the way the app does it: signed in as this person, with the row locks on.
export async function as<T>(db: PGlite, who: string | null, fn: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('test.uid', '${who ?? ""}', false); set role ${who ? "authenticated" : "anon"};`);
  try { return await fn(); } finally { await db.exec("reset role; select set_config('test.uid', '', false);"); }
}
export const rows = async <T = Record<string, unknown>>(db: PGlite, sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
export const one = async <T = Record<string, unknown>>(db: PGlite, sql: string, args: unknown[] = []) => (await rows<T>(db, sql, args))[0];
