export type Fund = { id: string; slug: string; name: string; kind: "spending" | "income" | "transfer" | "held"; monthly_budget_cents: number; carry_over: boolean; color: string | null; icon: string | null; sort: number; archived_at: string | null; spare_rank: number | null; spare_cap_cents: number | null; goal_cents: number | null; opens_month: number | null; personal: boolean; saving: boolean; parent_id: string | null; kept_in: "checking" | "savings"; ideal_cents: number | null; ideal_rank: number | null };
export type Category = { id: string; fund_id: string; name: string; archived_at: string | null; occasion?: boolean };
export type Account = { id: string; name: string; kind: string; last4: string | null; balance_cents: number | null; balance_on: string | null };
export type Tx = {
  id: string; account_id: string | null; tx_date: string; month: string; amount_cents: number; description: string; memo: string | null;
  payee_key: string; fund_id: string | null; category_id: string | null; guess_fund_id: string | null; guess_category_id: string | null;
  status: "to_sort" | "sorted" | "review" | "split"; duplicate_of: string | null; source: string; note: string | null;
  flagged_at?: string | null; flag_note?: string | null; split_of?: string | null;
};
export type FundMonth = { month: string; fund_id: string; slug: string; name: string; color: string | null; icon: string | null; sort: number; budget_cents: number; spent_cents: number; purchases: number; pct_spent: number | null; pct_month: number };
