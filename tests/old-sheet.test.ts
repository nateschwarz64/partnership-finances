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

test("reads the old sheet and brings it in once, dated Jan 1, 2017", async () => {
  const g = parseOldSheet(parseCsv(FILE));
  expect(g.map((x) => [x.first, x.last, x.amount_cents, x.monthly])).toEqual([["Jane", "Doe", 5000, true], ["Sam", "Example", 10000, false]]);
  expect(g[1].memo).toContain("Not through ACTS");
  const db = await freshDb();
  const { id } = await one<{ id: string }>(db, "insert into public.pf_partners (first_name, last_name) values ('Jane', 'Doe') returning id");
  const send = g.map((x) => ({ ...x, partner_id: x.last === "Doe" ? id : null, new_partner: x.last !== "Doe" }));
  const run = () => as(db, NATE, () => one<{ r: Record<string, number> }>(db, "select public.pf_import_old_sheet($1::jsonb) r", [JSON.stringify(send)]));
  expect((await run()).r).toMatchObject({ added: 2, created: 1, skipped: 0 });
  expect((await run()).r).toMatchObject({ added: 0, created: 0, skipped: 2 });
  expect(await rows(db, "select donor_name, gift_date::text d, kind, source from public.pf_gifts order by 1")).toEqual([
    { donor_name: "Jane Doe", d: "2017-01-01", kind: "monthly", source: "ACTS" }, { donor_name: "Sam Example", d: "2017-01-01", kind: "one_time", source: "Direct (ACTS years)" }]);
});
