import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, test } from "vitest";
import { stillToMove } from "../lib/emergency";
import type { Task } from "../lib/partners";
import type { Fund, FundMonth } from "../lib/types";
import { isThisWeek, weekEnd, weekStart } from "../lib/week";
import { as, freshDb, NATE, one, rows, STRANGER } from "./db";

// The weekly rhythm on made-up people. The clock is ours: Wednesday, June 17 2026 unless a test moves it.
let db: PGlite;
const at = (d: string) => db.exec(`create or replace function public.today_mt() returns date language sql stable as $$ select date '${d}' $$`);
type T = { id: string; title: string; kind: string; plan: string; assignee: string | null; due: string; skipped: boolean; done: boolean };
const open = () => rows<T>(db, "select id, title, kind, plan, assignee, due_on::text due from public.pf_partner_tasks where done_at is null order by plan, title");
const plan = (who: string | null = NATE) => as(db, who, async () => (await one<{ n: number }>(db, "select public.pf_plan_week() n")).n);
const setTo = (n: number) => as(db, NATE, () => rows(db, "select public.pf_set_weekly($1)", [n]));
type P = { name: string; monthly?: boolean; gift?: string; last?: string; phone?: string | null; email?: string; pref?: string; weekly?: string; hh?: string };
async function add(p: P) {
  const { id } = await one<{ id: string }>(db, "insert into public.pf_partners (first_name, phone, email, preferred_contact, last_contact_on, weekly, household_id) values ($1, $2, $3, $4, $5, $6, $7) returning id",
    [p.name, p.phone === undefined ? "555-0100" : p.phone, p.email ?? null, p.pref ?? null, p.last ?? null, p.weekly ?? null, p.hh ?? null]);
  if (p.monthly) await db.query("insert into public.pf_pledges (partner_id, amount_cents, start_date) values ($1, 5000, '2025-01-01')", [id]);
  if (p.gift) await db.query("insert into public.pf_gifts (partner_id, gift_date, amount_cents, thanked_at) values ($1, $2, 5000, now())", [id, p.gift]);
  return id;
}
const log = (partner: string, kind = "text", who: string | null = "Nathan", note = "", on: string | null = null, task: string | null = null) =>
  as(db, NATE, async () => (await one<{ n: string }>(db, "select public.pf_log_touch($1, $2, $3, $4, $5, $6) n", [partner, kind, who, note, on, task])).n);
const dealt = async () => (await open()).filter((t) => t.plan === "week" || t.plan === "check");

beforeEach(async () => { db = await freshDb(); await at("2026-06-17"); });

