import { expect, test } from "vitest";
import { parseBankCsv } from "@/lib/bank";

test("Chase card: purchases stay negative, refunds and payments positive", () => {
  const f = parseBankCsv('Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n06/03/2026,06/04/2026,"GROCER, MAIN ST",Groceries,Sale,-42.10,\n06/05/2026,06/06/2026,GROCER RETURN,Groceries,Return,10.00,\n');
  expect(f.bank).toBe("card");
  expect(f.rows.map((r) => [r.date, r.post_date, r.amount_cents, r.description])).toEqual([["2026-06-03", "2026-06-04", -4210, "GROCER, MAIN ST"], ["2026-06-05", "2026-06-06", 1000, "GROCER RETURN"]]);
});
test("two of the same purchase on one day get different keys, and the same file always gives the same keys", () => {
  const csv = "Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n06/03/2026,06/04/2026,COFFEE,Food,Sale,-4.50,\n06/03/2026,06/04/2026,COFFEE,Food,Sale,-4.50,\n";
  const a = parseBankCsv(csv).rows.map((r) => r.key), b = parseBankCsv(csv).rows.map((r) => r.key);
  expect(new Set(a).size).toBe(2);
  expect(a).toEqual(b);
});
test("Schwab: withdrawals negative, deposits positive, pending lines wait", () => {
  const f = parseBankCsv('"Date","Status","Type","CheckNumber","Description","Withdrawal","Deposit","RunningBalance"\n"06/02/2026","Posted","ACH","","PAYROLL","","$1,200.00","$2,000.00"\n"06/03/2026","Posted","CHECK","101","Check","$75.25","","$1,924.75"\n"06/04/2026","Pending","VISA","","STORE","$9.00","","$1,915.75"\n');
  expect(f.rows.map((r) => r.amount_cents)).toEqual([120000, -7525]);
  expect(f.rows[1].memo).toBe("Check 101");
});
test("BluPeak: skips its title lines and uses the real store from the memo", () => {
  const f = parseBankCsv("Account Name : Checking\nAccount Number : 0000\nDate Range : June\nTransaction Number,Date,Description,Memo,Amount Debit,Amount Credit,Balance,Check Number\nT1,6/7/26,ACH Withdrawal,WATER COMPANY 12345678,-60.00,,100.00,\nT2,6/8/26,Deposit,TRANSFER IN,,25.50,125.50,\n");
  expect(f.rows.map((r) => [r.date, r.amount_cents, r.description])).toEqual([["2026-06-07", -6000, "WATER COMPANY"], ["2026-06-08", 2550, "TRANSFER IN"]]);
});
test("anything else is refused", () => { expect(() => parseBankCsv("a,b\n1,2")).toThrow(/doesn't look like/); });
