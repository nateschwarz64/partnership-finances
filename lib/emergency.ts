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

// Emergency savings right now, the same on Budget and Home: what's there, what it's aiming for, and what's still to move over this month.
export function emergencyNow({ f, fm, funds, goalBal, accts }: { f: Fund; fm: FundMonth[]; funds: Fund[]; goalBal: GoalBal[]; accts: { kind: string; today_cents: number | null }[] }) {
  const savings = accts.filter((a) => a.kind === "savings").reduce((t, a) => t + (a.today_cents ?? 0), 0);
  const others = funds.filter((g) => g.saving && g.slug !== "emergency" && g.kept_in === "savings").reduce((t, g) => t + goalSaved(g, goalBal), 0);
  const spend = monthSpend(fm, funds), target = emergencyTarget(f, spend);
  const row = fm.find((x) => x.fund_id === f.id);
  return { spend, target, saved: emergencySaved(savings, others, target), toMove: row ? Math.max(0, row.budget_cents - row.spent_cents) : 0 };
}
type GoalBal = { fund_id: string; put_in_cents: number; spent_cents: number };
// What a saving goal holds: everything set aside for it less what it has paid for.
export const goalSaved = (f: Pick<Fund, "id">, goalBal: GoalBal[]) => { const b = goalBal.find((x) => x.fund_id === f.id); return Math.max(0, (b?.put_in_cents ?? 0) - (b?.spent_cents ?? 0)); };

// What's still to move to savings this month: each fund's part, less what already went over or we said we moved.
export type ToMove = { fund: Fund; cents: number };
export const stillToMove = (fm: FundMonth[], funds: Fund[], moved: { fund_id: string; cents: number }[]): ToMove[] =>
  funds.filter((f) => f.slug === "emergency" || f.slug === "save").map((f) => {
    const row = fm.find((x) => x.fund_id === f.id);
    const done = Math.max(row?.spent_cents ?? 0, moved.find((m) => m.fund_id === f.id)?.cents ?? 0);
    return { fund: f, cents: Math.max(0, (row?.budget_cents ?? 0) - done) };
  }).filter((x) => x.cents > 0);
