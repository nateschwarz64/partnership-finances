import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, test } from "vitest";
import { SETTINGS_COLUMNS } from "@/lib/backup";
import { describe as nameIt } from "@/lib/removed";
import { as, freshDb, NATE, one, rows, STRANGER } from "./db";

// Taking things out and putting them back, the way the app does it.
let db: PGlite, food: string, cat: string;
const line = (key: string, date = "2026-06-03", cents = -4210) => ({ key, account: "nobody", date, amount_cents: cents, description: "GROCER ONE" });
const bring = (list: unknown[]) => as(db, NATE, async () => (await one<{ r: Record<string, number> }>(db, "select public.pf_import_rows('csv', $1::jsonb) r", [JSON.stringify(list)])).r);
const remove = (table: string, id: string, who: string | null = NATE) => as(db, who, () => rows(db, `delete from public.${table} where id = $1`, [id]));
const batches = async () => (await rows<{ batch: string; n: number }>(db, "select batch, count(*)::int n from public.pf_removed where put_back_at is null group by batch"));
const putBack = (batch: string, who: string | null = NATE) => as(db, who, () => rows(db, "select public.pf_put_back($1)", [batch]));
const tx = () => rows<Record<string, unknown> & { id: string }>(db, "select to_jsonb(t) - 'updated_at' j, id from public.pf_transactions t order by split_of nulls first, id");
const spent = async () => (await one<{ s: number }>(db, "select coalesce(sum(spent_cents), 0)::int s from public.pf_v_fund_months")).s;

beforeEach(async () => {
  db = await freshDb();
  food = (await one<{ id: string }>(db, "select id from public.pf_funds where slug = 'food'")).id;
  cat = (await one<{ id: string }>(db, "insert into public.pf_categories (fund_id, name) values ($1, 'Test') returning id", [food])).id;
});

describe("a removed purchase", () => {
  test("stays out of the next bank download, and comes back exactly as it was", async () => {
    await bring([line("card|2026-06-03|-42.10|GROCER ONE#1")]);
    const [t] = await tx();
    await as(db, NATE, () => rows(db, "select public.pf_sort(array[$1::uuid], $2, $3)", [t.id, food, cat]));
    await db.query("update public.pf_transactions set note = 'party', flagged_at = now() where id = $1", [t.id]);
    const before = await tx();
    await remove("pf_transactions", t.id);
    expect(await spent()).toBe(0);
    expect(await bring([line("card|2026-06-03|-42.10|GROCER ONE#1")])).toMatchObject({ added: 0, skipped: 0, removed: 1 });
    // The same line under the bank's other name for the file is still the same line.
    expect(await bring([line("checking|2026-06-03|-42.10|GROCER  ONE#1")])).toMatchObject({ added: 0, removed: 1 });
    await putBack((await batches())[0].batch);
    expect(await tx()).toEqual(before);
    expect(await spent()).toBe(4210);
    expect(await bring([line("card|2026-06-03|-42.10|GROCER ONE#1")])).toMatchObject({ added: 0, skipped: 1, removed: 0 });
  });
  test("takes its split parts, receipt and gift link with it, and brings them all back", async () => {
    await bring([line("k1")]);
    const [t] = await tx();
    await as(db, NATE, () => rows(db, "select public.pf_split($1, $2::jsonb)", [t.id, JSON.stringify([{ fund: food, category: cat, amount_cents: -4000 }, { fund: food, category: cat, amount_cents: -210 }])]));
    await db.query("insert into public.pf_receipts (path, tx_id) values ('a.jpg', $1), ('other.jpg', null)", [t.id]);
    await db.query("insert into public.pf_fund_gifts (fund_id, giver, amount_cents, tx_id) values ($1, 'Pat', 100, $2)", [food, t.id]);
    const before = await tx();
    await remove("pf_transactions", t.id);
    expect(await tx()).toEqual([]);
    const [b] = await batches();
    expect(b.n).toBe(3);
    await putBack(b.batch);
    expect(await tx()).toEqual(before);
    expect(await rows(db, "select path, tx_id from public.pf_receipts order by path")).toEqual([{ path: "a.jpg", tx_id: t.id }, { path: "other.jpg", tx_id: null }]);
    expect((await one<{ tx_id: string }>(db, "select tx_id from public.pf_fund_gifts")).tx_id).toBe(t.id);
  });
  test("splitting again or undoing a split isn't a removal", async () => {
    await bring([line("k1")]);
    const [t] = await tx();
    const parts = JSON.stringify([{ fund: food, category: cat, amount_cents: -4000 }, { fund: food, category: cat, amount_cents: -210 }]);
    for (let i = 0; i < 2; i++) await as(db, NATE, () => rows(db, "select public.pf_split($1, $2::jsonb)", [t.id, parts]));
    await as(db, NATE, () => rows(db, "select public.pf_unsplit($1)", [t.id]));
    expect(await batches()).toEqual([]);
  });
});

