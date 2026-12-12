"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@/lib/data";
import { addMonths, money, monthKey, monthLabel } from "@/lib/format";
import { FundRing } from "@/components/ui";
import type { FundMonth } from "@/lib/types";

export default function Budget() {
  const [month, setMonth] = useState(monthKey());
  const funds = useQuery<FundMonth[]>(`fm:${month}`, (sb) => sb.from("pf_v_fund_months").select("*").eq("month", month).order("sort"));
  const waiting = useQuery<number>("to_sort_count", async (sb) => {
    const r = await sb.from("pf_transactions").select("id", { count: "exact", head: true }).in("status", ["to_sort", "review"]);
    return { data: r.count ?? 0, error: r.error };
  });
  const rows = funds.data ?? [];
  const spent = rows.reduce((s, f) => s + f.spent_cents, 0);
  const budget = rows.reduce((s, f) => s + f.budget_cents, 0);

  return (
    <>
      <div className="page-head">
        <div><h1>{monthLabel(month)}</h1><p className="muted">{money(spent, true)} spent{budget ? ` of ${money(budget, true)} budgeted` : ""}</p></div>
        <div className="btn-row">
          <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">‹</button>
          <button className="btn ghost sm" onClick={() => setMonth(monthKey())}>This month</button>
          <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button>
        </div>
      </div>
      {!!waiting.data && (
        <div className="banner"><b>{waiting.data} to sort</b><span className="sub">Purchases waiting for a fund and category.</span><Link className="btn sm" href="/budget/sort/">Sort now</Link></div>
      )}
      <div className="grid g4">
        {rows.map((f) => {
          const left = f.budget_cents - f.spent_cents;
          return (
            <div key={f.fund_id} className="card" style={{ display: "flex", gap: 12, alignItems: "center", padding: 14 }}>
              <FundRing pct={f.pct_spent} pace={f.pct_month} color={f.color ?? "var(--acc)"} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800 }}>{f.icon} {f.name}</div>
                <div className="small muted num">
                  {f.budget_cents ? (left >= 0 ? `${money(left, true)} left of ${money(f.budget_cents, true)}` : `${money(-left, true)} over ${money(f.budget_cents, true)}`) : `${money(f.spent_cents, true)} spent`}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="btn-row"><Link className="btn" href="/budget/import/">Add a bank download</Link><Link className="btn" href="/budget/check/">Double-check sorting</Link><Link className="btn" href="/budget/wars/">⚔️ Wars</Link></div>
      {funds.error && <p className="small" style={{ color: "var(--red)" }}>{funds.error}</p>}
    </>
  );
}
