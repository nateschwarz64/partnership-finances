import type { PGlite } from "@electric-sql/pglite";
import { expect, test } from "vitest";
import { missingMonths, pdfDue } from "@/lib/church";
import { missedMonthly } from "@/lib/statements";
import { as, freshDb, NATE, one, rows, STRANGER } from "./db";

// Springs Church gifts: everyone on the PDF once, and the church's own payment to AIMS never counted on top.
const today = (db: PGlite, d: string) => db.exec(`create or replace function public.today_mt() returns date language sql stable as $$ select date '${d}' $$`);
const start = async (d = "2026-12-12") => { const db = await freshDb(); await today(db, d); return db; };
const partner = async (db: PGlite, first: string, last: string, pledge = 0, extra = "") => {
  const { id } = await one<{ id: string }>(db, `insert into public.pf_partners (first_name, last_name${extra ? ", " + extra.split("=")[0] : ""}) values ($1, $2${extra ? `, '${extra.split("=")[1]}'` : ""}) returning id`, [first, last]);
  if (pledge) await db.query("insert into public.pf_pledges (partner_id, amount_cents, start_date) values ($1, $2, '2026-01-01')", [id, pledge]);
  return id;
};
type G = { first: string; last: string; amount_cents: number; partner_id?: string | null; new_partner?: boolean; email?: string; phone?: string; address?: string };
const g = (first: string, last: string, amount_cents: number, x: Partial<G> = {}): G => ({ first, last, amount_cents, partner_id: null, new_partner: !x.partner_id, ...x });
const church = (db: PGlite, month: string, gifts: G[], total = gifts.reduce((t, x) => t + x.amount_cents, 0), who = NATE) =>
  as(db, who, async () => (await one<{ r: Record<string, number | string | boolean> }>(db, "select public.pf_import_church($1::jsonb, $2::jsonb) r", [JSON.stringify({ month, total_cents: total }), JSON.stringify(gifts)])).r);
const aims = (db: PGlite, pay_date: string, gifts: (G & { date: string; memo?: string })[]) =>
  as(db, NATE, async () => (await one<{ r: Record<string, number> }>(db, "select public.pf_import_aims($1::jsonb, $2::jsonb) r", [JSON.stringify({ pay_date }), JSON.stringify(gifts.map((x) => ({ ...x, key: `aims:${x.date}:${x.amount_cents}:${x.first} ${x.last}` })))])).r);
// What the app counts as given: every total in it leaves these lines out the same way.
const given = async (db: PGlite) => (await one<{ n: number }>(db, "select coalesce(sum(amount_cents), 0)::int n from public.pf_gifts where pays_report_id is null")).n;
const count = async (db: PGlite) => (await one<{ n: number }>(db, "select count(*)::int n from public.pf_gifts")).n;

