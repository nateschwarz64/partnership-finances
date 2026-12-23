import { expect, test } from "vitest";
import { aimsIdsOf, workOutSupport, type SupportInput } from "@/lib/support";

const p = (partner_id: string, amount_cents: number, start_date: string | null = null, end_date: string | null = null) => ({ partner_id, amount_cents, start_date, end_date });
const base: SupportInput = {
  pledges: [p("a", 100_00), p("b", 50_00), p("aims", 500_00)], aimsIds: new Set(["aims"]),
  settings: { support_goal_cents: 3000_00, support_tax_pct: 0, support_fee_pct: 10 }, budgetNeed: 2300_00, housing: 0, on: "2026-06-15",
};

test("AIMS is found by name and is never a partner", () => {
  const ids = aimsIdsOf([{ id: "1", first_name: "AIMS", last_name: "" }, { id: "2", first_name: "", last_name: "Aims" }, { id: "3", first_name: "Aimson", last_name: "Example" }]);
  expect([...ids]).toEqual(["1", "2"]);
  const s = workOutSupport(base);
  expect(s.pledged).toBe(150_00);
  expect(s.aimsMonthly).toBe(500_00);
  expect(s.monthlyIds.has("aims")).toBe(false);
});
test("with no saved goal, the goal covers the budget once AIMS's money and its fee are counted", () => {
  const s = workOutSupport({ ...base, settings: { ...base.settings, support_goal_cents: 0 } });
  expect(s.target).toBe(2000_00); // (2300 - 500) / 0.9
  expect(s.needed).toBe(2000_00);
  expect(s.toRaise).toBe(1850_00);
  expect(s.promisedPay).toBe(635_00); // 150 less 10%, plus 500
});
test("promises that ended or haven't started don't count", () => {
  const s = workOutSupport({ ...base, pledges: [p("a", 100_00, null, "2026-06-14"), p("b", 50_00, "2026-06-16"), p("c", 20_00, "2026-06-15", "2026-06-15")] });
  expect(s.pledged).toBe(20_00);
});
test("taxes come out of everything except the housing allowance", () => {
  const s = workOutSupport({ ...base, settings: { ...base.settings, support_tax_pct: 20, support_goal_cents: 0 }, housing: 1000_00 });
  expect(s.afterTax(2000_00)).toBe(1800_00);
  expect(s.afterTax(800_00)).toBe(800_00);
  // Bringing in exactly the goal pays for the budget, to the nearest $5 of promises.
  const pay = s.afterTax(s.target * 0.9 + s.aimsMonthly);
  expect(Math.abs(pay - base.budgetNeed)).toBeLessThanOrEqual(5_00);
});
test("a saved goal is used, kept apart from the budget", () => {
  const s = workOutSupport(base);
  expect(s.target).toBe(3000_00);
  expect(s.needed).toBe(2000_00);
  expect(s.toRaise).toBe(2850_00); // moves as promises come and go
  expect(workOutSupport({ ...base, budgetNeed: 0 }).target).toBe(3000_00);
});
test("once it's covered there's nothing left to raise", () => {
  expect(workOutSupport({ ...base, pledges: [p("a", 9000_00)] }).toRaise).toBe(0);
});
