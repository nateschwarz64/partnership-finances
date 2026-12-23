import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, expect, test } from "vitest";
import { changeWords, pledgeChanges } from "../lib/pledgeChanges";
import { workOutSupport } from "../lib/support";
import { as, freshDb, NATE, one, rows } from "./db";

// Partners coming and going, on made-up people.
const p = (partner_id: string, amount_cents: number, start_date: string | null = null, end_date: string | null = null) => ({ partner_id, amount_cents, start_date, end_date });

test("a new amount is one change, not a stop and a start", () => {
  const c = pledgeChanges([p("a", 50_00, "2026-01-01", "2026-06-30"), p("a", 75_00, "2026-07-01")], new Set(), "2026-06-01", "2026-09-30");
  expect(c).toEqual([{ partner_id: "a", on: "2026-07-01", from: 50_00, to: 75_00 }]);
  expect(changeWords(c[0], (x) => `$${x / 100}`, false)).toBe("Goes from $50 to $75 a month");
});
test("starts, stops and breaks show on their days; AIMS and anything outside the dates don't", () => {
  const c = pledgeChanges([
    p("a", 40_00, "2026-07-15"), p("b", 30_00, null, "2026-07-31"),
    p("c", 20_00, null, "2026-07-09"), p("c", 20_00, "2026-09-01"),
    p("aims", 500_00, "2026-07-01"), p("d", 10_00, "2025-01-01"),
  ], new Set(["aims"]), "2026-07-01", "2026-09-30");
  expect(c.map((x) => [x.partner_id, x.on, x.from, x.to])).toEqual([
    ["c", "2026-07-10", 20_00, 0], ["a", "2026-07-15", 0, 40_00], ["b", "2026-08-01", 30_00, 0], ["c", "2026-09-01", 0, 20_00],
  ]);
});
test("To raise keeps up as promises start and stop, with the goal kept apart from the budget", () => {
  const settings = { support_goal_cents: 1000_00, support_tax_pct: 0, support_fee_pct: 10 };
  const pledges = [p("a", 300_00, null, "2026-07-31"), p("b", 200_00, "2026-08-01")];
  const s = (on: string) => workOutSupport({ pledges, aimsIds: new Set(), settings, budgetNeed: 450_00, housing: 0, on });
  expect(s("2026-07-15")).toMatchObject({ pledged: 300_00, toRaise: 700_00, needed: 500_00 });
  expect(s("2026-08-15")).toMatchObject({ pledged: 200_00, toRaise: 800_00 });
});

let db: PGlite;
let partner: string;
const at = (d: string) => db.exec(`create or replace function public.today_mt() returns date language sql stable as $$ select date '${d}' $$`);
const list = () => rows<{ amount_cents: number; start_date: string | null; end_date: string | null }>(db, "select amount_cents, start_date::text, end_date::text from public.pf_pledges where partner_id = $1 order by start_date nulls first", [partner]);
const call = (sql: string, args: unknown[]) => as(db, NATE, () => one(db, sql, args));
async function pledge(start: string | null) {
  return (await one<{ id: string }>(db, "insert into public.pf_pledges (partner_id, amount_cents, start_date) values ($1, 5000, $2) returning id", [partner, start])).id;
}
beforeEach(async () => {
  db = await freshDb(); await at("2026-06-17");
  partner = (await one<{ id: string }>(db, "insert into public.pf_partners (first_name) values ('Pat') returning id")).id;
});

test("a new amount keeps the old one's months and starts on its day", async () => {
  const id = await pledge("2025-01-01");
  await call("select public.pf_change_pledge($1, 7500, '2026-07-01')", [id]);
  expect(await list()).toEqual([
    { amount_cents: 5000, start_date: "2025-01-01", end_date: "2026-06-30" },
    { amount_cents: 7500, start_date: "2026-07-01", end_date: null },
  ]);
});
test("changing a promise that hasn't started yet just fixes it", async () => {
  const id = await pledge("2026-08-01");
  await call("select public.pf_change_pledge($1, 2500, '2026-07-01')", [id]);
  expect(await list()).toEqual([{ amount_cents: 2500, start_date: "2026-08-01", end_date: null }]);
});
test("a break stops the promise and starts the same amount again", async () => {
  const id = await pledge(null);
  await call("select public.pf_pause_pledge($1, '2026-07-01', '2026-10-01')", [id]);
  expect(await list()).toEqual([
    { amount_cents: 5000, start_date: null, end_date: "2026-06-30" },
    { amount_cents: 5000, start_date: "2026-10-01", end_date: null },
  ]);
});
test("nonsense is turned away in plain words", async () => {
  const id = await pledge("2025-01-01");
  await expect(call("select public.pf_change_pledge($1, 5000, '2026-07-01')", [id])).rejects.toThrow("same amount");
  await expect(call("select public.pf_pause_pledge($1, '2026-07-01', '2026-06-01')", [id])).rejects.toThrow("start again after");
  await as(db, NATE, () => db.query("select public.pf_giving_stopped(array[$1]::uuid[], '2026-05-31')", [id]));
  await expect(call("select public.pf_change_pledge($1, 9000, '2026-07-01')", [id])).rejects.toThrow("already ended");
});