describe("this week's list", () => {
  test("deals out five, split evenly, and nothing more the second time", async () => {
    for (let i = 0; i < 12; i++) await add({ name: `P${i}`, monthly: true });
    await plan();
    const list = await dealt();
    expect(list).toHaveLength(5);
    expect(Math.abs(list.filter((t) => t.assignee === "Nathan").length - list.filter((t) => t.assignee === "Janessa").length)).toBe(1);
    expect(new Set(list.map((t) => t.due))).toEqual(new Set(["2026-06-21"])); // Sunday
    expect(await plan()).toBe(0);
    expect(await dealt()).toEqual(list);
  });
  test("the longest without hearing from you comes first, and monthly givers come round about twice as often", async () => {
    await add({ name: "Now-and-then", gift: "2026-02-01", last: "2026-04-01" }); // 77 days of 91
    await add({ name: "Monthly", monthly: true, last: "2026-05-01" });           // 47 days of 42
    await add({ name: "Never", monthly: true });
    await setTo(2);
    expect((await dealt()).map((t) => t.title).sort()).toEqual(["Text Monthly", "Text Never"]);
  });
  test("skips people you just talked to, people who don't give, AIMS, and anyone left out", async () => {
    await add({ name: "Recent", monthly: true, last: "2026-06-05" });
    await add({ name: "Friend" });
    await add({ name: "Old giver", gift: "2025-01-01" });
    await add({ name: "AIMS", monthly: true });
    await add({ name: "Mom", monthly: true, weekly: "out" });
    await add({ name: "Prays for us", weekly: "in" });
    const gone = await add({ name: "Hidden", monthly: true });
    await db.query("update public.pf_partners set archived_at = now() where id = $1", [gone]);
    await plan();
    expect((await dealt()).map((t) => t.title)).toEqual(["Text Prays for us"]);
  });
  test("a household is one line, reached through whoever has a phone", async () => {
    const hh = (await one<{ id: string }>(db, "insert into public.pf_households (name) values ('The Samples') returning id")).id;
    await add({ name: "Sam", monthly: true, phone: null, hh });
    const lena = await add({ name: "Lena", hh });
    await plan();
    const list = await rows<{ title: string; partner_id: string }>(db, "select title, partner_id from public.pf_partner_tasks where plan = 'week'");
    expect(list).toEqual([{ title: "Text the Samples", partner_id: lena }]);
    // Talking to either of them counts for both.
    await log(lena);
    await at("2026-06-24"); await plan();
    expect(await dealt()).toEqual([]);
  });
  test("a text, then a call, taking turns; and the way they like to be reached wins", async () => {
    const pat = await add({ name: "Pat", monthly: true });
    const cal = await add({ name: "Cal", monthly: true, pref: "Call" });
    await add({ name: "Em", monthly: true, phone: null, email: "em@example.com" });
    await plan();
    expect((await dealt()).map((t) => t.title).sort()).toEqual(["Call Cal", "Email Em", "Text Pat"]);
    await log(pat, "text", "Nathan"); await log(cal, "call", "Janessa");
    await db.exec("delete from public.pf_partner_tasks");
    await setTo(1); await at("2026-08-03"); await plan();
    await at("2026-08-10"); await setTo(3);
    expect((await dealt()).map((t) => t.title).sort()).toEqual(["Call Cal", "Call Pat", "Email Em"]);
  });
  test("whoever didn't do it last time gets the next turn", async () => {
    const pat = await add({ name: "Pat", monthly: true });
    await log(pat, "text", "Nathan", "", "2026-04-01"); await plan();
    expect((await dealt())[0].assignee).toBe("Janessa");
  });
  test("what isn't done carries over and counts, so it never piles up", async () => {
    for (let i = 0; i < 20; i++) await add({ name: `P${i}`, monthly: true });
    await plan();
    const [first] = await rows<{ partner_id: string }>(db, "select partner_id from public.pf_partner_tasks where plan = 'week' limit 1");
    await log(first.partner_id);
    expect(await dealt()).toHaveLength(4);
    await plan(); expect(await dealt()).toHaveLength(4); // one done this week still counts
    await at("2026-06-22"); await plan();
    expect(await dealt()).toHaveLength(5);
  });
  test("not this week: they're left alone for two weeks and no one is added in their place", async () => {
    await add({ name: "Pat", monthly: true }); await add({ name: "Sam", monthly: true }); await setTo(1);
    await as(db, NATE, () => rows(db, "update public.pf_partner_tasks set done_at = now(), skipped = true where plan = 'week'"));
    await plan(); expect(await dealt()).toEqual([]);
    await at("2026-06-22"); const [skipped] = await rows<{ title: string }>(db, "select title from public.pf_partner_tasks where skipped");
    await plan(); expect((await dealt()).map((t) => t.title)).not.toContain(skipped.title);
  });
  test("raising the number adds now, lowering it takes some back, zero pauses it", async () => {
    for (let i = 0; i < 12; i++) await add({ name: `P${i}`, monthly: true });
    await plan(); await setTo(8); expect(await dealt()).toHaveLength(8);
    await setTo(3); expect(await dealt()).toHaveLength(3);
    await setTo(5); expect(await dealt()).toHaveLength(5);
    await setTo(0); expect(await dealt()).toEqual([]);
    expect(await rows(db, "select * from public.pf_removed")).toEqual([]); // nothing you removed
    await expect(setTo(99)).rejects.toThrow();
  });
  test("someone who's already on a follow-up isn't dealt twice", async () => {
    const pat = await add({ name: "Pat", monthly: true });
    await db.query("insert into public.pf_partner_tasks (partner_id, kind, title, due_on) values ($1, 'call', 'Call about the trip', '2026-06-20')", [pat]);
    await plan(); expect(await dealt()).toEqual([]);
  });
});

