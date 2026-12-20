import type { Fund, FundMonth } from "./types";

export const EMERGENCY_MONTHS = 6;

// A month of everyday spending: every fund's budget except money set aside for savings and saving goals.
export const monthSpend = (fm: FundMonth[], funds: Fund[]) =>
  fm.filter((f) => f.slug !== "save" && !funds.find((x) => x.id === f.fund_id)?.saving).reduce((t, f) => t + f.budget_cents, 0);

// Emergency savings: its own goal if set, otherwise 6 months of spending (so it follows the budget).
export const emergencyTarget = (f: Fund | undefined, spend: number) => f?.goal_cents || EMERGENCY_MONTHS * spend;

// What the savings accounts hold toward it: whatever isn't already another saving goal's, up to the target.
export const emergencySaved = (savingsTotal: number, otherGoals: number, target: number) =>
  Math.max(0, Math.min(target, savingsTotal - otherGoals));
