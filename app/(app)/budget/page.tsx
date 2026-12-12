"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@/lib/data";
import { addMonths, money, monthKey, monthLabel } from "@/lib/format";
import { checkup, type Fit } from "@/lib/checkup";
import { billsDue, billWindow, type Bill, type BillLine } from "@/lib/bills";
import type { FundMonth } from "@/lib/types";

type Pace = { state: "none" | "good" | "tight" | "over" | "done"; projected: number; billsLeft: number; billsLeftCount: number };
const STATE: Record<Pace["state"], { fg: string; bg: string }> = {
  good: { fg: "var(--grn)", bg: "var(--grn-s)" }, tight: { fg: "var(--amb)", bg: "var(--amb-s)" },
  over: { fg: "var(--red)", bg: "var(--red-s)" }, done: { fg: "var(--grn)", bg: "var(--grn-s)" }, none: { fg: "var(--muted)", bg: "var(--gry-s)" },
};
const FIT_FG: Record<Fit["kind"], string> = { fits: "var(--grn)", over: "var(--red)", under: "var(--blu)", new: "var(--muted)" };

// Each fund on its own: is it on pace to finish the month within budget, once the bills
// still to come are counted? No pooled "left" total, so one fund's slack doesn't look spendable elsewhere.
export default function Budget() {
  const [month, setMonth] = useState(monthKey());
  const current = month === monthKey();
  const all = useQuery<FundMonth[]>(`fm6:${month}`, (sb) => sb.from("pf_v_fund_months").select("*").gte("month", addMonths(month, -6)).lte("month", month).order("sort"));
  const bills = useQuery<Bill[]>("bills", (sb) => sb.from("pf_bills").select("*").is("archived_at", null).order("day_due"));
  const [w0, w1] = billWindow(month, addMonths);
  const lines = useQuery<BillLine[]>(`bill_lines:${month}`, (sb) => sb.from("pf_transactions").select("payee_key,amount_cents,tx_date").lt("amount_cents", 0).is("split_of", null).gte("tx_date", w0).lte("tx_date", w1));
  const waiting = useQuery<number>("to_sort_count", async (sb) => {
    const r = await sb.from("pf_transactions").select("id", { count: "exact", head: true }).in("status", ["to_sort", "review"]);
    return { data: r.count ?? 0, error: r.error };
  });

  const rows = useMemo(() => (all.data ?? []).filter((f) => f.month === month), [all.data, month]);
  const history = useMemo(() => {
    const m = new Map<string, FundMonth[]>();
    for (const f of all.data ?? []) if (f.month < month) m.set(f.fund_id, [...(m.get(f.fund_id) ?? []), f]);
    return m;
  }, [all.data, month]);
  const due = useMemo(() => billsDue(bills.data ?? [], lines.data ?? [], month), [bills.data, lines.data, month]);

  const days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
  const elapsed = current ? new Date().getDate() : days;

  const pace = (f: FundMonth): Pace => {
    const mine = due.filter((d) => d.bill.fund_id === f.fund_id);
    const unpaid = mine.filter((d) => !d.paid);
    const billsLeft = current ? unpaid.reduce((s, d) => s + d.bill.amount_cents, 0) : 0;
    const paidBills = mine.filter((d) => d.paid).reduce((s, d) => s + -d.paid!.amount_cents, 0);
    // Everyday spending so far, spread over the month (at least a week, so day 1 isn't wild), plus bills still to come.
    const everyday = Math.max(0, f.spent_cents - paidBills);
    const projected = current ? f.spent_cents + Math.round((everyday / Math.max(elapsed, 7)) * (days - elapsed)) + billsLeft : f.spent_cents;
    const base = { projected, billsLeft, billsLeftCount: current ? unpaid.length : 0 };
    if (!f.budget_cents) return { ...base, state: "none" };
    if (f.spent_cents > f.budget_cents || projected > f.budget_cents * 1.05) return { ...base, state: "over" };
    if (f.spent_cents >= f.budget_cents && !billsLeft) return { ...base, state: "done" };
    if (projected > f.budget_cents * 0.95) return { ...base, state: "tight" };
    return { ...base, state: "good" };
  };
  const paces = rows.map((f) => ({ f, p: pace(f) }));
  const budgeted = paces.filter((x) => x.p.state !== "none");
  const onPace = budgeted.filter((x) => x.p.state === "good" || x.p.state === "done").length;
  const heading = budgeted.filter((x) => x.p.state === "over");
  const billsToCome = due.filter((d) => !d.paid);
  const allGood = budgeted.length > 0 && !heading.length;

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

      <div className="card" style={{ padding: 18, color: "#fff", display: "grid", gap: 6, background: allGood ? "linear-gradient(135deg,#0F7C6E,#18A08C)" : "linear-gradient(135deg,#9A4A00,#C26A12)" }}>
        <div style={{ opacity: 0.85, fontSize: 13 }}>{current ? `Day ${elapsed} of ${days}` : "How the month ended"}</div>
        <div style={{ fontSize: 30, fontWeight: 800, lineHeight: 1.15 }}>
          {current ? (allGood ? "Every fund is on pace 🎉" : `${heading.length} ${heading.length === 1 ? "fund is" : "funds are"} heading over`) : (allGood ? "Every fund stayed in budget 🎉" : `${heading.length} ${heading.length === 1 ? "fund" : "funds"} went over`)}
        </div>
        <div style={{ opacity: 0.92, fontSize: 14 }}>
          {onPace} of {budgeted.length} on pace{heading.length ? ` · watch ${heading.map((x) => x.f.name).join(", ")}` : ""}
        </div>
        {current && billsToCome.length > 0 && (
          <Link href="/budget/bills/" style={{ color: "#fff", fontSize: 13, opacity: 0.92, textDecoration: "underline" }}>
            {billsToCome.length} {billsToCome.length === 1 ? "bill" : "bills"} still to come · {money(billsToCome.reduce((s, d) => s + d.bill.amount_cents, 0), true)} (already counted below)
          </Link>
        )}
      </div>

      {!!waiting.data && (
        <div className="banner"><b>{waiting.data} to sort</b><span className="sub">Sort these first so every fund is up to date.</span><Link className="btn sm" href="/budget/sort/">Sort now</Link></div>
      )}

      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
        {paces.map(({ f, p }) => <FundCard key={f.fund_id} f={f} p={p} fit={checkup(history.get(f.fund_id) ?? [])} pacePct={current ? Math.round((100 * elapsed) / days) : 0} current={current} />)}
      </div>

      <div className="btn-row" style={{ flexWrap: "wrap" }}><Link className="btn" href="/budget/import/">Add a bank download</Link><Link className="btn" href="/budget/check/">Double-check sorting</Link><Link className="btn" href="/budget/bills/">📅 Bills</Link><Link className="btn" href="/budget/wars/">⚔️ Wars</Link></div>
      {all.error && <p className="small" style={{ color: "var(--red)" }}>{all.error}</p>}
    </>
  );
}

