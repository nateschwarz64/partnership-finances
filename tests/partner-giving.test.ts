import { expect, test } from "vitest";
import { as, freshDb, NATE, one, rows, STRANGER } from "./db";

// Made-up partners and amounts.
test("personal support adds up partners' gifts by month and leaves out AIMS's own money", async () => {
  const db = await freshDb();
  const jane = (await one<{ id: string }>(db, "insert into public.pf_partners (first_name, last_name) values ('Jane', 'Doe') returning id")).id;
  const aims = (await one<{ id: string }>(db, "insert into public.pf_partners (first_name, last_name) values ('AIMS', '') returning id")).id;
  await db.exec(`insert into public.pf_gifts (partner_id, donor_name, gift_date, amount_cents, source) values
    ('${jane}', 'Jane Doe', '2025-12-05', 5000, 'AIMS'), ('${jane}', 'Jane Doe', '2026-01-05', 5000, 'AIMS'),
    (null, 'Sam Example', '2026-01-20', 2500, 'Springs'), ('${aims}', 'AIMS', '2026-01-30', 90000, 'AIMS');`);
  const run = (who: string) => as(db, who, () => rows<{ month: string; given_cents: number; gifts: number; givers: number }>(db, "select month::text, given_cents::int, gifts, givers from public.pf_partner_giving_months()"));
  expect(await run(NATE)).toEqual([
    { month: "2026-01-01", given_cents: 7500, gifts: 2, givers: 2 },
    { month: "2025-12-01", given_cents: 5000, gifts: 1, givers: 1 },
  ]);
  expect(await run(STRANGER)).toEqual([]);
});
