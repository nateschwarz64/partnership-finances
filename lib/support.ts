"use client";
import { useQuery } from "./data";
import { addMonths, monthKey } from "./format";
import { activePledge, pname, today, type Partner, type Pledge } from "./partners";

// One place that works out partner support, so Partners, Our finances and Year in review always agree.
// AIMS is the organization, not a partner: what it gives is shown on its own and never counts as partner giving.
export const isAims = (p: Pick<Partner, "first_name" | "last_name">) => pname(p).toUpperCase() === "AIMS";
export const aimsIdsOf = (partners: Pick<Partner, "id" | "first_name" | "last_name">[]) => new Set(partners.filter(isAims).map((p) => p.id));

export type SupportSettings = { support_goal_cents: number; support_tax_pct: number; support_fee_pct: number };
export type SupportInput = {
  pledges: Pick<Pledge, "partner_id" | "amount_cents" | "start_date" | "end_date">[];
  aimsIds: Set<string>;
  settings: SupportSettings;
  budgetNeed: number;   // this month's fund budgets added up
  housing: number;      // clergy housing allowance a month (no income tax on it)
  on?: string;          // the day to count promises on
};

export function workOutSupport({ pledges, aimsIds, settings, budgetNeed, housing, on = today() }: SupportInput) {
  const tax = Number(settings.support_tax_pct ?? 0), fee = Number(settings.support_fee_pct ?? 10);
  const active = pledges.filter((p) => activePledge(p as Pledge, on));
  const sum = (rows: { amount_cents: number }[]) => rows.reduce((t, p) => t + p.amount_cents, 0);
  const fromPartners = active.filter((p) => !aimsIds.has(p.partner_id));
  const pledged = sum(fromPartners);
  // AIMS's own monthly money is added to the pay after the fee, so partners only need to cover the rest.
  const aimsMonthly = sum(active.filter((p) => aimsIds.has(p.partner_id)));
  // Taxes come out after the pay, on everything except the housing allowance.
  const afterTax = (pay: number) => pay - (tax / 100) * Math.max(0, pay - housing);
  const payFor = (takeHome: number) => (takeHome <= housing ? takeHome : (takeHome - (tax / 100) * housing) / (1 - tax / 100));
  // What partners need to promise to cover the budget, to the nearest $5.
  const needed = Math.max(0, Math.round((payFor(budgetNeed) - aimsMonthly) / (1 - fee / 100) / 500) * 500);
  // Aim for the saved goal, kept apart from the budget: the budget is what we spend, the goal is what we
  // need partners to promise (it can cover spending the budget doesn't). No goal saved: what the budget needs.
  const target = settings.support_goal_cents > 0 ? settings.support_goal_cents : needed;
  return {
    tax, fee, housing, budgetNeed, pledged, aimsMonthly, target, afterTax, needed,
    monthlyIds: new Set(fromPartners.map((p) => p.partner_id)),
    toRaise: Math.max(0, target - pledged),
    // The paycheck if every promise comes in.
    promisedPay: Math.round(afterTax(pledged * (1 - fee / 100) + aimsMonthly)),
  };
}

// The same numbers for any page. `now` is null until everything it needs has loaded.
export function useSupport() {
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const pledges = useQuery<Pledge[]>("pledges_all", (sb) => sb.from("pf_pledges").select("*"));
  const settings = useQuery<SupportSettings>("support_goal", (sb) => sb.from("pf_settings").select("support_goal_cents,support_tax_pct,support_fee_pct").eq("id", 1).single());
  const budgets = useQuery<{ budget_cents: number }[]>(`fund_budgets:${monthKey()}`, (sb) => sb.from("pf_v_fund_months").select("budget_cents").eq("month", monthKey()));
  // Clergy housing allowance (typed in More > Our finances).
  const housing = useQuery<{ monthly_gross_cents: number }[]>("income_sources_housing", (sb) => sb.from("pf_income_sources").select("monthly_gross_cents").eq("kind", "housing_allowance").is("archived_at", null));
  const aimsIds = aimsIdsOf(partners.data ?? []);
  const ready = partners.data && pledges.data && settings.data && budgets.data && housing.data;
  const now = ready ? workOutSupport({
    pledges: pledges.data!, aimsIds, settings: settings.data!,
    budgetNeed: budgets.data!.reduce((s, b) => s + (b.budget_cents ?? 0), 0),
    housing: housing.data!.reduce((t, x) => t + x.monthly_gross_cents, 0),
  }) : null;
  return { partners, pledges, settings, aimsIds, now };
}

// Personal support: what partners have given each month, never counting AIMS's own money. Newest month first.
export type GivingMonth = { month: string; given_cents: number; gifts: number; givers: number };
export function givingTotals(rows: GivingMonth[], m = monthKey()) {
  const at = (k: string) => rows.find((r) => r.month === k)?.given_cents ?? 0;
  const year = m.slice(0, 4);
  return {
    thisMonth: at(m), lastMonth: at(addMonths(m, -1)), lastMonthKey: addMonths(m, -1), year,
    thisYear: rows.filter((r) => r.month.startsWith(year)).reduce((t, r) => t + Number(r.given_cents), 0),
    allTime: rows.reduce((t, r) => t + Number(r.given_cents), 0),
    since: rows.length ? rows[rows.length - 1].month : null,
  };
}
export function usePartnerGiving() {
  return useQuery<GivingMonth[]>("partner_giving_months", (sb) => sb.rpc("pf_partner_giving_months"));
}
