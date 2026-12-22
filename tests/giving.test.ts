import { expect, test } from "vitest";
import { matchPeriods, missedMonthly } from "@/lib/statements";
import { billsDue, monthlyShare, type Bill } from "@/lib/bills";
import { fundPace } from "@/lib/pace";
import type { FundMonth } from "@/lib/types";

const pl = (partner_id: string, start_date: string | null = null, end_date: string | null = null) => ({ partner_id, amount_cents: 5000, start_date, end_date });
const gift = (partner_id: string, gift_date: string) => ({ partner_id, gift_date, amount_cents: 5000 });

test("a missed month shows only for months we have records through", () => {
  const { through, rows } = missedMonthly([pl("a"), pl("b")], [gift("a", "2026-01-10"), gift("a", "2026-02-10"), gift("b", "2026-01-12"), gift("a", "2026-03-10")], [], null, 2026);
  expect(through).toBe("2026-02"); // March is only partly in
  expect(rows.map((r) => [r.partner_id, r.months])).toEqual([["b", ["2026-02"]]]);
});
test("months before a promise starts or after it ends aren't missed", () => {
  const { rows } = missedMonthly([pl("a", "2026-02-01", "2026-02-28"), pl("b")], [gift("b", "2026-01-05"), gift("b", "2026-02-05"), gift("a", "2026-02-07"), gift("b", "2026-03-30")], [], null, 2026);
  expect(rows).toEqual([]);
});
test("a statement a few days early still counts for its payday", () => {
  const rows = matchPeriods(2026, "2026-02-20", [{ pay_date: "2026-01-30" }, { pay_date: "2026-02-13" }]);
  expect(rows.map((r) => !!r.stmt)).toEqual([true, true]);
});

const bill = (x: Partial<Bill>): Bill => ({ id: "1", name: "Water", payee_key: "water", amount_cents: 6000, frequency: "monthly", month_due: null, day_due: 31, fund_id: "f", category_id: null, autopay: false, ...x } as Bill);
test("a bill on the 31st is due on the last day of a short month, and one payment covers one bill", () => {
  const due = billsDue([bill({}), bill({ id: "2" })], [{ payee_key: "water", amount_cents: -6100, tx_date: "2026-02-26" }], "2026-02-01");
  expect(due.map((d) => [d.date, !!d.paid])).toEqual([["2026-02-28", true], ["2026-02-28", false]]);
});
test("a yearly bill costs a twelfth a month", () => { expect(monthlyShare({ frequency: "yearly", amount_cents: 12000 })).toBe(1000); });
test("unpaid bills count against a fund before they arrive", () => {
  const f = { fund_id: "f", budget_cents: 10000, spent_cents: 5000 } as FundMonth;
  const due = billsDue([bill({ amount_cents: 6000 })], [], "2026-02-01");
  expect(fundPace(f, due, true, 28, 28)).toMatchObject({ projected: 11000, billsLeft: 6000, state: "over" });
  expect(fundPace(f, [], true, 28, 28).state).toBe("good");
});
