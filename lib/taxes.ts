"use client";
import { useEffect } from "react";
import { useQuery } from "./data";
import { supabase } from "./supabase";

export type TaxEstimate = { year: number; pay_cents: number; housing_cents: number; std_deduction_cents: number; self_employment: boolean; self_employment_cents: number; taxable_cents: number; federal_before_credit_cents: number; children: number; child_credit_cents: number; federal_cents: number; state_cents: number; total_cents: number; monthly_cents: number; federal_quarter_cents: number; state_quarter_cents: number };

// The tax estimate and the Taxes fund that saves for it. Home uses this too, so the fund keeps up without opening Our finances.
export function useTaxes() {
  const tax = useQuery<TaxEstimate>("tax_estimate", (sb) => sb.rpc("pf_tax_estimate"));
  const taxFund = useQuery<{ monthly_budget_cents: number } | null>("tax_fund", (sb) => sb.from("pf_funds").select("monthly_budget_cents").eq("slug", "taxes").is("archived_at", null).maybeSingle());
  // A new tax year (January) changes the estimate with nothing else edited: bring the Taxes fund along.
  useEffect(() => {
    if (!tax.data || !taxFund.data || taxFund.data.monthly_budget_cents === tax.data.monthly_cents) return;
    (async () => { const { error } = await supabase().rpc("pf_refresh_taxes"); if (!error) taxFund.reload(); })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tax.data, taxFund.data]);
  return { tax, taxFund };
}