test("a PDF gives each person their gift, dated that month, and fills in only what's blank", async () => {
  const db = await start();
  const wren = await partner(db, "Wren", "Alder", 5000, "email=wren@home.example");
  const r = await church(db, "2026-11-01", [g("Wren", "Alder", 5000, { partner_id: wren, email: "other@example.com", phone: "555-010-0101" }), g("Otis", "Birch", 2500, { address: "1 Elm\nRye, CO 80001" })]);
  expect(r).toMatchObject({ added: 2, created: 1, matched: 0, paid: false });
  expect(await rows(db, "select donor_name, gift_date::text, amount_cents, kind, source, thanked_at is null as to_thank from public.pf_gifts order by amount_cents desc")).toEqual([
    { donor_name: "Wren Alder", gift_date: "2026-11-30", amount_cents: 5000, kind: "monthly", source: "Springs Church", to_thank: true },
    { donor_name: "Otis Birch", gift_date: "2026-11-30", amount_cents: 2500, kind: "one_time", source: "Springs Church", to_thank: true }]);
  expect(await rows(db, "select first_name, email, phone, address from public.pf_partners where last_name in ('Alder', 'Birch') order by last_name")).toEqual([
    { first_name: "Wren", email: "wren@home.example", phone: "555-010-0101", address: null }, { first_name: "Otis", email: null, phone: null, address: "1 Elm\nRye, CO 80001" }]);
  expect(await as(db, NATE, () => rows(db, "select donor_name from public.pf_gifts_to_thank() order by 1"))).toHaveLength(2);
});
test("the same PDF twice changes nothing; a corrected one makes the month match it", async () => {
  const db = await start(), wren = await partner(db, "Wren", "Alder"), otis = await partner(db, "Otis", "Birch"), ida = await partner(db, "Ida", "Cedar");
  const nov = [g("Wren", "Alder", 5000, { partner_id: wren }), g("Wren", "Alder", 2000, { partner_id: wren }), g("Otis", "Birch", 2500, { partner_id: otis })];
  await church(db, "2026-11-01", nov);
  expect(await church(db, "2026-11-01", nov)).toMatchObject({ added: 0, same: 3, changed: 0, removed: 0 });
  expect(await count(db)).toBe(3);
  expect(await church(db, "2026-11-01", [nov[0], { ...nov[1], amount_cents: 3000 }, g("Ida", "Cedar", 1000, { partner_id: ida })])).toMatchObject({ added: 1, same: 1, changed: 1, removed: 1 });
  expect(await rows(db, "select donor_name, amount_cents from public.pf_gifts order by 1, 2")).toEqual([{ donor_name: "Ida Cedar", amount_cents: 1000 }, { donor_name: "Wren Alder", amount_cents: 3000 }, { donor_name: "Wren Alder", amount_cents: 5000 }]);
  expect(await rows(db, "select data->>'donor_name' n from public.pf_removed where table_name = 'pf_gifts'")).toEqual([{ n: "Otis Birch" }]); // can be put back
});
test("one new person on two lines, or on two months, is one partner", async () => {
  const db = await start();
  const r = await church(db, "2026-10-01", [g("June", "Reed", 100), g("June", "Reed", 200)]);
  expect(r).toMatchObject({ added: 2, created: 1 });
  const id = (r.new_partners as unknown as Record<string, string>)["june reed"];
  expect(await church(db, "2026-11-01", [g("June", "Reed", 100, { partner_id: id })])).toMatchObject({ added: 1, created: 0 });
});
test("a gift that was already typed in is tied to the PDF, not added again", async () => {
  const db = await start(), wren = await partner(db, "Wren", "Alder");
  const typed = (d: string, c = 5000) => db.query("insert into public.pf_gifts (partner_id, gift_date, amount_cents, source) values ($1, $2, $3, 'Typed in')", [wren, d, c]);
  await typed("2026-11-20"); await typed("2026-12-10"); await typed("2026-10-08");
  expect(await church(db, "2026-11-01", [g("Wren", "Alder", 5000, { partner_id: wren })])).toMatchObject({ added: 0, matched: 1 });
  expect(await rows(db, "select gift_date::text d from public.pf_gifts where church_report_id is not null")).toEqual([{ d: "2026-11-20" }]); // the one from that month first
  expect(await church(db, "2026-10-01", [g("Wren", "Alder", 5000, { partner_id: wren })])).toMatchObject({ matched: 1 });
  expect(await count(db)).toBe(3);
  // Off the corrected PDF: the typed one stays, it just isn't tied to it.
  expect(await church(db, "2026-11-01", [g("Someone", "Else", 100)])).toMatchObject({ added: 1, removed: 0 });
  expect(await count(db)).toBe(4);
});

