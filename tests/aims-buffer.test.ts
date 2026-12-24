import { expect, test } from "vitest";
import { as, freshDb, NATE, rows, STRANGER } from "./db";

// The AIMS account as the buffer behind AIMS pay, with made-up numbers.
test("the buffer is the AIMS balance over the last 6 statements' monthly pay", async () => {
  const db = await freshDb();
  await db.exec(`
    insert into public.pf_accounts (name, kind, sort, balance_cents, balance_on) values ('Example AIMS Account', 'other', 9, 600000, '2026-06-30');
    insert into public.pf_support_statements (pay_date, net_pay_cents) values
      ('2026-01-15', 999999), ('2026-04-15', 100000), ('2026-04-30', 100000), ('2026-05-15', 100000),
      ('2026-05-31', 100000), ('2026-06-15', 150000), ('2026-06-30', 50000);`);
  const [b] = await as(db, NATE, () => rows<{ monthly_pay_cents: number; months: string; balance_cents: number }>(db, "select monthly_pay_cents, months::text, balance_cents from public.pf_aims_buffer()"));
  expect(b).toEqual({ monthly_pay_cents: 200000, months: "3.0", balance_cents: 600000 });
  expect(await as(db, STRANGER, () => rows(db, "select * from public.pf_aims_buffer()"))).toEqual([]);
});
