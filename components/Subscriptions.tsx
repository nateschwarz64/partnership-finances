"use client";
import Link from "next/link";
import { money, shortDate } from "@/lib/format";
import { monthlyShare, nextDue, type Bill } from "@/lib/bills";
import type { Fund } from "@/lib/types";

export type SubsBalance = { fund_id: string; carried_cents: number; budget_cents: number; spent_cents: number };

const daysUntil = (iso: string, today: string) => Math.round((Date.parse(iso) - Date.parse(today)) / 86400000);

// Subscriptions on the Budget page: the monthly amount is the total of what you pay (yearly ones as a
// monthly share), and what isn't spent stays in the fund so a yearly renewal is already covered.
export function SubscriptionsCard({ fund, bills, balance, month, current }: { fund: Fund; bills: Bill[]; balance: SubsBalance | undefined; month: string; current: boolean }) {
  const mine = bills.filter((b) => b.fund_id === fund.id);
  const carried = balance?.carried_cents ?? 0;
  const thisMonth = balance?.budget_cents ?? 0;
  const spent = balance?.spent_cents ?? 0;
  const available = carried + thisMonth;
  const left = available - spent;
  const pct = available > 0 ? Math.min(100, (100 * Math.max(0, spent)) / available) : spent > 0 ? 100 : 0;
  const color = left < 0 ? "var(--amb)" : "var(--grn)";
  const today = new Date().toLocaleDateString("en-CA");
  const soon = mine.map((b) => ({ b, date: nextDue(b, today) })).filter((x) => daysUntil(x.date, today) <= 30).sort((a, b) => a.date.localeCompare(b.date));
  return (
    <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Link href={`/budget/purchases/?fund=${fund.id}&month=${month}`} style={{ flex: 1, fontSize: 15, fontWeight: 700, color: "inherit" }}>{fund.icon} {fund.name} <span className="muted small">›</span></Link>
        {available > 0 || spent > 0 ? <b className="num" style={{ color }}>{left < 0 ? `${money(-left, true)} more than set aside` : `${money(left, true)} set aside`}</b> : null}
      </div>
      <div className="small muted">
        {mine.length ? `${mine.length} ${mine.length === 1 ? "subscription" : "subscriptions"} · ${money(mine.reduce((s, b) => s + monthlyShare(b), 0), true)} a month, yearly ones counted as a monthly share` : "No subscriptions listed yet. Add them and the monthly amount follows."}
      </div>
      {available > 0 && (
        <>
          <div style={{ height: 10, borderRadius: 5, background: "var(--gry-s)" }}><div style={{ width: `${pct}%`, height: "100%", borderRadius: 5, background: color }} /></div>
          <div className="small muted num">
            {money(thisMonth, true)} this month
            {carried > 0 ? ` + ${money(carried, true)} saved from before` : carried < 0 ? ` − ${money(-carried, true)} short from before` : ""}
            {` · ${money(spent, true)} paid`}
          </div>
        </>
      )}
      {left < 0 && current && <div className="small muted">Something renewed before its share had built up, or a subscription isn&apos;t listed yet. It evens out over the next months.</div>}
      {current && soon.length > 0 && (
        <div className="small" style={{ display: "grid", gap: 2 }}>
          <b>Renewing in the next 30 days</b>
          {soon.slice(0, 4).map(({ b, date }) => <div key={b.id} style={{ display: "flex", gap: 8 }}><span style={{ flex: 1 }}>{b.name}</span><span className="muted">{shortDate(date)}</span><span className="num">{money(b.amount_cents)}</span></div>)}
        </div>
      )}
      <div className="btn-row"><Link className="btn sm" href="/budget/subscriptions/">{mine.length ? "See all subscriptions" : "Add subscriptions"}</Link></div>
    </div>
  );
}
