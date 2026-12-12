"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@/lib/data";
import { addMonths, money, monthKey, monthLabel } from "@/lib/format";
import { checkup, type Fit } from "@/lib/checkup";
import type { FundMonth } from "@/lib/types";

const FIT_STYLE: Record<Fit["kind"], { bg: string; fg: string }> = {
  fits: { bg: "var(--grn-s)", fg: "var(--grn)" }, over: { bg: "var(--red-s)", fg: "var(--red)" },
  under: { bg: "var(--blu-s)", fg: "var(--blu)" }, new: { bg: "var(--gry-s)", fg: "var(--muted)" },
};

// Budget at a glance: what's left this month, each fund against the month's pace,
// and whether its budget has fit real life over the last 6 months.
export default function Budget() {
  const [month, setMonth] = useState(monthKey());
  const from = addMonths(month, -6);
  const all = useQuery<FundMonth[]>(`fm6:${month}`, (sb) => sb.from("pf_v_fund_months").select("*").gte("month", from).lte("month", month).order("sort"));
  const waiting = useQuery<number>("to_sort_count", async (sb) => {
    const r = await sb.from("pf_transactions").select("id", { count: "exact", head: true }).in("status", ["to_sort", "review"]);
    return { data: r.count ?? 0, error: r.error };
  });
  const rows = useMemo(() => (all.data ?? []).filter((f) => f.month === month), [all.data, month]);
  const history = useMemo(() => {
    const m = new Map<string, FundMonth[]>();
    for (const f of all.data ?? []) if (f.month < month) m.set(f.fund_id, [...(m.get(f.fund_id) ?? []), f]);
    for (const v of m.values()) v.sort((a, b) => a.month.localeCompare(b.month));
    return m;
  }, [all.data, month]);

  const budgeted = rows.filter((f) => f.budget_cents > 0);
  const spent = budgeted.reduce((s, f) => s + Math.max(0, f.spent_cents), 0);
  const budget = budgeted.reduce((s, f) => s + f.budget_cents, 0);
  const left = budget - spent;
  const pace = rows[0]?.pct_month ?? 0;
  const pctSpent = budget ? Math.round((100 * spent) / budget) : 0;
  const current = month === monthKey();
  const mood = left < 0 ? "over budget" : !current ? (pace >= 100 ? "finished under budget 🎉" : "") : pctSpent <= pace + 3 ? "on pace 🎉" : "a little ahead of pace";
  const days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
  const rethink = rows.filter((f) => checkup(history.get(f.fund_id) ?? []).kind !== "fits" && checkup(history.get(f.fund_id) ?? []).kind !== "new").length;

  return (
    <>
      <div className="page-head">
        <div><h1>{monthLabel(month)}</h1></div>
        <div className="btn-row">
          <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">‹</button>
          <button className="btn ghost sm" onClick={() => setMonth(monthKey())}>This month</button>
          <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button>
        </div>
      </div>

      <div className="card" style={{ padding: 18, background: left < 0 ? "linear-gradient(135deg,#B8321F,#D9573F)" : "linear-gradient(135deg,#0F7C6E,#18A08C)", color: "#fff", display: "grid", gap: 8 }}>
        <div style={{ opacity: 0.85, fontSize: 13 }}>{current ? `Day ${Math.round((pace / 100) * days)} of ${days}` : monthLabel(month)}</div>
        <div style={{ fontSize: 38, fontWeight: 800, letterSpacing: -1, lineHeight: 1.1 }}>{left >= 0 ? `${money(left, true)} left` : `${money(-left, true)} over`}</div>
        <div style={{ opacity: 0.9, fontSize: 13 }}>of {money(budget, true)} budgeted{mood ? ` · ${mood}` : ""}</div>
        <div style={{ position: "relative", height: 12, borderRadius: 6, background: "rgba(255,255,255,.25)", marginTop: 4 }}>
          <div style={{ width: `${Math.min(100, pctSpent)}%`, height: "100%", borderRadius: 6, background: "#fff" }} />
          {current && pace > 0 && pace < 100 && <span style={{ position: "absolute", left: `${pace}%`, top: -4, width: 2, height: 20, background: "#fff", borderRadius: 1 }} />}
        </div>
        <div style={{ opacity: 0.85, fontSize: 12 }}>{pctSpent}% spent{current ? ` · ${pace}% of the month gone` : ""}</div>
      </div>

      {!!waiting.data && (
        <div className="banner"><b>{waiting.data} to sort</b><span className="sub">Purchases waiting for a fund and category.</span><Link className="btn sm" href="/budget/sort/">Sort now</Link></div>
      )}
      {rethink > 0 && <p className="small muted" style={{ margin: "4px 2px" }}>{rethink} {rethink === 1 ? "budget doesn't" : "budgets don't"} match how you've really been spending. Look for the red and blue labels below.</p>}

      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
        {rows.map((f) => <FundCard key={f.fund_id} f={f} hist={history.get(f.fund_id) ?? []} pace={current ? pace : 0} />)}
      </div>

      <div className="btn-row" style={{ flexWrap: "wrap" }}><Link className="btn" href="/budget/import/">Add a bank download</Link><Link className="btn" href="/budget/check/">Double-check sorting</Link><Link className="btn" href="/budget/wars/">⚔️ Wars</Link></div>
      {all.error && <p className="small" style={{ color: "var(--red)" }}>{all.error}</p>}
    </>
  );
}

function FundCard({ f, hist, pace }: { f: FundMonth; hist: FundMonth[]; pace: number }) {
  const left = f.budget_cents - f.spent_cents;
  const pct = f.budget_cents ? (100 * f.spent_cents) / f.budget_cents : 0;
  const over = f.budget_cents > 0 && left < 0;
  const done = f.budget_cents > 0 && left === 0;
  const ahead = !over && pace > 0 && pct > pace + 10;
  const color = over ? "var(--red)" : done ? "var(--grn)" : ahead ? "var(--amb)" : f.color ?? "var(--acc)";
  const fit = checkup(hist);
  const st = FIT_STYLE[fit.kind];
  return (
    <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <b style={{ flex: 1, fontSize: 15 }}>{f.icon} {f.name}</b>
        <span className="small muted num">{f.budget_cents ? (over ? `${money(-left, true)} over` : `${money(left, true)} left`) : `${money(f.spent_cents, true)} spent`}</span>
      </div>
      <div style={{ position: "relative", height: 12, borderRadius: 6, background: "var(--gry-s)" }}>
        <div style={{ width: `${Math.min(100, Math.max(0, pct))}%`, height: "100%", borderRadius: 6, background: color }} />
        {pace > 0 && pace < 100 && <span title="Where you'd be at an even pace" style={{ position: "absolute", left: `${pace}%`, top: -4, width: 2, height: 20, background: "var(--fg)", opacity: 0.55, borderRadius: 1 }} />}
      </div>
      <div className="small muted num">{money(f.spent_cents, true)} of {money(f.budget_cents, true)}{ahead ? " · ahead of pace" : done ? " · all used ✓" : ""}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <Spark hist={hist} />
        <span className="small" style={{ background: st.bg, color: st.fg, fontWeight: 700, padding: "3px 8px", borderRadius: 99, whiteSpace: "nowrap" }}
          title={fit.suggest !== null ? `Usual month: about ${money(fit.suggest, true)}` : undefined}>
          {fit.text}{fit.suggest !== null ? ` (usually ${money(fit.suggest, true)})` : ""}
        </span>
      </div>
    </div>
  );
}

// Last 6 months spent (line) against the budget (dashed).
function Spark({ hist }: { hist: FundMonth[] }) {
  if (hist.length < 2) return <div style={{ flex: 1 }} />;
  const W = 120, H = 30;
  const max = Math.max(1, ...hist.map((h) => Math.max(h.spent_cents, h.budget_cents))) * 1.1;
  const x = (i: number) => (i * W) / (hist.length - 1);
  const y = (v: number) => H - (Math.max(0, v) / max) * H + 1;
  const budget = hist[hist.length - 1].budget_cents;
  const label = hist.map((h) => `${h.month.slice(5, 7)}/${h.month.slice(2, 4)}: ${money(h.spent_cents, true)} of ${money(h.budget_cents, true)}`).join("\n");
  return (
    <svg width="100%" height={H + 2} viewBox={`0 0 ${W} ${H + 2}`} preserveAspectRatio="none" style={{ flex: 1, minWidth: 60 }} role="img" aria-label={`Last ${hist.length} months: ${label}`}>
      <title>{label}</title>
      {budget > 0 && <line x1="0" x2={W} y1={y(budget)} y2={y(budget)} stroke="var(--muted)" strokeDasharray="3 3" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      <polyline points={hist.map((h, i) => `${x(i)},${y(h.spent_cents)}`).join(" ")} fill="none" stroke="var(--acc)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}
