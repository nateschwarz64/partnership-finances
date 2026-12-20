"use client";
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@/lib/data";
import { addMonths, money, monthKey, monthLabel } from "@/lib/format";
import { checkup, type Fit } from "@/lib/checkup";
import { billsDue, billWindow, type Bill, type BillLine } from "@/lib/bills";
import type { Fund, FundMonth } from "@/lib/types";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast } from "@/lib/data";
import { coverFrom, planClose, round5Down, round5Up, type Move, type Slack } from "@/lib/moves";
import { MoveSheet, type Option } from "@/components/MoveSheet";
import { GiftCardsToUse, type GiftCard } from "@/components/GiftCards";
import { GoalCard, GoalSheet, type GoalBalance } from "@/components/Goals";
import { PersonalCard, type PersonalBalance } from "@/components/Personal";
type SubsBalance = { fund_id: string; carried_cents: number; budget_cents: number; spent_cents: number };

type MoveRow = { id: string; from_fund: string; to_fund: string; amount_cents: number; kind: string; note: string | null; created_at: string };

type Pace = { state: "none" | "good" | "tight" | "over" | "done"; projected: number; billsLeft: number; billsLeftCount: number };
const STATE: Record<Pace["state"], { fg: string; bg: string }> = {
  good: { fg: "var(--grn)", bg: "var(--grn-s)" }, tight: { fg: "var(--blu)", bg: "var(--blu-s)" },
  over: { fg: "var(--amb)", bg: "var(--amb-s)" }, done: { fg: "var(--grn)", bg: "var(--grn-s)" }, none: { fg: "var(--muted)", bg: "var(--gry-s)" },
};
const FIT_FG: Record<Fit["kind"], string> = { fits: "var(--grn)", over: "var(--amb)", under: "var(--blu)", new: "var(--muted)" };

