import type { Due } from "./bills";
import type { Fund, FundMonth } from "./types";

export type Pace = { state: "none" | "good" | "tight" | "over" | "done"; projected: number; billsLeft: number; billsLeftCount: number };

// Is a fund on pace to finish the month within budget, once the bills still to come are counted?
// Everyday spending so far is spread over the month (at least a week, so day 1 isn't wild).
export function fundPace(f: FundMonth, due: Due[], current: boolean, elapsed: number, days: number): Pace {
  const mine = due.filter((d) => d.bill.fund_id === f.fund_id);
  const unpaid = mine.filter((d) => !d.paid);
  const billsLeft = current ? unpaid.reduce((s, d) => s + d.bill.amount_cents, 0) : 0;
  const paidBills = mine.filter((d) => d.paid).reduce((s, d) => s + -d.paid!.amount_cents, 0);
  const everyday = Math.max(0, f.spent_cents - paidBills);
  const projected = current ? f.spent_cents + Math.round((everyday / Math.max(elapsed, 7)) * (days - elapsed)) + billsLeft : f.spent_cents;
  const base = { projected, billsLeft, billsLeftCount: current ? unpaid.length : 0 };
  if (!f.budget_cents) return { ...base, state: "none" };
  if (f.spent_cents > f.budget_cents || projected > f.budget_cents * 1.05) return { ...base, state: "over" };
  if (f.spent_cents >= f.budget_cents && !billsLeft) return { ...base, state: "done" };
  if (projected > f.budget_cents * 0.95) return { ...base, state: "tight" };
  return { ...base, state: "good" };
}

// The funds judged on pace, on Budget and on Home alike. Saving goals and personal money have their own places and never "run ahead",
// moving more to Savings is good, and Subscriptions can also spend what it carried in for yearly renewals.
export const pacedFunds = (rows: FundMonth[], funds: Fund[], subsCarried: number) => {
  const own = new Set(funds.filter((f) => f.saving || f.personal).map((f) => f.id));
  return rows.filter((f) => !own.has(f.fund_id) && f.slug !== "save")
    .map((f) => (f.slug === "subs" ? { ...f, budget_cents: Math.max(0, f.budget_cents + subsCarried) } : f));
};
