import type { Fund } from "./types";

// Two budgets for every fund: the working amount we live on now (what the Budget tab paces against)
// and the ideal amount we'd have if support were fully raised. We step from one toward the other.
export type IdealRow = {
  fund: Fund;
  working: number;  // a month, from next month on
  ideal: number;
  gap: number;      // how far the working amount is below the ideal (0 if at or above it)
  auto: boolean;    // follows something else (bills, the tax estimate), so it isn't stepped by hand
  set: boolean;     // an ideal has been typed for it
};

// Funds that belong in a budget: spending funds, personal money included. Held money and income stay out.
export const budgetFunds = (funds: Fund[]) => funds.filter((f) => f.kind === "spending" && !f.archived_at);

// idealTaxes: what Taxes would be on the pay that covers the ideal (from pf_ideal_taxes), or null while it loads.
export function workOutIdeal(funds: Fund[], idealTaxes: number | null) {
  const rows: IdealRow[] = budgetFunds(funds).map((f) => {
    const working = f.monthly_budget_cents;
    const auto = f.slug === "subs" || f.slug === "taxes";
    const ideal = f.slug === "taxes" ? Math.max(working, idealTaxes ?? working) : f.ideal_cents ?? working;
    return { fund: f, working, ideal, gap: Math.max(0, ideal - working), auto, set: f.slug === "taxes" || f.ideal_cents !== null };
  });
  const working = rows.reduce((t, r) => t + r.working, 0);
  const ideal = rows.reduce((t, r) => t + Math.max(r.ideal, r.working), 0);
  // Everything but taxes, which is what pf_ideal_taxes works the taxes out from.
  const idealBeforeTaxes = rows.filter((r) => r.fund.slug !== "taxes").reduce((t, r) => t + Math.max(r.ideal, r.working), 0);
  return {
    rows, working, ideal, idealBeforeTaxes,
    gap: rows.reduce((t, r) => t + r.gap, 0),
    pct: ideal ? Math.min(100, Math.round((100 * working) / ideal)) : 100,
    anySet: rows.some((r) => r.fund.ideal_cents !== null),
  };
}

// The order steps go in: the ranked funds first (1 first), then the rest in fund order.
export const stepOrder = (rows: IdealRow[]) => rows.filter((r) => !r.auto && r.gap > 0)
  .sort((a, b) => (a.fund.ideal_rank ?? 1e9) - (b.fund.ideal_rank ?? 1e9) || a.fund.sort - b.fund.sort);

// With `room` more a month to spend (new support beyond the working budget), which funds step up and by how much.
// Down the order, each fund gets up to its ideal, to the nearest $5 below, so the steps never spend more than the room.
export function nextSteps(rows: IdealRow[], room: number) {
  let left = Math.floor(Math.max(0, room) / 500) * 500;
  const steps: { row: IdealRow; to: number; by: number }[] = [];
  for (const r of stepOrder(rows)) {
    if (left < 500) break;
    const by = Math.min(r.gap, left);
    steps.push({ row: r, to: r.working + by, by });
    left -= by;
  }
  return steps;
}
