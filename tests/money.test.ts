import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, test } from "vitest";
import { parseBankCsv } from "@/lib/bank";
import { as, freshDb, NATE, one, rows, STRANGER } from "./db";

// The money rules, run against the real database functions with made-up purchases.
let db: PGlite, food: string, fun: string, groceries: string, games: string;
const HEAD = "Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n";
type Result = { added: number; skipped: number; matched: number; held: number };
const bring = (list: unknown[], source = "csv") => as(db, NATE, async () => (await one<{ r: Result }>(db, "select public.pf_import_rows($1, $2::jsonb) r", [source, JSON.stringify(list)])).r);
const bringCsv = (lines: string) => bring(parseBankCsv(HEAD + lines).rows);
const spent = async (slug: string, month = "2026-06-01") => (await one<{ s: number }>(db, "select spent_cents s from public.pf_v_fund_months where slug = $1 and month = $2", [slug, month]))?.s;
const sort = (ids: string[], f: string, c: string) => as(db, NATE, () => rows(db, "select public.pf_sort($1::uuid[], $2, $3)", [ids, f, c]));
const all = () => rows<{ id: string; amount_cents: number; status: string; split_of: string | null; import_key: string | null }>(db, "select * from public.pf_transactions order by tx_date, amount_cents");

beforeEach(async () => {
  db = await freshDb();
  const fund = async (slug: string) => (await one<{ id: string }>(db, "select id from public.pf_funds where slug = $1", [slug])).id;
  food = await fund("food"); fun = await fund("fun");
  const cat = async (f: string, n: string) => (await one<{ id: string }>(db, "insert into public.pf_categories (fund_id, name) values ($1, $2) returning id", [f, n])).id;
  groceries = await cat(food, "Test groceries"); games = await cat(fun, "Test games");
});

describe("bringing in purchases", () => {
  const twoLines = "06/03/2026,06/04/2026,GROCER ONE,Food,Sale,-42.10,\n06/09/2026,06/10/2026,TOY SHOP,Fun,Sale,-15.00,\n";
  test("the same file twice adds nothing the second time", async () => {
    expect(await bringCsv(twoLines)).toMatchObject({ added: 2, skipped: 0 });
    expect(await bringCsv(twoLines)).toMatchObject({ added: 0, skipped: 2 });
    expect((await all()).length).toBe(2);
  });
  test("two real purchases of the same thing on one day both stay", async () => {
    const coffees = "06/03/2026,06/04/2026,COFFEE BAR,Food,Sale,-4.50,\n".repeat(2);
    expect(await bringCsv(coffees)).toMatchObject({ added: 2, held: 0 });
    expect(await bringCsv(coffees)).toMatchObject({ added: 0, skipped: 2 });
  });
  test("an alert email and the bank line for it are one purchase", async () => {
    await bring([{ key: "alert-1", account: "nobody", date: "2026-06-02", amount_cents: -4210, description: "GROCER ONE" }], "alert");
    expect(await bringCsv("06/03/2026,06/04/2026,GROCER ONE,Food,Sale,-42.10,\n")).toMatchObject({ added: 0, matched: 1 });
    expect((await all()).length).toBe(1);
  });
  test("a look-alike a few days later is held, and isn't counted until it's checked", async () => {
    await bringCsv("06/03/2026,06/04/2026,GROCER ONE,Food,Sale,-42.10,\n");
    await sort([(await all())[0].id], food, groceries);
    expect(await bringCsv("06/05/2026,06/06/2026,GROCER ONE,Food,Sale,-42.10,\n")).toMatchObject({ added: 1, held: 1 });
    expect(await spent("food")).toBe(4210);
  });
});

describe("fund totals", () => {
  test("a fund's month is its purchases less its refunds", async () => {
    await bringCsv("06/03/2026,06/04/2026,GROCER ONE,Food,Sale,-42.10,\n06/12/2026,06/13/2026,GROCER ONE,Food,Return,10.00,\n07/01/2026,07/02/2026,GROCER ONE,Food,Sale,-5.00,\n");
    await sort((await all()).map((t) => t.id), food, groceries);
    expect(await spent("food")).toBe(3210);
    expect(await spent("food", "2026-07-01")).toBe(500);
  });
  test("a split counts each part once, and never the whole purchase too", async () => {
    await bringCsv("06/03/2026,06/04/2026,BIG STORE,Shopping,Sale,-100.00,\n");
    const [t] = await all();
    const split = (a: number, b: number) => as(db, NATE, () => rows(db, "select public.pf_split($1, $2::jsonb)", [t.id, JSON.stringify([{ fund: food, category: groceries, amount_cents: a }, { fund: fun, category: games, amount_cents: b }])]));
    await expect(split(-6000, -3000)).rejects.toThrow(/add up/);
    await split(-6000, -4000);
    expect([await spent("food"), await spent("fun")]).toEqual([6000, 4000]);
    await split(-5000, -5000); // splitting again replaces the parts
    expect([await spent("food"), await spent("fun")]).toEqual([5000, 5000]);
    await as(db, NATE, () => rows(db, "select public.pf_unsplit($1)", [t.id]));
    expect((await all()).map((x) => [x.amount_cents, x.status])).toEqual([[-10000, "to_sort"]]);
  });
  test("moving money between funds changes neither the total nor another month", async () => {
    const budgets = async (m: string) => (await rows<{ slug: string; b: number }>(db, "select slug, budget_cents b from public.pf_v_fund_months where month = $1", [m]));
    const month = (await one<{ m: string }>(db, "select date_trunc('month', public.today_mt())::date::text m")).m;
    await db.query("update public.pf_funds set monthly_budget_cents = 50000 where id = any($1::uuid[])", [[food, fun]]);
    const total = (x: { b: number }[]) => x.reduce((s, r) => s + r.b, 0), before = await budgets(month);
    await as(db, NATE, () => rows(db, "select public.pf_move_money($1::date, 'cover', $2::jsonb)", [month, JSON.stringify([{ from: fun, to: food, amount_cents: 2500 }])]));
    const after = await budgets(month);
    expect(total(after)).toBe(total(before));
    expect(after.find((x) => x.slug === "food")!.b).toBe(52500);
  });
});

