import { expect, test } from "vitest";
import { as, freshDb, NATE, rows, STRANGER } from "./db";

// Someone else's stock: total market value from shares x last price, made-up tickers and numbers.
test("market value adds up each owner's shares at their last price", async () => {
  const db = await freshDb();
  await as(db, NATE, async () => {
    await db.exec(`insert into public.pf_stocks (owner, ticker, shares) values ('Kid', 'AAA', 10), ('Kid', 'BBB', 2.5), ('Other', 'AAA', 1);`);
    expect(await rows(db, "select public.pf_set_stock_price(' aaa ', 12.3456, '2026-06-01T20:00:00Z') n")).toEqual([{ n: 2 }]);
    const v = await rows<{ owner: string; value_cents: string; unpriced: number }>(db, "select owner, value_cents::text, unpriced from public.pf_stock_values()");
    expect(v).toEqual([{ owner: "Kid", value_cents: "12346", unpriced: 1 }, { owner: "Other", value_cents: "1235", unpriced: 0 }]);
    await rows(db, "select public.pf_set_stock_price('BBB', 4, now())");
    expect((await rows<{ value_cents: string }>(db, "select value_cents::text from public.pf_stock_values() where owner = 'Kid'"))[0].value_cents).toBe("13346");
    await expect(db.query("select public.pf_set_stock_price('AAA', 0)")).rejects.toThrow(/price/);
  });
});

test("only the household sees or prices it, and a removed one can come back", async () => {
  const db = await freshDb();
  await as(db, NATE, () => db.exec(`insert into public.pf_stocks (owner, ticker, shares) values ('Kid', 'AAA', 10);`));
  await as(db, STRANGER, async () => {
    expect(await rows(db, "select * from public.pf_stocks")).toEqual([]);
    await expect(db.query("select public.pf_set_stock_price('AAA', 5)")).rejects.toThrow(/Not allowed/);
  });
  await as(db, NATE, () => db.exec("delete from public.pf_stocks"));
  expect(await rows(db, "select table_name from public.pf_removed")).toEqual([{ table_name: "pf_stocks" }]);
});