const LUMP = (date: string, cents: number, x: Partial<G> & { memo?: string } = {}) => ({ ...g("", "Springs Church", cents, x), date });
test("the church's payment counts once, whichever list comes in first", async () => {
  for (const pdfFirst of [true, false]) {
    const db = await start("2027-01-05");
    const pdf = () => church(db, "2026-11-01", [g("Wren", "Alder", 5000), g("Otis", "Birch", 2500)]);
    const statement = () => aims(db, "2026-12-31", [LUMP("2026-12-10", 7500), { ...g("Ida", "Cedar", 4000), date: "2026-12-04" }]);
    if (pdfFirst) { await pdf(); expect(await given(db)).toBe(7500); expect(await statement()).toMatchObject({ added: 2, church: 1 }); }
    else { await statement(); expect(await given(db)).toBe(11500); expect(await pdf()).toMatchObject({ added: 2, paid: true }); }
    expect(await given(db)).toBe(11500);
    expect(await statement()).toMatchObject({ added: 0, skipped: 2, church: 0 });
    expect(await given(db)).toBe(11500);
    const reach = await as(db, NATE, () => rows<{ name: string }>(db, "select name from public.pf_reach_list() order by 1"));
    expect(reach.map((x) => x.name)).toEqual(["Ida Cedar", "Otis Birch", "Wren Alder"]); // the church isn't someone to call
    expect((await as(db, NATE, () => rows<{ donor_name: string }>(db, "select donor_name from public.pf_gifts_to_thank()"))).map((x) => x.donor_name)).not.toContain("Springs Church");
  }
});
test("a person's gift that happens to equal the total isn't taken for the church's payment", async () => {
  const db = await start();
  await church(db, "2026-11-01", [g("Wren", "Alder", 7500)]);
  expect(await aims(db, "2026-12-15", [{ ...g("Ida", "Cedar", 7500), date: "2026-11-20" }])).toMatchObject({ church: 0 });
  expect(await given(db)).toBe(15000);
});
test("the same amount through AIMS stays its own gift", async () => {
  const db = await start(), wren = await partner(db, "Wren", "Alder");
  await church(db, "2026-11-01", [g("Wren", "Alder", 5000, { partner_id: wren })]);
  expect(await aims(db, "2026-12-15", [{ ...g("Wren", "Alder", 5000, { partner_id: wren }), date: "2026-11-28" }])).toMatchObject({ added: 1, matched: 0 });
  expect(await given(db)).toBe(10000);
});
test("two months with the same total each find their own payment", async () => {
  const db = await start("2027-01-20");
  for (const m of ["2026-10-01", "2026-11-01"]) await church(db, m, [g("Wren", "Alder", 5000)]);
  await aims(db, "2026-11-30", [LUMP("2026-11-10", 5000)]);
  await aims(db, "2026-12-31", [LUMP("2026-12-10", 5000)]);
  expect(await rows(db, "select r.month::text m, g.gift_date::text d from public.pf_gifts g join public.pf_church_reports r on r.id = g.pays_report_id order by 1")).toEqual([{ m: "2026-10-01", d: "2026-11-10" }, { m: "2026-11-01", d: "2026-12-10" }]);
  expect(await given(db)).toBe(10000);
});
test("a payment can be picked by hand, in parts, and turned down", async () => {
  const db = await start("2027-01-05");
  const { id } = await church(db, "2026-11-01", [g("Wren", "Alder", 5000)]);
  await aims(db, "2026-12-31", [{ ...g("General", "Fund", 3000), date: "2026-12-10" }, { ...g("General", "Fund", 2000), date: "2026-12-12" }]);
  await db.query("update public.pf_support_statements set from_aims_cents = 100"); await db.query("insert into public.pf_partners (first_name, last_name) values ('AIMS', '')");
  await db.query("select public.pf_from_aims_gift(id) from public.pf_support_statements");
  const ids = async (w: string) => (await rows<{ id: string }>(db, `select id from public.pf_gifts where ${w}`)).map((x) => x.id);
  const pay = (list: string[]) => as(db, NATE, () => db.query("select public.pf_church_payment($1, $2::uuid[])", [id, list]));
  await pay(await ids("donor_name = 'General Fund'"));
  expect(await given(db)).toBe(5100);
  await expect(pay(await ids("church_report_id is not null"))).rejects.toThrow(/Pick a line from an AIMS statement/);
  await expect(pay(await ids("import_key like 'from-aims:%'"))).rejects.toThrow(/Pick a line from an AIMS statement/);
  // Turned down: the app doesn't guess again, even when one fits.
  await pay([]);
  expect(await aims(db, "2027-01-15", [LUMP("2026-12-20", 5000)])).toMatchObject({ church: 0 });
  expect(await given(db)).toBe(15100);
  // The same name as last time is enough once it's been picked before.
  await pay(await ids("amount_cents = 3000"));
  await church(db, "2026-12-01", [g("Wren", "Alder", 2000)]);
  expect((await one<{ n: number }>(db, "select count(*)::int n from public.pf_gifts where pays_report_id is not null and amount_cents = 2000")).n).toBe(1);
});
test("taking a PDF out gives back what was there, and Undo brings it all back", async () => {
  const db = await start("2027-01-05"), wren = await partner(db, "Wren", "Alder");
  await db.query("insert into public.pf_gifts (partner_id, gift_date, amount_cents, source) values ($1, '2026-11-20', 5000, 'Typed in')", [wren]);
  await aims(db, "2026-12-31", [LUMP("2026-12-10", 7500)]);
  const otis = await partner(db, "Otis", "Birch"), nov = [g("Wren", "Alder", 5000, { partner_id: wren }), g("Otis", "Birch", 2500, { partner_id: otis })];
  const { id } = await church(db, "2026-11-01", nov);
  expect(await given(db)).toBe(7500);
  await as(db, NATE, () => db.query("select public.pf_remove_church($1)", [id]));
  expect(await given(db)).toBe(12500); // the typed one and the church's payment
  const { batch } = await one<{ batch: string }>(db, "select batch from public.pf_removed where table_name = 'pf_church_reports'");
  await as(db, NATE, () => db.query("select public.pf_put_back($1)", [batch]));
  expect(await rows(db, "select amount_cents, church_report_id is not null as on_it, pays_report_id is not null as pays from public.pf_gifts order by 1")).toEqual([
    { amount_cents: 2500, on_it: true, pays: false }, { amount_cents: 5000, on_it: false, pays: false }, { amount_cents: 7500, on_it: false, pays: true }]);
  expect(await given(db)).toBe(7500);
  // Bringing the PDF in again ties the typed one back up.
  expect(await church(db, "2026-11-01", nov)).toMatchObject({ matched: 1, same: 1, added: 0 });
});