// Each fund on its own: is it on pace to finish the month within budget, once the bills
// still to come are counted? No pooled "left" total, so one fund's slack doesn't look spendable elsewhere.
export default function Budget() {
  const [month, setMonth] = useState(monthKey());
  const current = month === monthKey();
  const all = useQuery<FundMonth[]>(`fm6:${month}`, (sb) => sb.from("pf_v_fund_months").select("*").gte("month", addMonths(month, -6)).lte("month", month).order("sort"));
  const bills = useQuery<Bill[]>("bills", (sb) => sb.from("pf_bills").select("*").is("archived_at", null).order("day_due"));
  const [w0, w1] = billWindow(month, addMonths);
  const lines = useQuery<BillLine[]>(`bill_lines:${month}`, (sb) => sb.from("pf_transactions").select("payee_key,amount_cents,tx_date").lt("amount_cents", 0).is("split_of", null).gte("tx_date", w0).lte("tx_date", w1));
  const fundList = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const moves = useQuery<MoveRow[]>(`moves:${month}`, (sb) => sb.from("pf_budget_moves").select("*").eq("month", month).order("created_at"));
  const [sheet, setSheet] = useState<null | { kind: "move" | "cover"; fund: string }>(null);
  const [closing, setClosing] = useState(false);
  const held = useQuery<{ fund_id: string; balance_cents: number }[]>("held_balances", (sb) => sb.from("pf_v_held_balances").select("fund_id,balance_cents"));
  const giftCards = useQuery<GiftCard[]>("gift_cards_unused", (sb) => sb.from("pf_gift_cards").select("*").is("used_up_on", null).order("given_on"));
  const toThank = useQuery<number>("held_to_thank", async (sb) => { const r = await sb.from("pf_fund_gifts").select("id", { count: "exact", head: true }).is("thanked_at", null); return { data: r.count ?? 0, error: r.error }; });
  const [goalEdit, setGoalEdit] = useState<Partial<Fund> | null>(null);
  const goalBal = useQuery<GoalBalance[]>(`goals:${month}`, (sb) => sb.rpc("pf_goal_balances", { p_month: month }));
  const personalBal = useQuery<PersonalBalance[]>(`personal:${month}`, (sb) => sb.rpc("pf_personal_balances", { p_month: month }));
  const subsBal = useQuery<SubsBalance[]>(`subs:${month}`, (sb) => sb.rpc("pf_subscriptions_balance", { p_month: month }));
  const waiting = useQuery<number>("to_sort_count", async (sb) => {
    const r = await sb.from("pf_transactions").select("id", { count: "exact", head: true }).in("status", ["to_sort", "review"]);
    return { data: r.count ?? 0, error: r.error };
  });

  // Saving goals, personal money and subscriptions get their own sections: no pace warnings, and their leftovers never pool.
  const goalIds = useMemo(() => new Set((fundList.data ?? []).filter((f) => f.saving || f.personal).map((f) => f.id)), [fundList.data]);
  const goals = (fundList.data ?? []).filter((f) => f.saving);
  const personal = (fundList.data ?? []).filter((f) => f.personal);
  // Subscriptions keeps what it doesn't spend (yearly renewals are saved for monthly), so its budget includes what carried in.
  const subsCarried = subsBal.data?.[0]?.carried_cents ?? 0;
  // Savings / Investments gets its own box in the Savings section: moving more there is good, never "running ahead".
  const rows = useMemo(() => (all.data ?? []).filter((f) => f.month === month && !goalIds.has(f.fund_id) && f.slug !== "save")
    .map((f) => (f.slug === "subs" ? { ...f, budget_cents: Math.max(0, f.budget_cents + subsCarried) } : f)), [all.data, month, goalIds, subsCarried]);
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

  // Spare money a fund can safely give: during the month only once its bills are paid and we're
  // halfway through, keeping a small cushion; after the month, whatever was left.
  const fundById = new Map((fundList.data ?? []).map((f) => [f.id, f]));
  const spareOf = (f: FundMonth, p: Pace) => {
    if (!f.budget_cents) return 0;
    if (!current) return Math.max(0, f.budget_cents - f.spent_cents);
    if (elapsed < 15 || p.billsLeft > 0) return 0;
    return round5Down(Math.max(0, f.budget_cents - p.projected - Math.max(f.budget_cents * 0.05, 1000)));
  };
  const needOf = (f: FundMonth, p: Pace) => !f.budget_cents ? 0 : round5Up(Math.max(0, (current ? p.projected : f.spent_cents) - f.budget_cents));
  const spare: Slack[] = paces.map(({ f, p }) => ({ fund: fundById.get(f.fund_id)!, cents: spareOf(f, p) })).filter((x) => x.fund && x.cents >= 1000);
  const spending = (fundList.data ?? []).filter((f) => f.kind === "spending" && !f.personal && f.slug !== "subs");
  const opt = (f: Fund): Option => { const sp = spare.find((x) => x.fund.id === f.id); return { fund: f, hint: sp ? `${money(sp.cents, true)} spare` : f.spare_rank ? `#${f.spare_rank} on spare list` : undefined }; };

  // Month-end close: offered for past months and the last 3 days, until it's been done.
  const canClose = (!current || elapsed >= days - 2) && month >= addMonths(monthKey(), -2) && !(moves.data ?? []).some((m) => m.kind === "close");
  const closePlan: Move[] = useMemo(() => {
    if (!canClose || !fundList.data) return [];
    const left: Slack[] = paces.map(({ f, p }) => ({ fund: fundById.get(f.fund_id)!, cents: current ? round5Down(Math.max(0, f.budget_cents - p.projected)) : Math.max(0, f.budget_cents - f.spent_cents) })).filter((x) => x.fund);
    const over: Slack[] = paces.map(({ f, p }) => ({ fund: fundById.get(f.fund_id)!, cents: needOf(f, p) })).filter((x) => x.fund && x.cents > 0);
    return planClose(left, over, fundList.data);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canClose, fundList.data, all.data, due]);
  async function approveClose() {
    const { error } = await supabase().rpc("pf_move_money", { p_month: month, p_kind: "close", p_moves: closePlan });
    if (error) return toast(error.message);
    toast("Month closed. Leftovers moved."); setClosing(false); refreshAll();
  }
  async function undo(id: string) {
    const { error } = await supabase().rpc("pf_undo_move", { p_id: id });
    if (error) return toast(error.message);
    toast("Move undone"); refreshAll();
  }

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
      <Link className="btn" style={{ justifySelf: "start" }} href={`/budget/purchases/${month === monthKey() ? "" : `?month=${month}`}`}>🧾 All transactions</Link>

      <div className={`block ${allGood ? "b-euc" : "b-butter"}`} style={{ padding: 18, gap: 6 }}>
        <div style={{ opacity: 0.85, fontSize: 13 }}>{current ? `Day ${elapsed} of ${days}` : "How the month ended"}</div>
        <div style={{ fontFamily: "var(--font-head), var(--font-ui), sans-serif", letterSpacing: "-.02em", fontSize: 28, fontWeight: 800, lineHeight: 1.15 }}>
          {current ? (allGood ? "Every fund is on pace 🎉" : `Mostly on track · ${heading.length} ${heading.length === 1 ? "fund is" : "funds are"} running a little ahead`) : (allGood ? "Every fund stayed in budget 🎉" : `${onPace} of ${budgeted.length} funds stayed in budget`)}
        </div>
        <div style={{ opacity: 0.92, fontSize: 14 }}>
          {onPace} of {budgeted.length} on pace{heading.length ? ` · keep an eye on ${heading.map((x) => x.f.name).join(", ")}` : ""}
        </div>
        {current && billsToCome.length > 0 && (
          <Link href="/budget/bills/" style={{ color: "inherit", fontSize: 13, fontWeight: 600, textDecoration: "underline" }}>
            {billsToCome.length} {billsToCome.length === 1 ? "bill" : "bills"} still to come · {money(billsToCome.reduce((s, d) => s + d.bill.amount_cents, 0), true)} (already counted below)
          </Link>
        )}
      </div>

      {!!waiting.data && (
        <div className="banner"><b>{waiting.data} to sort</b><span className="sub">Sort these first so every fund is up to date.</span><Link className="btn sm" href="/budget/sort/">Sort now</Link></div>
      )}

      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
        {paces.map(({ f, p }) => <Fragment key={f.fund_id}><FundCard f={f} p={p} fit={checkup(history.get(f.fund_id) ?? [])} pacePct={current ? Math.round((100 * elapsed) / days) : 0} current={current}
          spare={spare.find((x) => x.fund.id === f.fund_id)?.cents ?? 0} need={needOf(f, p)}
          onMove={() => setSheet({ kind: "move", fund: f.fund_id })} onCover={() => setSheet({ kind: "cover", fund: f.fund_id })} />
          {/* Personal money is shown right under its parent (Fun), but each line keeps its own amount and rollover. */}
          {personal.some((x) => x.parent_id === f.fund_id) && <PersonalCard parent={fundById.get(f.fund_id)} funds={personal.filter((x) => x.parent_id === f.fund_id)} balances={personalBal.data ?? []} month={month} current={current} />}
        </Fragment>)}
      </div>

      {personal.some((x) => !x.parent_id) && <PersonalCard funds={personal.filter((x) => !x.parent_id)} balances={personalBal.data ?? []} month={month} current={current} />}

      <h3 style={{ marginTop: 6 }}>🐷 Savings</h3>
      {(() => {
        const mine = (all.data ?? []).filter((x) => x.month === month);
        const save = mine.filter((x) => x.slug === "save");
        const moved = save.reduce((t, x) => t + x.spent_cents, 0);
        const planned = save.reduce((t, x) => t + x.budget_cents, 0);
        const setAside = mine.filter((x) => goals.some((g) => g.id === x.fund_id)).reduce((t, x) => t + x.budget_cents, 0);
        return (
          <div className="card" style={{ padding: 12, display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Link href={`/budget/purchases/?fund=${save[0]?.fund_id ?? ""}&month=${month}`} style={{ flex: 1, minWidth: 140, color: "inherit", textDecoration: "none" }}><div className="small muted">{current ? "Moved to savings & investments so far" : "Moved to savings & investments"} ›</div><b className="num" style={{ fontSize: 18 }}>{money(moved, true)}</b>{planned > 0 && <span className="small muted"> of {money(planned, true)} planned</span>}</Link>
            <div style={{ flex: 1, minWidth: 140 }}><div className="small muted">Set aside for saving goals</div><b className="num" style={{ fontSize: 18 }}>{money(setAside, true)}</b></div>
          </div>
        );
      })()}
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <div className="small muted" style={{ flex: 1 }}>Saving up for things</div>
        <button className="btn sm" onClick={() => setGoalEdit({})}>+ Saving goal</button>
      </div>
      {goals.length ? (
        <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
          {goals.map((g) => <GoalCard key={g.id} f={g} b={goalBal.data?.find((x) => x.fund_id === g.id)} month={month} onEdit={() => setGoalEdit(g)} />)}
        </div>
      ) : <div className="small muted">For things like Christmas, trips or a car: save a set amount each month, and spend it when the time comes.</div>}
      {(fundList.data ?? []).filter((f) => f.kind === "held").map((f) => (
        <Link key={f.id} href="/budget/held/" className="card" style={{ padding: 14, display: "flex", alignItems: "center", gap: 10, color: "inherit", textDecoration: "none" }}>
          <span style={{ fontSize: 24 }}>{f.icon}</span>
          <div style={{ flex: 1 }}><b>{f.name}</b><div className="small muted">{money(held.data?.find((h) => h.fund_id === f.id)?.balance_cents ?? 0, true)} set aside in checking for her{toThank.data ? ` · ${toThank.data} thank-you${toThank.data === 1 ? "" : "s"} to send` : ""}</div></div>
          <span className="btn sm">Open</span>
        </Link>
      ))}
      {giftCards.data && <GiftCardsToUse cards={giftCards.data} onChange={() => giftCards.reload()} />}
      {goalEdit && <GoalSheet fund={goalEdit.id ? goalEdit : null} month={month} onClose={() => setGoalEdit(null)} />}

      {closePlan.length > 0 && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 8, border: "2px solid var(--acc)" }}>
          <b>Close {monthLabel(month)}</b>
          <div className="small muted">Leftovers go where you decided ahead of time. Look it over, then approve.</div>
          {closePlan.map((m, i) => <div key={i} className="small">{fundById.get(m.from)?.icon} {fundById.get(m.from)?.name} → {fundById.get(m.to)?.icon} {fundById.get(m.to)?.name}: <b>{money(m.amount_cents, true)}</b> <span className="muted">({m.note})</span></div>)}
          {!closing ? <div className="btn-row"><button className="btn pri" onClick={() => setClosing(true)}>Approve</button><Link className="btn" href="/budget/plan/">Change the order</Link></div>
            : <div className="btn-row"><button className="btn pri" onClick={approveClose}>Yes, move {money(closePlan.reduce((s, m) => s + m.amount_cents, 0), true)}</button><button className="btn" onClick={() => setClosing(false)}>Not yet</button></div>}
        </div>
      )}

      {!!moves.data?.length && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 6 }}>
          <b>Money moved this month</b>
          {moves.data.map((m) => (
            <div key={m.id} className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span style={{ flex: 1 }}>{money(m.amount_cents, true)} {fundById.get(m.from_fund)?.name} → {fundById.get(m.to_fund)?.name}{m.note ? <span className="muted"> · {m.note}</span> : null}{m.kind === "close" ? <span className="muted"> · month-end</span> : null}</span>
              <button className="btn ghost sm" onClick={() => undo(m.id)}>Undo</button>
            </div>
          ))}
        </div>
      )}

      {sheet && (() => {
        const target = fundById.get(sheet.fund);
        if (!target) return null;
        if (sheet.kind === "cover") {
          const src = coverFrom(spare.filter((x) => x.fund.id !== target.id));
          const others = spending.filter((f) => f.id !== target.id && !src.some((x) => x.fund.id === f.id));
          const p = paces.find((x) => x.f.fund_id === target.id)!;
          return <MoveSheet title={`Top up ${target.name}`} month={month} kind="cover" amount={needOf(p.f, p.p)}
            intro={src.length ? "Funds with room to spare are listed first." : "No fund has clear room to spare yet, so pick one to take from."}
            from={[...src.map((x) => opt(x.fund)), ...others.map(opt)]} to={[opt(target)]} toId={target.id} onClose={() => setSheet(null)} />;
        }
        const dest = [...spending.filter((f) => f.spare_rank !== null).sort((a, b) => a.spare_rank! - b.spare_rank!), ...spending.filter((f) => f.spare_rank === null)].filter((f) => f.id !== target.id);
        return <MoveSheet title={`Move spare from ${target.name}`} month={month} kind="move" amount={spare.find((x) => x.fund.id === target.id)?.cents ?? 0}
          intro="Your spare-money order is listed first." from={[opt(target)]} fromId={target.id} to={dest.map(opt)} onClose={() => setSheet(null)} />;
      })()}

      <div className="btn-row" style={{ flexWrap: "wrap" }}><Link className="btn" href="/budget/plan/">Spare-money order</Link><Link className="btn" href="/budget/import/">Add a bank download</Link><Link className="btn" href="/budget/amazon/">🛒 Amazon orders</Link><Link className="btn" href="/budget/check/">Double-check sorting</Link><Link className="btn" href="/budget/bills/">📅 Bills</Link><Link className="btn" href="/budget/subscriptions/">🔄 Subscriptions</Link><Link className="btn" href="/budget/utilities/">💡 Utilities</Link><Link className="btn" href="/budget/wars/">⚔️ Wars</Link></div>
      {all.error && <p className="small" style={{ color: "var(--red)" }}>{all.error}</p>}
    </>
  );
}