describe("logging it", () => {
  test("one tap saves who, when and how, ticks it off, and undo puts it all back", async () => {
    const pat = await add({ name: "Pat", monthly: true, last: "2026-04-01" });
    await plan(); const [t] = await dealt();
    const n = await log(pat, "text", "Janessa", " New job in the fall ");
    expect(await dealt()).toEqual([]);
    expect(await one(db, "select kind, who, note, noted_on::text d from public.pf_partner_notes where id = $1", [n])).toEqual({ kind: "text", who: "Janessa", note: "New job in the fall", d: "2026-06-17" });
    const last = async () => (await one<{ d: string }>(db, "select last_contact_on::text d from public.pf_partners where id = $1", [pat])).d;
    expect(await last()).toBe("2026-06-17");
    await as(db, NATE, () => rows(db, "select public.pf_undo_touch($1)", [n]));
    expect(await dealt()).toEqual([t]);
    expect(await last()).toBe("2026-04-01");
    expect(await rows(db, "select 1 from public.pf_partner_notes")).toEqual([]);
  });
  test("an older date is kept without moving last in touch back", async () => {
    const pat = await add({ name: "Pat", monthly: true, last: "2026-06-10" });
    await log(pat, "meeting", "Nathan", "", "2026-05-01");
    expect((await one<{ d: string }>(db, "select last_contact_on::text d from public.pf_partners")).d).toBe("2026-06-10");
    await expect(log(pat, "text", null, "", "2026-07-01")).rejects.toThrow(/hasn't happened/);
    await expect(log(pat, "smoke")).rejects.toThrow(/Pick how/);
  });
  test("only the household can use any of it", async () => {
    const pat = await add({ name: "Pat", monthly: true });
    await expect(plan(STRANGER)).rejects.toThrow(/Not allowed/);
    await expect(plan(null)).rejects.toThrow();
    await expect(as(db, STRANGER, () => rows(db, "select public.pf_log_touch($1, 'text')", [pat]))).rejects.toThrow(/Couldn't find/);
    expect(await as(db, STRANGER, () => rows(db, "select * from public.pf_reach_list()"))).toEqual([]);
    await expect(as(db, STRANGER, () => rows(db, "insert into public.pf_savings_moved select '2026-06-01', id, 100 from public.pf_funds limit 1"))).resolves.toEqual([]);
    await expect(as(db, STRANGER, () => rows(db, "insert into public.pf_savings_moved values ('2026-06-01', gen_random_uuid(), 100)"))).rejects.toThrow();
  });
});

describe("when a monthly gift doesn't come", () => {
  // Statements for April 16 on, so May is the latest finished month.
  const statements = (...d: string[]) => db.query("insert into public.pf_support_statements (pay_date, gross_cents, fee_cents, net_pay_cents) select x::date, 0, 0, 0 from unnest($1::text[]) x", [d]);
  const gave = async (id: string, ...d: string[]) => { for (const x of d) await db.query("insert into public.pf_gifts (partner_id, gift_date, amount_cents, kind, thanked_at, statement_id, created_at) values ($1, $2, 5000, 'monthly', now(), (select id from public.pf_support_statements limit 1), now())", [id, x]); };
  beforeEach(() => statements("2026-05-15", "2026-05-29", "2026-06-15"));

  test("puts a check-in at the top of the list, once", async () => {
    const tess = await add({ name: "Tess", monthly: true, last: "2026-06-12" }); await gave(tess, "2026-03-05", "2026-04-05");
    const ok = await add({ name: "On time", monthly: true, last: "2026-06-12" }); await gave(ok, "2026-04-05", "2026-05-05");
    const early = await add({ name: "Early", monthly: true, last: "2026-06-12" }); await gave(early, "2026-04-02", "2026-04-29");
    await plan();
    expect(await dealt()).toMatchObject([{ title: "Check on Tess", plan: "check" }]);
    await log(tess); await plan(); await at("2026-07-06"); await plan();
    expect((await dealt()).filter((t) => t.plan === "check")).toEqual([]);
  });
  test("leaves out anyone whose gifts may come another way", async () => {
    await add({ name: "Church giver", monthly: true, last: "2026-06-12" });
    const direct = await add({ name: "Direct", monthly: true, last: "2026-06-12", gift: "2026-04-05" });
    await db.query("insert into public.pf_gifts (partner_id, gift_date, amount_cents, thanked_at) values ($1, '2026-03-05', 5000, now())", [direct]);
    await plan(); expect(await dealt()).toEqual([]);
  });
  test("waits until both statements for the month are in", async () => {
    const tess = await add({ name: "Tess", monthly: true, last: "2026-06-12" }); await gave(tess, "2026-03-05", "2026-04-05");
    await db.exec("alter table public.pf_gifts disable trigger all; delete from public.pf_support_statements where pay_date = '2026-06-15'; alter table public.pf_gifts enable trigger all;");
    await plan(); expect(await dealt()).toEqual([]);
  });
  test("someone already on the week's list becomes the check-in, and it clears itself if the gift turns up", async () => {
    const tess = await add({ name: "Tess", monthly: true });
    await plan(); expect(await dealt()).toMatchObject([{ title: "Text Tess", plan: "week" }]);
    await db.query("insert into public.pf_gifts (partner_id, gift_date, amount_cents, kind, statement_id, created_at) select $1, d::date, 5000, 'monthly', (select id from public.pf_support_statements limit 1), now() - interval '1 day' from unnest(array['2026-03-05', '2026-04-05']) d", [tess]);
    await plan(); expect(await dealt()).toMatchObject([{ title: "Check on Tess", plan: "check" }]);
    expect(await dealt()).toHaveLength(1);
    await gave(tess, "2026-06-02"); await plan();
    expect((await dealt()).filter((t) => t.plan === "check")).toEqual([]);
  });
  test("they stopped: ends the promise, clears the check-in, and leaves a thank-you and a gift", async () => {
    const tess = await add({ name: "Tess", monthly: true }); await gave(tess, "2026-03-05", "2026-04-05"); await plan();
    const { id } = await one<{ id: string }>(db, "select id from public.pf_pledges");
    const stop = () => as(db, NATE, () => rows(db, "select public.pf_giving_stopped(array[$1::uuid], '2026-04-05', true, true)", [id]));
    await stop();
    expect((await one<{ d: string }>(db, "select end_date::text d from public.pf_pledges")).d).toBe("2026-04-05");
    expect((await open()).map((t) => t.title).filter((t) => t.includes("Tess")).sort()).toEqual(["Send Tess a small gift", "Thank Tess for giving"]);
    await expect(stop()).rejects.toThrow(/already ended/);
  });
});

describe("who is left alone", () => {
  test("hiding someone or setting Never takes them off this week's list", async () => {
    const pat = await add({ name: "Pat", monthly: true }), sam = await add({ name: "Sam", monthly: true }); await add({ name: "Tess", monthly: true });
    await plan(); expect(await dealt()).toHaveLength(3);
    await as(db, NATE, () => rows(db, "update public.pf_partners set weekly = 'out' where id = $1", [pat]));
    await as(db, NATE, () => rows(db, "update public.pf_partners set archived_at = now() where id = $1", [sam]));
    await plan(); expect((await dealt()).map((t) => t.title)).toEqual(["Text Tess"]);
    expect(await rows(db, "select 1 from public.pf_removed where table_name = 'pf_partner_tasks'")).toEqual([]);
  });
});

describe("what the screens work out", () => {
  test("weeks start on Monday, and a follow-up due by Sunday is on this week's list", () => {
    expect([weekStart("2026-06-15"), weekStart("2026-06-21"), weekEnd("2026-06-17")]).toEqual(["2026-06-15", "2026-06-15", "2026-06-21"]);
    const t = (o: Partial<Task>) => isThisWeek({ plan: null, due_on: null, ...o } as Task, "2026-06-17");
    expect([t({ due_on: "2026-06-21" }), t({ due_on: "2026-05-01" }), t({ plan: "week" }), t({ due_on: "2026-06-22" }), t({})]).toEqual([true, true, true, false, false]);
  });
  test("what's still to move leaves out what went over and what we said we moved, never counting it twice", () => {
    const funds = [{ id: "e", slug: "emergency" }, { id: "s", slug: "save" }, { id: "f", slug: "food" }] as Fund[];
    const fm = [{ fund_id: "e", budget_cents: 300, spent_cents: 0 }, { fund_id: "s", budget_cents: 100, spent_cents: 40 }, { fund_id: "f", budget_cents: 900, spent_cents: 0 }] as FundMonth[];
    const left = (moved: { fund_id: string; cents: number }[], rows = fm) => stillToMove(rows, funds, moved).map((x) => [x.fund.id, x.cents]);
    expect(left([])).toEqual([["e", 300], ["s", 60]]);
    expect(left([{ fund_id: "e", cents: 300 }, { fund_id: "s", cents: 40 }])).toEqual([["s", 60]]);
    // The bank line shows up later: still nothing to move.
    expect(left([{ fund_id: "e", cents: 300 }, { fund_id: "s", cents: 100 }], [{ ...fm[0], spent_cents: 300 }, { ...fm[1], spent_cents: 100 }])).toEqual([]);
  });
});

describe("group updates", () => {
  const updates = async () => (await open()).filter((t) => t.kind === "update").map((t) => `${t.title} by ${t.due}`);
  test("a monthly one in the first two weeks, and a longer email each quarter", async () => {
    await plan(); expect(await updates()).toEqual([]); // too late in June to start
    await at("2026-07-01"); await plan(); await plan();
    expect(await updates()).toEqual(["Write the July update by 2026-07-03"]);
    await at("2026-07-08"); await plan();
    expect((await updates()).sort()).toEqual(["Write the July update by 2026-07-03", "Write the longer email update by 2026-07-15"]);
    await at("2026-08-02"); await plan();
    expect((await updates()).sort()).toEqual(["Write the August update by 2026-08-07", "Write the longer email update by 2026-07-15"]);
  });
  test("can be turned off", async () => {
    await at("2026-07-09"); await plan();
    await as(db, NATE, () => rows(db, "update public.pf_settings set monthly_update = false, quarterly_email = false where id = 1"));
    await plan(); expect(await updates()).toEqual([]);
  });
});

test("the last-in-touch dates from before are kept as each person's first entry", async () => {
  // The change that added the history, on a database that already had people in it.
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync("supabase/migrations/0161_pf_weekly_rhythm.sql", "utf8");
  const step = sql.slice(sql.indexOf("insert into public.pf_partner_notes"), sql.indexOf("-- ---------- the week's list"));
  await add({ name: "Pat", last: "2026-04-01" }); await add({ name: "Never" });
  const sam = await add({ name: "Sam", last: "2026-05-01" });
  await db.query("insert into public.pf_partner_notes (partner_id, noted_on, kind, note) values ($1, '2026-05-01', 'call', 'Talked')", [sam]);
  await db.exec(step);
  expect(await rows(db, "select p.first_name, n.kind, n.noted_on::text d from public.pf_partner_notes n join public.pf_partners p on p.id = n.partner_id order by 1")).toEqual([
    { first_name: "Pat", kind: "contact", d: "2026-04-01" }, { first_name: "Sam", kind: "call", d: "2026-05-01" }]);
});
test("gifts to thank: every one-time gift, and only the first of a monthly partner's", async () => {
  const pat = await add({ name: "Pat", monthly: true });
  await db.query("insert into public.pf_gifts (partner_id, gift_date, amount_cents, kind) values ($1, '2026-05-01', 1, 'monthly'), ($1, '2026-06-01', 2, 'monthly'), ($1, '2026-06-02', 3, 'one_time'), (null, '2026-06-03', 4, 'one_time')", [pat]);
  expect((await as(db, NATE, () => rows<{ amount_cents: number }>(db, "select amount_cents from public.pf_gifts_to_thank()"))).map((g) => g.amount_cents)).toEqual([4, 3, 1]);
});