test("a church giver who stops gets a check-in, but only once that month's PDF and statements are in", async () => {
  const db = await start("2027-01-20"), wren = await partner(db, "Wren", "Alder", 5000), otis = await partner(db, "Otis", "Birch", 2500);
  const missed = async () => (await as(db, NATE, () => rows<{ hid: string }>(db, "select hid from public.pf_missed_gift()"))).map((x) => x.hid);
  const W = g("Wren", "Alder", 5000, { partner_id: wren }), O = g("Otis", "Birch", 2500, { partner_id: otis });
  for (const m of ["2026-09-01", "2026-10-01", "2026-11-01"]) await church(db, m, [W, O]);
  for (const d of ["2026-12-31", "2027-01-15"]) await aims(db, d, []);
  expect(await missed()).toEqual([]);                          // December's PDF isn't in yet
  await church(db, "2026-12-01", [W]);
  expect(await missed()).toEqual([otis]);
  await db.exec("alter table public.pf_gifts disable trigger all; delete from public.pf_support_statements where pay_date = '2027-01-15'; alter table public.pf_gifts enable trigger all;");
  expect(await missed()).toEqual([]);                          // they may have given through AIMS instead
});
test("the church itself is never a partner whose gift is missing", async () => {
  const db = await start("2027-01-20"), them = await partner(db, "", "Springs Church", 7500);
  for (const [d, x] of [["2026-10-31", "2026-10-10"], ["2026-11-30", "2026-11-10"]]) await aims(db, d, [LUMP(x, 7500, { partner_id: them })]);
  await church(db, "2026-10-01", [g("Wren", "Alder", 7500)]);
  for (const d of ["2026-12-31", "2027-01-15"]) await aims(db, d, []);
  expect(await as(db, NATE, () => rows(db, "select * from public.pf_missed_gift()"))).toEqual([]);
  const reach = async () => (await as(db, NATE, () => rows<{ name: string }>(db, "select name from public.pf_reach_list() order by 1"))).map((x) => x.name);
  expect(await reach()).toEqual(["Wren Alder"]);
  await db.query("update public.pf_partners set weekly = 'in' where id = $1", [them]);
  expect(await reach()).toEqual(["Springs Church", "Wren Alder"]);   // unless they were put on the list by hand
  expect(await as(db, NATE, () => rows(db, "select * from public.pf_missed_gift()"))).toHaveLength(0);
});

