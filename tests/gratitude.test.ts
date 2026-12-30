import { expect, test } from "vitest";
import { as, freshDb, NATE, one, STRANGER } from "./db";

// Made-up partners and amounts.
test("reasons to be grateful count every gift, leave out AIMS's own money, and find who's given longest", async () => {
  const db = await freshDb();
  const id = async (first: string, last: string, extra = "") => (await one<{ id: string }>(db, `insert into public.pf_partners (first_name, last_name${extra ? ", prays, church" : ""}) values ('${first}', '${last}'${extra}) returning id`)).id;
  const jane = await id("Jane", "Doe", ", true, 'First Church'");
  const bob = await id("Bob", "Roe", ", true, 'first church '");
  const aims = await id("AIMS", "");
  const m = (n: number) => `(public.today_mt() - interval '${n} months')::date`;
  await db.exec(`insert into public.pf_gifts (partner_id, donor_name, gift_date, amount_cents, source) values
    ('${jane}', 'Jane Doe', (date_trunc('month', public.today_mt()) - interval '3 years')::date, 5000, 'AIMS'),
    ('${jane}', 'Jane Doe', ${m(1)}, 5000, 'AIMS'),
    ('${bob}', 'Bob Roe', ${m(40)}, 2000, 'AIMS'),
    (null, 'Sam Example', public.today_mt(), 2500, 'Springs'),
    ('${aims}', 'AIMS', public.today_mt(), 90000, 'AIMS');
    insert into public.pf_gift_cards (giver, store, amount_cents) values ('Jane Doe', 'Target', 2500);`);
  const run = (who: string) => as(db, who, async () => (await one<{ g: Record<string, unknown> | null }>(db, "select public.pf_gratitude() g")).g);
  const g = (await run(NATE))!;
  expect(g).toMatchObject({ given_cents: 14500, gifts: 4, givers: 3, prays: 2, churches: 1, gift_cards: 1, gift_card_cents: 2500, new_this_year: 1 });
  // Bob hasn't given in over a year, so only Jane is listed as giving longest.
  expect((g.longest as { partner_id: string }[]).map((x) => x.partner_id)).toEqual([jane]);
  expect(g.anniversaries).toMatchObject([{ partner_id: jane, years: 3 }]);
  expect(await run(STRANGER)).toBeNull();
});
