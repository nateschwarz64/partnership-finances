"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError } from "@/lib/data";
import { money } from "@/lib/format";
import type { Fund, FundMonth } from "@/lib/types";
import Link from "next/link";
import { useQuery } from "@/lib/data";
import { emergencySaved, emergencyTarget, monthSpend } from "@/lib/emergency";

export type GoalBalance = { fund_id: string; put_in_cents: number; spent_cents: number; spent_this_month_cents: number };
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2026, i, 1).toLocaleDateString("en-US", { month: "long" }));
const monthsUntil = (opens: number, now: number) => ((opens - now + 12) % 12) || 12;

// A saving goal: saving quietly most of the year, then open to spend in its month.
export function GoalCard({ f, b, month, onEdit }: { f: Fund; b: GoalBalance | undefined; month: string; onEdit: () => void }) {
  const m = +month.slice(5, 7);
  const anyTime = f.opens_month === null;
  const open = anyTime || f.opens_month === m;
  const balance = (b?.put_in_cents ?? 0) - (b?.spent_cents ?? 0);
  const goal = f.goal_cents ?? 0;
  const pct = goal ? Math.min(100, (100 * Math.max(0, balance)) / goal) : 0;
  const thisMonth = b?.spent_this_month_cents ?? 0;
  const openTotal = balance + thisMonth;
  const spentPct = openTotal > 0 ? Math.min(100, (100 * thisMonth) / openTotal) : 0;
  return (
    <div className="card" style={{ padding: 14, display: "grid", gap: 8, background: open && !anyTime ? "var(--butter)" : undefined, color: open && !anyTime ? "var(--on-pastel)" : undefined }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <b style={{ flex: 1, fontSize: 15 }}>{f.icon} {f.name}</b>
        <span className="small" style={{ background: open && !anyTime ? "#fff" : "var(--acc-s)", color: open && !anyTime ? "#2A2A33" : "var(--fg)", fontWeight: 700, padding: "3px 8px", borderRadius: 99 }}>
          {anyTime ? "Spend any time" : open ? "Open now!" : `Opens in ${MONTHS[(f.opens_month ?? 12) - 1]}`}
        </span>
        <button className="btn ghost sm" onClick={onEdit}>Edit</button>
      </div>
      {anyTime ? (
        <>
          <div style={{ fontSize: 22, fontWeight: 800 }}>{money(Math.max(0, balance), true)} saved</div>
          {goal > 0 && <div style={{ height: 12, borderRadius: 6, background: "var(--gry-s)" }}><div style={{ width: `${pct}%`, height: "100%", borderRadius: 6, background: "var(--acc)" }} /></div>}
          <div className="small muted">{money(f.monthly_budget_cents, true)} added each month{goal > 0 ? ` · goal ${money(goal, true)}` : ""}{thisMonth > 0 ? ` · ${money(thisMonth, true)} spent this month` : ""}{balance < 0 ? ` · ${money(-balance, true)} more than was saved` : ""}</div>
        </>
      ) : open ? (
        <>
          <div style={{ fontSize: 22, fontWeight: 800 }}>{money(Math.max(0, balance), true)} left to spend</div>
          <div style={{ height: 12, borderRadius: 6, background: "var(--acc-s)" }}><div style={{ width: `${spentPct}%`, height: "100%", borderRadius: 6, background: "var(--acc)" }} /></div>
          <div className="small muted">{money(thisMonth, true)} spent so far this month{balance < 0 ? ` · ${money(-balance, true)} more than was saved` : ""}</div>
        </>
      ) : (
        <>
          <div style={{ height: 12, borderRadius: 6, background: "var(--gry-s)" }}><div style={{ width: `${pct}%`, height: "100%", borderRadius: 6, background: "var(--acc)" }} /></div>
          <div className="small muted">{money(Math.max(0, balance), true)} saved{goal ? ` of ${money(goal, true)}` : ""} · {money(f.monthly_budget_cents, true)} a month</div>
          {thisMonth > 0 && <div className="small muted">Dipped in early: {money(thisMonth, true)} this month. That&apos;s fine, it just comes out of what&apos;s saved.</div>}
        </>
      )}
    </div>
  );
}

// Emergency savings: its progress is the real money in the savings accounts (after other goals kept there),
// so it's the same number as on "Where our money is". The monthly set-aside is money to move from checking.
export function EmergencyCard({ f, month, fm, funds, goalBal, onEdit }: { f: Fund; month: string; fm: FundMonth[]; funds: Fund[]; goalBal: GoalBalance[]; onEdit: () => void }) {
  const accts = useQuery<{ kind: string; today_cents: number | null }[]>("accounts_today", (sb) => sb.rpc("pf_account_today"));
  const savings = (accts.data ?? []).filter((a) => a.kind === "savings").reduce((t, a) => t + (a.today_cents ?? 0), 0);
  const others = funds.filter((g) => g.saving && g.slug !== "emergency" && g.kept_in === "savings")
    .reduce((t, g) => { const b = goalBal.find((x) => x.fund_id === g.id); return t + Math.max(0, (b?.put_in_cents ?? 0) - (b?.spent_cents ?? 0)); }, 0);
  const spend = monthSpend(fm, funds);
  const target = emergencyTarget(f, spend);
  const saved = emergencySaved(savings, others, target);
  const row = fm.find((x) => x.fund_id === f.id && x.month === month);
  const toMove = row ? Math.max(0, row.budget_cents - row.spent_cents) : 0;
  const pct = target ? Math.min(100, (100 * saved) / target) : 0;
  return (
    <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <b style={{ flex: 1, fontSize: 15 }}>{f.icon} {f.name}</b>
        <span className="small" style={{ background: saved >= target ? "var(--grn-s)" : "var(--acc-s)", color: saved >= target ? "var(--grn)" : "var(--fg)", fontWeight: 700, padding: "3px 8px", borderRadius: 99 }}>{saved >= target ? "Full ✓" : "Building up"}</span>
        <button className="btn ghost sm" onClick={onEdit}>Edit</button>
      </div>
      <div style={{ fontSize: 22, fontWeight: 800 }}>{money(saved, true)} <span className="small muted" style={{ fontWeight: 600 }}>of {money(target, true)}</span></div>
      <div style={{ height: 12, borderRadius: 6, background: "var(--gry-s)" }}><div style={{ width: `${pct}%`, height: "100%", borderRadius: 6, background: "var(--acc)" }} /></div>
      <div className="small muted">
        {f.goal_cents ? "Your own goal" : `6 months of spending (${money(spend, true)} a month)`}, kept in savings
        {f.monthly_budget_cents ? ` · ${money(f.monthly_budget_cents, true)} set aside each month` : ""}
        {toMove ? ` · ${money(toMove, true)} still to move over this month` : ""}
      </div>
      <Link className="small" href="/budget/money/">Give extra money a job ›</Link>
    </div>
  );
}

export function GoalSheet({ fund, month, onClose }: { fund: Partial<Fund> | null; month: string; onClose: () => void }) {
  const now = +month.slice(5, 7);
  const [name, setName] = useState(fund?.name ?? "");
  const [icon, setIcon] = useState(fund?.icon ?? "🎯");
  const [goal, setGoal] = useState(fund?.goal_cents ? String(fund.goal_cents / 100) : "");
  const [opens, setOpens] = useState(fund?.id ? fund.opens_month ?? 0 : 12);   // 0 = spend any time
  const [monthly, setMonthly] = useState(fund?.monthly_budget_cents ? String(fund.monthly_budget_cents / 100) : "");
  const [thisYear, setThisYear] = useState("");
  const [busy, setBusy] = useState(false);
  const goalC = Math.round(parseFloat(goal.replace(/[$,]/g, "") || "0") * 100);
  const openNow = opens === now;
  const anyTime = opens === 0;
  // Opening this month: save for next year's from next month on.
  const suggest = goalC ? Math.ceil(goalC / (openNow || anyTime ? 12 : monthsUntil(opens, now)) / 500) * 5 : 0;

  async function save() {
    const monthlyC = Math.round(parseFloat((monthly || String(suggest)).replace(/[$,]/g, "") || "0") * 100);
    if (!name.trim()) return toast("Give it a name");
    const emergency = fund?.slug === "emergency";
    const taxes = fund?.slug === "taxes";
    if (!goalC && !monthlyC && !emergency && !taxes) return toast("Add a goal or a monthly amount");
    setBusy(true);
    const sb = supabase();
    const row = { name: name.trim(), icon: icon || "🎯", goal_cents: goalC || null, opens_month: anyTime || emergency ? null : opens, monthly_budget_cents: monthlyC, carry_over: true, saving: true, kind: "spending" };
    let id = fund?.id;
    if (id) {
      // The Taxes amount follows the pay on Overview, so editing here only renames it.
      const { error } = await sb.from("pf_funds").update(taxes ? { name: row.name, icon: row.icon } : row).eq("id", id);
      if (error) { setBusy(false); return toastError(error); }
    } else {
      const slug = `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 20)}-${Math.random().toString(36).slice(2, 6)}`;
      const { data, error } = await sb.from("pf_funds").insert({ ...row, slug, sort: 100 }).select().single();
      if (error) { setBusy(false); return toastError(error); }
      id = (data as Fund).id;
      await sb.from("pf_categories").insert({ fund_id: id, name: name.trim() });
    }
    // Saving starts next month when it opens now; this month gets what you set aside for this year.
    const yearC = Math.round(parseFloat(thisYear.replace(/[$,]/g, "") || "0") * 100);
    if (!fund?.id && openNow) {
      const { error } = await sb.from("pf_budget_months").upsert({ month, fund_id: id, budget_cents: yearC });
      if (error) toastError(error);
    }
    setBusy(false);
    toast(fund?.id ? "Saved" : `${row.icon} ${row.name} is set up`);
    refreshAll(); onClose();
  }
  async function remove() {
    if (!fund?.id || !window.confirm(`Remove ${fund.name}? Past purchases stay where they are.`)) return;
    const { error } = await supabase().from("pf_funds").update({ archived_at: new Date().toISOString() }).eq("id", fund.id);
    if (error) return toastError(error);
    refreshAll(); onClose();
  }

  return (
    <div className="scrim center" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>{fund?.id ? `Edit ${fund.name}` : "New saving goal"}</h2><button className="btn ghost sm" onClick={onClose}>Close</button></header>
        <div className="body">
          <div style={{ display: "flex", gap: 8 }}>
            <label className="small" style={{ width: 70 }}>Icon<input className="input" value={icon} onChange={(e) => setIcon(e.target.value)} /></label>
            <label className="small" style={{ flex: 1 }}>Name<input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Christmas" /></label>
          </div>
          {fund?.slug !== "taxes" && <div style={{ display: "flex", gap: 8 }}>
            <label className="small" style={{ flex: 1 }}>Goal <span className="muted">(optional)</span><input className="input num" inputMode="decimal" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={fund?.slug === "emergency" ? "6 months of spending" : "$0"} /></label>
            {fund?.slug !== "emergency" && <label className="small" style={{ flex: 1 }}>Spend it in<select className="input" value={opens} onChange={(e) => setOpens(+e.target.value)}>
              <option value={0}>Any time</option>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>}
          </div>}
          {fund?.slug === "taxes" ? <div className="small muted">What it sets aside each month is worked out from your pay on Home › Our finances, and changes when your pay does.</div>
          : <label className="small">Set aside each month<input className="input num" inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder={suggest ? `$${suggest} (suggested)` : "$0"} /></label>}
          {!fund?.id && openNow && (
            <label className="small">It opens this month. How much can you spend on it this year?
              <input className="input num" inputMode="decimal" value={thisYear} onChange={(e) => setThisYear(e.target.value)} placeholder="$0" />
              <span className="muted">You can also top it up from other funds with spare money.</span>
            </label>
          )}
          {fund?.slug === "emergency" ? <div className="small muted">Leave the goal blank to keep it at 6 months of spending, so it follows your budget. What you set aside each month is money to move from checking to savings.</div>
          : <div className="small muted">It never shows as running ahead. Spending from it early is fine: it just comes out of what&apos;s saved.</div>}
        </div>
        <footer>{fund?.id && fund.slug !== "emergency" && fund.slug !== "taxes" && <button className="btn" style={{ marginRight: "auto" }} onClick={remove}>Remove</button>}<button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={busy} onClick={save}>Save</button></footer>
      </div>
    </div>
  );
}