test("taxes: worked out by hand for one made-up year", async () => {
  await db.query("update public.pf_settings set tax_children = 1, tax_self_employment = false where id = 1");
  await db.query("insert into public.pf_income_sources (name, kind, monthly_gross_cents) values ('Pay', 'salary', 500000), ('Housing', 'housing_allowance', 100000)");
  const t = (await one<{ t: Record<string, number> }>(db, "select public.pf_tax_estimate(2026) t")).t;
  // 60,000 pay - 32,200 deduction = 27,800. 10% of 24,800 + 12% of 3,000 = 2,840, less one 2,200 credit = 640. Colorado 4.4% = 1,223.20.
  expect(t).toMatchObject({ pay_cents: 6000000, housing_cents: 1200000, taxable_cents: 2780000, federal_before_credit_cents: 284000, federal_cents: 64000, state_cents: 122320, total_cents: 186320 });
  // Self-employment tax: 15.3% of 92.35% of all 72,000 (housing too) = 10,173.28. Half of it comes off: taxed on 22,713.36.
  // 10% = 2,271.34, less the 2,200 credit = 71.34, plus the 10,173.28 = 10,244.62 federal. Colorado 4.4% = 999.39.
  await db.query("update public.pf_settings set tax_self_employment = true where id = 1");
  const se = (await one<{ t: Record<string, number> }>(db, "select public.pf_tax_estimate(2026) t")).t;
  expect(se).toMatchObject({ self_employment_cents: 1017328, taxable_cents: 2271336, federal_cents: 1024462, state_cents: 99939 });
});

test("an AIMS statement brought in twice adds its gifts once, and AIMS's own money isn't a partner's", async () => {
  await db.query("insert into public.pf_partners (first_name, last_name) values ('AIMS', ''), ('Pat', 'Example')");
  const st = { pay_date: "2026-06-30", gross_cents: 15000, from_aims_cents: 50000, net_pay_cents: 60000 };
  const gifts = [{ key: "g1", date: "2026-06-05", first: "Pat", last: "Example", amount_cents: 10000 }, { key: "g2", date: "2026-06-06", first: "New", last: "Person", amount_cents: 5000, new_partner: true }];
  const go = () => as(db, NATE, async () => (await one<{ r: Record<string, number> }>(db, "select public.pf_import_aims($1::jsonb, $2::jsonb) r", [JSON.stringify(st), JSON.stringify(gifts)])).r);
  expect(await go()).toMatchObject({ added: 2, created: 1 });
  expect(await go()).toMatchObject({ added: 0, skipped: 2, created: 0 });
  const by = await rows<{ n: string; c: number }>(db, "select p.first_name n, sum(g.amount_cents)::int c from public.pf_gifts g join public.pf_partners p on p.id = g.partner_id group by 1 order by 1");
  expect(by).toEqual([{ n: "AIMS", c: 50000 }, { n: "New", c: 5000 }, { n: "Pat", c: 10000 }]);
});

test("only the household can see or change anything", async () => {
  await db.query("insert into public.pf_partners (first_name) values ('Pat')");
  const tables = (await rows<{ t: string }>(db, "select relname t from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v') and relname like 'pf\\_%' order by 1")).map((r) => r.t);
  expect(tables.length).toBeGreaterThan(30);
  for (const who of [STRANGER, null]) for (const t of tables) {
    // Either refused outright or an empty list; never a row.
    const n = await as(db, who, () => rows(db, `select 1 from public.${t}`).then((r) => r.length, () => 0));
    expect(n, `${who ? "a stranger" : "someone signed out"} reading ${t}`).toBe(0);
  }
  await expect(as(db, STRANGER, () => rows(db, "insert into public.pf_partners (first_name) values ('Sneaky')"))).rejects.toThrow(/row-level security/);
  await expect(as(db, STRANGER, () => rows(db, "select public.pf_import_rows('csv', '[]'::jsonb)"))).rejects.toThrow(/Not allowed/);
  expect(await as(db, NATE, () => rows(db, "select 1 from public.pf_partners"))).toHaveLength(1);
});