function FundCard({ f, p, fit, pacePct, current, spare, need, onMove, onCover }: { f: FundMonth; p: Pace; fit: Fit; pacePct: number; current: boolean; spare: number; need: number; onMove: () => void; onCover: () => void }) {
  const b = f.budget_cents;
  const st = STATE[p.state];
  const spentPct = b ? Math.min(100, (100 * f.spent_cents) / b) : 0;
  const billPct = b ? Math.min(100 - spentPct, (100 * p.billsLeft) / b) : 0;
  const verdict = !b ? `${money(f.spent_cents, true)} spent · no budget`
    : p.state === "done" ? "All used ✓"
    : f.spent_cents > b ? `${money(f.spent_cents - b, true)} past budget`
    : !current ? `Finished ${money(b - f.spent_cents, true)} under`
    : p.state === "over" ? `Running a little ahead · about ${money(p.projected - b, true)}`
    : p.state === "tight" ? "Close, but on track"
    : "On pace";
  return (
    <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Link href={`/budget/purchases/?fund=${f.fund_id}&month=${f.month}`} style={{ flex: 1, fontSize: 15, fontWeight: 700, color: "inherit" }}>{f.icon} {f.name} <span className="muted small">›</span></Link>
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
      {(need > 0 || spare > 0) && (
        <div className="btn-row">
          {need > 0 && <button className="btn sm" onClick={onCover}>Top up from another fund</button>}
          {spare > 0 && <button className="btn sm" onClick={onMove}>Move spare ({money(spare, true)})</button>}
        </div>
      )}
      {fit.kind !== "new" && fit.kind !== "fits" && (
        <div className="small" style={{ color: FIT_FG[fit.kind] }}>
          {fit.kind === "over" ? "This budget usually runs a bit short" : "This budget is usually more than you need"}: {fit.text.split(" · ")[0].toLowerCase()}{fit.suggest !== null ? `, a typical month is ${money(fit.suggest, true)}` : ""}.
        </div>
      )}
    </div>
  );
}
