import type { PGlite } from "@electric-sql/pglite";
import { expect, test } from "vitest";
import { COPY_TABLES, makeCopy, rowsIn, SETTINGS_COLUMNS } from "@/lib/backup";
import { restoreSql } from "../scripts/restore-copy.mjs";
import { as, freshDb, NATE, one, rows } from "./db";

// Stands in for the Supabase client: same calls, answered by the test database as the signed-in person.
const client = (db: PGlite, max = 1000) => ({ from: (t: string) => {
  const order: string[] = []; let cols = "*";
  const q = {
    select: (c: string) => { cols = c; return q; }, order: (c: string) => { order.push(c); return q; },
    range: (a: number, b: number) => as(db, NATE, async () => ({
      data: (await rows<{ j: Record<string, unknown> }>(db, `select to_jsonb(x) j from (select ${cols} from public.${t} order by ${order.join(",")} limit ${Math.min(b - a + 1, max)} offset ${a}) x`)).map((r) => r.j),
      count: (await one<{ n: number }>(db, `select count(*)::int n from public.${t}`)).n, error: null,
    })),
  };
  return q;
} });

async function household(db: PGlite) {
  await db.exec(`
    insert into public.pf_households (id, name) values ('10000000-0000-4000-8000-000000000001', 'The Examples');
    insert into public.pf_partners (id, first_name, last_name, tags, aliases, details, household_id)
      values ('20000000-0000-4000-8000-000000000001', 'Pat', 'O''Example $copy$', '{friend,"two words"}', '{Patty}', '{"kids": ["A", "B"]}', '10000000-0000-4000-8000-000000000001');
    insert into public.pf_pledges (partner_id, amount_cents) values ('20000000-0000-4000-8000-000000000001', 5000);
    insert into public.pf_gifts (partner_id, gift_date, amount_cents) select '20000000-0000-4000-8000-000000000001', date '2020-01-01' + n, 100 + n from generate_series(1, 1500) n;
    insert into public.pf_transactions (tx_date, amount_cents, description, source, import_key, created_by) values ('2026-06-03', -4210, 'GROCER ONE', 'csv', 'k1', '${NATE}');
    insert into public.pf_transactions (tx_date, amount_cents, description, source, split_of) select '2026-06-03', -2105, 'GROCER ONE', 'manual', id from public.pf_transactions, generate_series(1, 2) where import_key = 'k1';`);
}
const everything = async (db: PGlite) => Object.fromEntries(await Promise.all(Object.entries(COPY_TABLES).map(async ([t, k]) =>
  [t, (await rows<{ j: Record<string, unknown> }>(db, `select to_jsonb(x) - 'created_by' j from (select ${t === "pf_settings" ? SETTINGS_COLUMNS.join(",") : "*"} from public.${t}) x order by ${k.map((c) => `x.${c}`).join(",")}`)).map((r) => r.j)])));

test("no table is left out of the copy", async () => {
  const db = await freshDb();
  const real = await rows<{ t: string; k: string[] }>(db, `select c.relname::text t, (select array_agg(a.attname::text order by array_position(i.indkey::int2[], a.attnum)) from pg_index i join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey) where i.indrelid = c.oid and i.indisprimary) k
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'pf\\_%' and c.relname <> 'pf_copy_status'`);
  expect(Object.fromEntries(real.map((r) => [r.t, r.k]))).toEqual(COPY_TABLES);
});

test("a copy fills a new project exactly, and only an empty one", async () => {
  const db = await freshDb(); await household(db);
  const copy = JSON.parse(JSON.stringify(await makeCopy(client(db))));
  expect(copy.tables.pf_gifts).toHaveLength(1500); // more than one page
  expect(rowsIn(copy)).toBeGreaterThan(1500);
  expect(JSON.stringify(copy)).not.toContain("ingest_token");
  const fresh = await freshDb();
  const parts = restoreSql(copy, { newProject: true });
  for (const p of parts) await fresh.exec(p);
  expect(await everything(fresh)).toEqual(await everything(db));
  await expect(fresh.exec(parts[0])).rejects.toThrow(/already has data/);
});

test("putting back what's missing never changes what's still there", async () => {
  const db = await freshDb(); await household(db);
  const copy = JSON.parse(JSON.stringify(await makeCopy(client(db))));
  await db.exec("delete from public.pf_gifts where amount_cents < 600; update public.pf_partners set first_name = 'Patricia';");
  const parts = restoreSql(copy);
  for (const p of [...parts, ...parts]) await db.exec(p); // twice is harmless
  expect((await one<{ n: number }>(db, "select count(*)::int n from public.pf_gifts")).n).toBe(1500);
  expect((await one<{ n: string }>(db, "select first_name n from public.pf_partners")).n).toBe("Patricia");
});

test("a copy that would miss rows is refused", async () => {
  const db = await freshDb(); await household(db);
  const short = client(db);
  const lossy = { from: (t: string) => { const q = short.from(t); const range = q.range; q.range = async (a, b) => { const r = await range(a, b); return t === "pf_gifts" && a >= 1000 ? { ...r, data: [] } : r; }; return q; } };
  await expect(makeCopy(lossy)).rejects.toThrow(/try again/);
  await expect(makeCopy(client(db, 200))).resolves.toBeTruthy(); // smaller pages than asked for are fine
});