test("only the household can use it, and mistakes get plain words", async () => {
  const db = await start();
  await expect(church(db, "2026-11-01", [g("Wren", "Alder", 5000)], 5000, STRANGER)).rejects.toThrow(/Not allowed/);
  await church(db, "2026-11-01", [g("Wren", "Alder", 5000)]);
  expect(await as(db, STRANGER, () => rows(db, "select * from public.pf_church_reports"))).toEqual([]);
  for (const q of ["select * from public.pf_church_reports", "select public.pf_match_church()", "select public.pf_remove_church(gen_random_uuid())", "select public.pf_church_payment(gen_random_uuid(), '{}')"]) await expect(as(db, null, () => db.query(q))).rejects.toThrow(/permission denied/);
  await expect(church(db, "2027-02-01", [g("Wren", "Alder", 5000)])).rejects.toThrow("That month hasn't started yet");
  await expect(church(db, "2026-11-01", [])).rejects.toThrow("There are no gifts to save");
  await expect(church(db, "2026-10-01", [g("", "", 5000)])).rejects.toThrow("no name or amount");
  expect((await one<{ n: number }>(db, "select count(*)::int n from public.pf_church_reports")).n).toBe(1); // nothing half saved
});

test("missed monthly gifts wait for the church's PDF", () => {
  const pl = (partner_id: string) => ({ partner_id, amount_cents: 5000, start_date: null, end_date: null });
  const gift = (partner_id: string, gift_date: string, x = {}) => ({ partner_id, gift_date, amount_cents: 5000, ...x }), via = { church_report_id: "r" };
  const G = [gift("a", "2026-01-10"), gift("a", "2026-02-10"), gift("a", "2026-03-30"), gift("c", "2026-01-31", via), gift("d", "2026-01-31", via), gift("d", "2026-02-28", via), gift("church", "2026-02-10", { pays_report_id: "r" })];
  const { through, rows: r } = missedMonthly([pl("a"), pl("c"), pl("d"), pl("church")], G, [], null, 2026, ["2026-01", "2026-02"]);
  expect(through).toBe("2026-03");
  expect(r.map((x) => [x.partner_id, x.months, x.expected])).toEqual([["c", ["2026-02"], 2]]); // March's PDF isn't in, so nobody is short for March
});
test("asks for a PDF from the 10th, while they're still coming", () => {
  expect(pdfDue([], "2026-12-20")).toBeNull();                       // never brought one in
  expect(pdfDue(["2026-10-01"], "2026-12-09")).toBeNull();
  expect(pdfDue(["2026-10-01"], "2026-12-10")).toBe("2026-11-01");
  expect(pdfDue(["2026-10-01", "2026-11-01"], "2026-12-20")).toBeNull();
  expect(pdfDue(["2026-10-01"], "2027-01-10")).toBe("2026-12-01");
  expect(pdfDue(["2026-06-01"], "2026-12-20")).toBeNull();           // they stopped a while ago
  expect(missingMonths(["2026-11-01", "2026-08-01", "2026-09-01"], "2026-12-20")).toEqual(["2026-10-01"]);
});
