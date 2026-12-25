"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@/lib/data";
import { addMonths, money, monthKey, monthLabel } from "@/lib/format";
import { workOutIdeal } from "@/lib/ideal";
import type { Fund, FundMonth } from "@/lib/types";

// The standard "budget vs actual" view, with the ideal beside it: one row per fund.
// Budget, Spent and Left judge the month; Ideal and Gap only show how far the budget is from where we want it.
const COLS = ["Budget", "Spent", "Left", "Ideal", "Gap"] as const;
const grid: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 4, textAlign: "right" };

export default function Compare() {
  const [month, setMonth] = useState(monthKey());
  const fm = useQuery<FundMonth[]>(`fm:${month}`, (sb) => sb.from("pf_v_fund_months").select("*").eq("month", month).order("sort"));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const base = workOutIdeal(funds.data ?? [], null);
  const taxes = useQuery<number>(`ideal_taxes:${base.idealBeforeTaxes}`, (sb) => sb.rpc("pf_ideal_taxes", { p_spending: base.idealBeforeTaxes }));
  const ideal = new Map(workOutIdeal(funds.data ?? [], taxes.data).rows.map((r) => [r.fund.id, r.ideal]));
  const loaded = fm.data && funds.data && taxes.data !== null;

  const rows = (fm.data ?? []).map((f) => {
    const id = Math.max(ideal.get(f.fund_id) ?? f.budget_cents, 0);
    return { f, left: f.budget_cents - f.spent_cents, ideal: id, gap: Math.max(0, id - f.budget_cents) };
  }).filter((r) => r.f.budget_cents || r.f.spent_cents || r.ideal);
  const sum = (k: "budget" | "spent" | "ideal" | "gap") => rows.reduce((t, r) => t + (k === "budget" ? r.f.budget_cents : k === "spent" ? r.f.spent_cents : r[k]), 0);
  const m$ = (c: number) => money(c, true);

  return (
    <>
      <div className="page-head">
        <div><h1>Budget, spent &amp; ideal</h1><p className="muted">{monthLabel(month)}</p></div>
        <div className="btn-row">
          <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">‹</button>
          <button className="btn ghost sm" onClick={() => setMonth(monthKey())}>This month</button>
          <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button>
        </div>
      </div>
      <p className="small muted" style={{ marginTop: -6 }}><b>Budget, Spent, Left</b>: how each fund is doing this month. <b>Ideal, Gap</b>: what we&apos;d budget once support is fully raised, and how far off we are. Nothing is ever &quot;over&quot; against the ideal.</p>

      <div className="card" style={{ padding: "8px 12px", fontSize: 13 }}>
        <div className="small muted" style={{ ...grid, fontWeight: 700, padding: "4px 0 8px", borderBottom: "1px solid var(--line)", position: "sticky", top: 0, background: "var(--card, var(--bg))" }}>
          {COLS.map((c, i) => <span key={c} style={i === 3 ? { borderLeft: "1px solid var(--line)" } : undefined}>{c}</span>)}
        </div>
        {!loaded ? <div className="small muted" style={{ padding: 12 }}>Adding it up…</div> : rows.map(({ f, left, ideal: id, gap }) => (
          <Link key={f.fund_id} href={`/budget/purchases/?fund=${f.fund_id}&month=${month}`} style={{ display: "grid", gap: 2, padding: "8px 0", borderBottom: "1px solid var(--line)", color: "inherit", textDecoration: "none" }}>
            <b style={{ fontSize: 14 }}>{f.icon} {f.name}</b>
            <div className="num" style={grid}>
              <span>{m$(f.budget_cents)}</span>
              <span>{m$(f.spent_cents)}</span>
              <span style={{ color: left < 0 ? "var(--amb)" : "var(--grn)", fontWeight: 700 }}>{left < 0 ? `−${m$(-left)}` : m$(left)}</span>
              <span className="muted" style={{ borderLeft: "1px solid var(--line)" }}>{m$(id)}</span>
              <span className="muted">{gap ? `+${m$(gap)}` : "✓"}</span>
            </div>
          </Link>
        ))}
        {loaded && (
          <div style={{ display: "grid", gap: 2, padding: "8px 0 4px" }}>
            <b style={{ fontSize: 14 }}>All funds</b>
            <div className="num" style={{ ...grid, fontWeight: 700 }}>
              <span>{m$(sum("budget"))}</span><span>{m$(sum("spent"))}</span><span className="muted" style={{ fontWeight: 400 }}>—</span>
              <span style={{ borderLeft: "1px solid var(--line)" }}>{m$(sum("ideal"))}</span><span>+{m$(sum("gap"))}</span>
            </div>
          </div>
        )}
      </div>
      <p className="small muted">Left isn&apos;t added up on purpose: each fund&apos;s money stays in that fund. Orange means a fund went past its budget. Tap a fund to see what was spent.</p>
      <div className="btn-row"><Link className="btn" href="/budget/ideal/">🌱 Ideal budget</Link><Link className="btn ghost" href="/budget/">Back to Budget</Link></div>
    </>
  );
}
