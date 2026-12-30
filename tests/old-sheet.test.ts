import { expect, test } from "vitest";
import { as, freshDb, NATE, one, rows } from "./db";
import { parseCsv } from "@/lib/bank";
import { parseOldSheet } from "@/lib/oldSheet";

// The 2017–2018 giving sheet, with made-up people and amounts.
const FILE = [
  "First Name, Last Name   Please use correct spelling\tList the actual amount of the financial gift. \tUse the best option from the dropdown.\tThis column will auto-calculate. \tPlace an \"X\" in this box if your donation will not come through ACTS. \tFor Office Use only. HQ Staff - please enter the monthly amount verified in this column. \tFor Office Use only. HQ Staff - please enter the one-time amount verified in this column. \tUse this column to give info pertinent to the donation.",
  "Jane Doe\t$50.00\tMonthly\t$600.00\t\t\t\t",
  "Sam Example\t100\tOne-time\t$100.00\tX\t\t\tAt the banquet",
  "Pat Nobody\t\t\t\t\t\t\t",
].join("\n");

test("reads the old sheet and brings it in once: monthly rows are 15 months from Jan 2017", async () => {
  const g = parseOldSheet(parseCsv(FILE));
  expect(g.map((x) => [x.first, x.last, x.amount_cents, x.monthly])).toEqual([["Jane", "Doe", 5000, true], ["Sam", "Example", 10000, false]]);
  expect(g[1].memo).toContain("Not through ACTS");
  const db = await freshDb();
  const { id } = await one<{ id: string }>(db, "insert into public.pf_partners (first_name, last_name) values ('Jane', 'Doe') returning id");
  const send = g.map((x) => ({ ...x, partner_id: x.last === "Doe" ? id : null, new_partner: x.last !== "Doe" }));
  const run = () => as(db, NATE, () => one<{ r: Record<string, number> }>(db, "select public.pf_import_old_sheet($1::jsonb) r", [JSON.stringify(send)]));
  expect((await run()).r).toMatchObject({ added: 16, created: 1, skipped: 0 });
  expect((await run()).r).toMatchObject({ added: 0, created: 0, skipped: 16 });
  const summary = "select donor_name, kind, source, count(*)::int n, min(gift_date)::text first, max(gift_date)::text last, count(distinct partner_id)::int people from public.pf_gifts group by 1, 2, 3 order by 1";
  const want = [
    { donor_name: "Jane Doe", kind: "monthly", source: "ACTS", n: 15, first: "2017-01-01", last: "2018-03-01", people: 1 },
    { donor_name: "Sam Example", kind: "one_time", source: "Direct (ACTS years)", n: 1, first: "2017-01-01", last: "2017-01-01", people: 1 }];
  expect(await rows(db, summary)).toEqual(want);
  // Brought in before as one gift each (the first version): the monthly one grows to 15, nothing doubles.
  await db.exec("delete from public.pf_gifts where import_key like '%:m%' and import_key not like '%:m01'; update public.pf_gifts set import_key = replace(import_key, ':m01', '');");
  expect((await run()).r).toMatchObject({ added: 14, created: 0 });
  expect(await rows(db, summary)).toEqual(want);
});
