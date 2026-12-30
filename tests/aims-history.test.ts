import { expect, test } from "vitest";
import { as, freshDb, NATE, one, rows } from "./db";
import { parseCsv } from "@/lib/bank";
import { goodStatus, parseHistory, splitName } from "@/lib/aimsHistory";

// AIMS's all-time giving list, with made-up people and amounts.
const FILE = [
  "Received On\tStatus\tAmount\tFund\tDonor\tRecurring Payment",
  "01/05/2026\tCompleted\t$50.00\tMissionary Support\tDoe, Jane\tYes",
  "01/05/2026\tCompleted\t$50.00\tMissionary Support\tDoe, Jane\tYes",
  "01/20/2026\tFailed\t$25.00\tMissionary Support\tSam Example\tNo",
  "2026-02-03 10:15 AM\tCompleted\t25\tBuilding Project\tSam Example\t",
].join("\n");

test("reads the tab-separated giving list", () => {
  const g = parseHistory(parseCsv(FILE));
  expect(g.map((x) => [x.date, x.amount_cents, x.first, x.last, x.recurring, x.memo])).toEqual([
    ["2026-01-05", 5000, "Jane", "Doe", true, ""],
    ["2026-01-05", 5000, "Jane", "Doe", true, ""],
    ["2026-01-20", 2500, "Sam", "Example", false, ""],
    ["2026-02-03", 2500, "Sam", "Example", false, "Through Building Project"],
  ]);
  expect(g[0].key).not.toBe(g[1].key); // two gifts on one day stay two
  expect(goodStatus("Completed")).toBe(true);
  expect(goodStatus("Failed")).toBe(false);
  expect(splitName("Pat & Lee Example")).toEqual({ first: "Pat & Lee", last: "Example" });
});

test("gifts already here are found, not added twice, and a second run adds nothing", async () => {
  const db = await freshDb();
  const { id } = await one<{ id: string }>(db, "insert into public.pf_partners (first_name, last_name) values ('Jane', 'Doe') returning id");
  await db.exec(`insert into public.pf_gifts (partner_id, donor_name, gift_date, amount_cents, source) values ('${id}', 'Jane Doe', '2026-01-06', 5000, 'AIMS');`);
  const gifts = parseHistory(parseCsv(FILE)).filter((g) => goodStatus(g.status))
    .map((g) => ({ ...g, partner_id: null, new_partner: g.last !== "Doe" }));
  const run = () => as(db, NATE, () => one<{ r: Record<string, number> }>(db, "select public.pf_import_aims_history($1::jsonb) r", [JSON.stringify(gifts)]));
  expect((await run()).r).toMatchObject({ added: 2, matched: 1, created: 1, skipped: 0 });
  expect((await run()).r).toMatchObject({ added: 0, matched: 0, created: 0, skipped: 3 });
  const all = await rows<{ donor_name: string; n: number; found: number }>(db, "select donor_name, count(*)::int n, count(history_key)::int found from public.pf_gifts group by 1 order by 1");
  expect(all).toEqual([{ donor_name: "Jane Doe", n: 2, found: 2 }, { donor_name: "Sam Example", n: 1, found: 1 }]);
});