test("a war comes back with its stores, and each removal is its own", async () => {
  await db.exec("delete from public.pf_wars; delete from public.pf_removed;");
  await db.exec("insert into public.pf_wars (id, name) values ('10000000-0000-4000-8000-000000000001', 'Pizza'); insert into public.pf_war_contenders (war_id, label, match) select '10000000-0000-4000-8000-000000000001', n, n from unnest(array['a', 'b']) n; insert into public.pf_reminders (id, title, due_on) values ('20000000-0000-4000-8000-000000000001', 'Renew', '2026-07-01');");
  await remove("pf_wars", "10000000-0000-4000-8000-000000000001");
  await remove("pf_reminders", "20000000-0000-4000-8000-000000000001");
  const b = await batches();
  expect(b.map((x) => x.n).sort()).toEqual([1, 3]);
  await putBack(b.find((x) => x.n === 3)!.batch);
  expect(await rows(db, "select label from public.pf_war_contenders order by label")).toEqual([{ label: "a" }, { label: "b" }]);
  expect(await rows(db, "select 1 from public.pf_reminders")).toEqual([]);
  await expect(putBack(b.find((x) => x.n === 3)!.batch)).rejects.toThrow(/already put back/);
});

test("putting something back says plainly why it can't", async () => {
  await db.exec("insert into public.pf_partners (id, first_name) values ('30000000-0000-4000-8000-000000000001', 'Pat'); insert into public.pf_partner_notes (id, partner_id, note) values ('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'hi');");
  await remove("pf_partner_notes", "40000000-0000-4000-8000-000000000001");
  const [note] = await batches();
  await remove("pf_partners", "30000000-0000-4000-8000-000000000001");
  await expect(putBack(note.batch)).rejects.toThrow(/Put that back first/);
  await putBack((await batches()).find((b) => b.batch !== note.batch)!.batch);
  await putBack(note.batch);
  expect(await rows(db, "select note from public.pf_partner_notes")).toEqual([{ note: "hi" }]);
});

test("only the household can see or put back removed things, and nobody can edit the record", async () => {
  await db.exec("insert into public.pf_partners (id, first_name) values ('30000000-0000-4000-8000-000000000001', 'Pat');");
  await remove("pf_partners", "30000000-0000-4000-8000-000000000001");
  const [b] = await batches();
  expect(await as(db, STRANGER, () => rows(db, "select 1 from public.pf_removed"))).toEqual([]);
  await expect(putBack(b.batch, STRANGER)).rejects.toThrow(/Not allowed/);
  await expect(putBack(b.batch, null)).rejects.toThrow(/permission denied/);
  await expect(as(db, NATE, () => rows(db, "delete from public.pf_removed"))).rejects.toThrow(/permission denied/);
  expect((await one<{ removed_by: string }>(db, "select removed_by from public.pf_removed")).removed_by).toBe(NATE);
});

test("the app can read every setting it needs, and not the importer's secret", async () => {
  const open = await rows<{ c: string }>(db, "select attname::text c from pg_attribute where attrelid = 'public.pf_settings'::regclass and attnum > 0 and not attisdropped and has_column_privilege('authenticated', attrelid, attnum, 'select') order by 1");
  expect(open.map((r) => r.c)).toEqual([...SETTINGS_COLUMNS].sort());
  await as(db, NATE, () => rows(db, "update public.pf_settings set support_tax_pct = 12, support_fee_pct = 9 where id = 1"));
  expect(await one(db, "select support_tax_pct::int t, support_fee_pct::int f from public.pf_settings")).toEqual({ t: 12, f: 9 });
});

test("every kind of removed thing has a name in the list", async () => {
  const tables = await rows<{ t: string }>(db, "select c.relname::text t from pg_trigger g join pg_class c on c.oid = g.tgrelid where g.tgname = 'pf_remember_removed'");
  expect(tables.length).toBeGreaterThan(10);
  for (const { t } of tables) expect(nameIt({ batch: "", seq: 1, table_name: t, data: {}, removed_at: "" }).title, t).not.toBe("Something removed");
});