function FundCard({ f, p, fit, pacePct, current }: { f: FundMonth; p: Pace; fit: Fit; pacePct: number; current: boolean }) {
  const b = f.budget_cents;
  const st = STATE[p.state];
  const spentPct = b ? Math.min(100, (100 * f.spent_cents) / b) : 0;
  const billPct = b ? Math.min(100 - spentPct, (100 * p.billsLeft) / b) : 0;
  const verdict = !b ? `${money(f.spent_cents, true)} spent · no budget`
    : p.state === "done" ? "All used ✓"
    : f.spent_cents > b ? `Over by ${money(f.spent_cents - b, true)}`
    : !current ? `Finished ${money(b - f.spent_cents, true)} under`
    : p.state === "over" ? `Heading over by about ${money(p.projected - b, true)}`
    : p.state === "tight" ? "Tight, but on track"
    : "On pace";
  return (
    <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <b style={{ flex: 1, fontSize: 15 }}>{f.icon} {f.name}</b>
        <span className="small" style={{ background: st.bg, color: st.fg, fontWeight: 700, padding: "3px 8px", borderRadius: 99, whiteSpace: "nowrap" }}>{verdict}</span>
      </div>
      {b > 0 && (
        <div style={{ position: "relative", height: 12, borderRadius: 6, background: "var(--gry-s)", display: "flex", overflow: "visible" }}>
          <div style={{ width: `${spentPct}%`, background: st.fg, borderRadius: billPct ? "6px 0 0 6px" : 6 }} />
          {billPct > 0 && <div title="Bills still to come" style={{ width: `${billPct}%`, borderRadius: "0 6px 6px 0", background: `repeating-linear-gradient(135deg, ${st.fg} 0 3px, transparent 3px 6px)`, opacity: 0.6 }} />}
          {pacePct > 0 && pacePct < 100 && <span title="An even pace through the month" style={{ position: "absolute", left: `${pacePct}%`, top: -4, width: 2, height: 20, background: "var(--fg)", opacity: 0.5, borderRadius: 1 }} />}
        </div>
      )}
      {b > 0 && (
        <div className="small muted num">
          {money(f.spent_cents, true)} of {money(b, true)} spent
          {p.billsLeftCount ? ` · ${money(p.billsLeft, true)} in bills to come` : ""}
          {current && p.state !== "done" ? ` · likely ends near ${money(p.projected, true)}` : ""}
        </div>
      )}
      {fit.kind !== "new" && fit.kind !== "fits" && (
        <div className="small" style={{ color: FIT_FG[fit.kind] }}>
          {fit.kind === "over" ? "This budget is usually too small" : "This budget is usually more than you need"}: {fit.text.split(" · ")[0].toLowerCase()}{fit.suggest !== null ? `, a typical month is ${money(fit.suggest, true)}` : ""}.
        </div>
      )}
    </div>
  );
}
