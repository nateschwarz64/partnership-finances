import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, test } from "vitest";
import { nextSteps, stepOrder, workOutIdeal } from "@/lib/ideal";
import type { Fund } from "@/lib/types";
import { as, freshDb, NATE, one, rows, STRANGER } from "./db";

// Working budget vs ideal budget, with made-up funds and amounts.
const fund = (slug: string, working: number, ideal: number | null, extra: Partial<Fund> = {}) =>
  ({ id: slug, slug, name: slug, kind: "spending", monthly_budget_cents: working, ideal_cents: ideal, ideal_rank: null, sort: 1, archived_at: null, ...extra }) as Fund;

describe("working toward the ideal", () => {
  const funds = [fund("food", 1000_00, 1200_00, { sort: 1 }), fund("fun", 100_00, 250_00, { sort: 2 }), fund("house", 2000_00, null, { sort: 3 }),
    fund("subs", 80_00, null, { sort: 4 }), fund("taxes", 300_00, null, { sort: 5 }), fund("baby", 0, 500_00, { kind: "held" })];
  test("totals, gap and how far along we are", () => {
    const p = workOutIdeal(funds, 400_00);
    expect(p.working).toBe(3480_00);
    expect(p.ideal).toBe(3930_00); // 1200 + 250 + 2000 + 80 + 400 (taxes on the bigger pay)
    expect(p.idealBeforeTaxes).toBe(3530_00);
    expect(p.gap).toBe(450_00); // taxes rise 100 with the pay
    expect(p.pct).toBe(89);
    expect(p.rows.map((r) => r.fund.slug)).not.toContain("baby");
  });
  test("taxes never look lower than they are now", () => {
    expect(workOutIdeal(funds, null).rows.find((r) => r.fund.slug === "taxes")!.ideal).toBe(300_00);
    expect(workOutIdeal(funds, 100_00).rows.find((r) => r.fund.slug === "taxes")!.ideal).toBe(300_00);
  });
  test("steps go down the order and never spend more than the room", () => {
    const p = workOutIdeal(funds, 400_00);
    expect(stepOrder(p.rows).map((r) => r.fund.slug)).toEqual(["food", "fun"]); // taxes and subscriptions follow other things
    expect(nextSteps(p.rows, 0)).toEqual([]);
    expect(nextSteps(p.rows, 150_00).map((s) => [s.row.fund.slug, s.to])).toEqual([["food", 1150_00]]);
    expect(nextSteps(p.rows, 263_99).map((s) => [s.row.fund.slug, s.by])).toEqual([["food", 200_00], ["fun", 60_00]]);
    const ranked = workOutIdeal(funds.map((f) => (f.slug === "fun" ? { ...f, ideal_rank: 1 } : f)), 400_00);
    expect(nextSteps(ranked.rows, 200_00).map((s) => [s.row.fund.slug, s.by])).toEqual([["fun", 150_00], ["food", 50_00]]);
  });
});

describe("changing a working amount", () => {
  let db: PGlite, food: string, month: string, next: string, later: string;
  const budget = async (m: string) => (await one<{ b: number }>(db, "select public.pf_budget_for($1, $2) b", [m, food])).b;
  const setWorking = (cents: number, from: string, who = NATE) => as(db, who, () => db.query("select public.pf_set_working_budget($1, $2, $3)", [food, cents, from]));
  beforeEach(async () => {
    db = await freshDb();
    food = (await one<{ id: string }>(db, "select id from public.pf_funds where slug = 'food'")).id;
    await db.query("update public.pf_funds set monthly_budget_cents = 50000, created_at = now() - interval '3 months' where id = $1", [food]);
    month = (await one<{ m: string }>(db, "select to_char(date_trunc('month', public.today_mt()), 'YYYY-MM-DD') m")).m;
    next = (await one<{ m: string }>(db, "select to_char(date_trunc('month', public.today_mt()) + interval '1 month', 'YYYY-MM-DD') m")).m;
    later = (await one<{ m: string }>(db, "select to_char(date_trunc('month', public.today_mt()) + interval '2 months', 'YYYY-MM-DD') m")).m;
  });
  test("earlier months keep their amount; the step and later months get the new one", async () => {
    // A top-up already made for a later month isn't lost.
    await db.query("insert into public.pf_budget_months values ($1, $2,  52000)", [later, food]);
    await setWorking(600_00, next);
    expect(await budget(month)).toBe(500_00);
    expect(await budget(next)).toBe(600_00);
    expect(await budget(later)).toBe(620_00);
    const steps = await rows<{ old_cents: number; new_cents: number }>(db, "select old_cents, new_cents from public.pf_budget_steps");
    expect(steps).toEqual([{ old_cents: 500_00, new_cents: 600_00 }]);
  });
  test("a step can be undone, the latest one first", async () => {
    await setWorking(600_00, next);
    await setWorking(650_00, later);
    const ids = (await rows<{ id: string }>(db, "select id from public.pf_budget_steps order by created_at")).map((r) => r.id);
    await expect(as(db, NATE, () => db.query("select public.pf_undo_budget_step($1)", [ids[0]]))).rejects.toThrow(/later step first/);
    await as(db, NATE, () => db.query("select public.pf_undo_budget_step($1)", [ids[1]]));
    expect(await budget(later)).toBe(600_00);
    await as(db, NATE, () => db.query("select public.pf_undo_budget_step($1)", [ids[0]]));
    expect(await budget(next)).toBe(500_00);
    expect((await one<{ c: number }>(db, "select monthly_budget_cents c from public.pf_funds where id = $1", [food])).c).toBe(500_00);
  });
  test("not for past months, Subscriptions, Taxes or strangers", async () => {
    const past = (await one<{ m: string }>(db, "select to_char(date_trunc('month', public.today_mt()) - interval '1 month', 'YYYY-MM-DD') m")).m;
    await expect(setWorking(600_00, past)).rejects.toThrow(/this month or a later/);
    await expect(setWorking(600_00, next, STRANGER)).rejects.toThrow(/Not allowed/);
    for (const slug of ["subs", "taxes"]) {
      const id = (await one<{ id: string }>(db, "select id from public.pf_funds where slug = $1", [slug]))?.id;
      if (id) await expect(as(db, NATE, () => db.query("select public.pf_set_working_budget($1, 10000, $2)", [id, next]))).rejects.toThrow(/follows/);
    }
  });
});

test("ideal taxes are the tax on the pay that covers the ideal spending", async () => {
  const db = await freshDb();
  await db.query("insert into public.pf_income_sources (name, kind, monthly_gross_cents) values ('Pay', 'salary', 300000), ('Housing', 'housing_allowance', 150000)");
  const before = (await one<{ t: Record<string, number> }>(db, "select public.pf_tax_estimate(2026) t")).t;
  // The shared math gives the same estimate as before for today's pay.
  const same = (await one<{ t: Record<string, number> }>(db, "select public.pf_tax_on(3600000, 1800000, 2026) t")).t;
  expect(same).toEqual(before);
  const spending = 7000_00;
  const tax = (await one<{ t: number }>(db, "select public.pf_ideal_taxes($1) t", [spending])).t;
  // The pay that covers spending plus its own taxes: salary = (spending + tax) - housing.
  const check = (await one<{ t: Record<string, number> }>(db, "select public.pf_tax_on($1, 1800000) t", [(spending + tax) * 12 - 1800000])).t;
  expect(Math.abs(check.monthly_cents - tax)).toBeLessThanOrEqual(1_00);
  expect(tax).toBeGreaterThan(before.monthly_cents);
});
