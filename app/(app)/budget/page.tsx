"use client";
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@/lib/data";
import { addMonths, money, monthKey, monthLabel } from "@/lib/format";
import { checkup, type Fit } from "@/lib/checkup";
import { billsDue, billWindow, type Bill, type BillLine } from "@/lib/bills";
import type { Fund, FundMonth } from "@/lib/types";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError } from "@/lib/data";
import { coverFrom, round5Down, round5Up, type Slack } from "@/lib/moves";
import { fundPace, pacedFunds, type Pace } from "@/lib/pace";
import { workOutIdeal } from "@/lib/ideal";
import { MoveSheet, type Option } from "@/components/MoveSheet";
import { GiftCardHint, GiftCardsToUse, type GiftCard } from "@/components/GiftCards";
import { EmergencyCard, GoalCard, GoalSheet, type GoalBalance } from "@/components/Goals";
import { PersonalCard, PersonalLines, type PersonalBalance } from "@/components/Personal";
type SubsBalance = { fund_id: string; carried_cents: number; budget_cents: number; spent_cents: number };

type MoveRow = { id: string; from_fund: string | null; to_fund: string; amount_cents: number; kind: string; note: string | null; created_at: string };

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
  const held = useQuery<{ fund_id: string; balance_cents: number }[]>("held_balances", (sb) => sb.from("pf_v_held_balances").select("fund_id,balance_cents"));
  const giftCards = useQuery<GiftCard[]>("gift_cards_unused", (sb) => sb.from("pf_gift_cards").select("*").is("used_up_on", null).order("given_on"));
  const toThank = useQuery<number>("held_to_thank", async (sb) => { const r = await sb.from("pf_fund_gifts").select("id", { count: "exact", head: true }).is("thanked_at", null); return { data: r.count ?? 0, error: r.error }; });
  const [goalEdit, setGoalEdit] = useState<Partial<Fund> | null>(null);
  const goalBal = useQuery<GoalBalance[]>(`goals:${month}`, (sb) => sb.rpc("pf_goal_balances", { p_month: month }));
  const personalBal = useQuery<PersonalBalance[]>(`personal:${month}`, (sb) => sb.rpc("pf_personal_balances", { p_month: month }));
  const subsBal = useQuery<SubsBalance[]>(`subs:${month}`, (sb) => sb.rpc("pf_subscriptions_balance", { p_month: month }));
  // How close the working budget is to our ideal (the Ideal budget page has the details).
  const idealBase = workOutIdeal(fundList.data ?? [], null);
  const idealTaxes = useQuery<number>(`ideal_taxes:${idealBase.idealBeforeTaxes}`, (sb) => sb.rpc("pf_ideal_taxes", { p_spending: idealBase.idealBeforeTaxes }));
  const ideal = workOutIdeal(fundList.data ?? [], idealTaxes.data);
  const waiting = useQuery<number>("to_sort_count", async (sb) => {
    const r = await sb.from("pf_transactions").select("id", { count: "exact", head: true }).in("status", ["to_sort", "review"]);
    return { data: r.count ?? 0, error: r.error };
  });

  // Saving goals, personal money and subscriptions get their own sections: no pace warnings, and their leftovers never pool.
  const goals = (fundList.data ?? []).filter((f) => f.saving);
  const personal = (fundList.data ?? []).filter((f) => f.personal);
  const subsCarried = subsBal.data?.[0]?.carried_cents ?? 0;
  const rows = useMemo(() => pacedFunds((all.data ?? []).filter((f) => f.month === month), fundList.data ?? [], subsCarried), [all.data, fundList.data, month, subsCarried]);
  const history = useMemo(() => {
    const m = new Map<string, FundMonth[]>();
    for (const f of all.data ?? []) if (f.month < month) m.set(f.fund_id, [...(m.get(f.fund_id) ?? []), f]);
    return m;
  }, [all.data, month]);
  const due = useMemo(() => billsDue(bills.data ?? [], lines.data ?? [], month), [bills.data, lines.data, month]);

  const days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
  const elapsed = current ? new Date().getDate() : days;

  const pace = (f: FundMonth): Pace => fundPace(f, due, current, elapsed, days);
  const paces = rows.map((f) => ({ f, p: pace(f) }));
  const budgeted = paces.filter((x) => x.p.state !== "none");
  const onPace = budgeted.filter((x) => x.p.state === "good" || x.p.state === "done").length;
  const heading = budgeted.filter((x) => x.p.state === "over");
  const billsToCome = due.filter((d) => !d.paid);
  // The headline needs the funds, this month's spending and the bills; until then it would be a guess.
  const loaded = all.data && fundList.data && bills.data && lines.data;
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
  const opt = (f: Fund): Option => { const sp = spare.find((x) => x.fund.id === f.id); return { fund: f, hint: sp ? `${money(sp.cents, true)} spare` : f.spare_rank ? `#${f.spare_rank} for extra money` : undefined }; };

  async function undo(id: string) {
    const { error } = await supabase().rpc("pf_undo_move", { p_id: id });
    if (error) return toastError(error);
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
      <div className="btn-row" style={{ flexWrap: "wrap" }}><Link className="btn" href={`/budget/purchases/${month === monthKey() ? "" : `?month=${month}`}`}>🧾 All transactions</Link><Link className="btn" href="/budget/money/">💵 Where our money is</Link></div>

      <div className={`block ${allGood || !loaded ? "b-euc" : "b-butter"}`} style={{ padding: 18, gap: 6 }}>
        <div style={{ opacity: 0.85, fontSize: 13 }}>{current ? `Day ${elapsed} of ${days}` : "How the month ended"}</div>
        <div style={{ fontFamily: "var(--font-head), var(--font-ui), sans-serif", letterSpacing: "-.02em", fontSize: 28, fontWeight: 800, lineHeight: 1.15 }}>
          {!loaded ? "Adding it up…" : !budgeted.length ? "No budget set for this month" : current ? (allGood ? "Every fund is on pace 🎉" : `Mostly on track · ${heading.length} ${heading.length === 1 ? "fund is" : "funds are"} running a little ahead`) : (allGood ? "Every fund stayed in budget 🎉" : `${onPace} of ${budgeted.length} funds stayed in budget`)}
        </div>
        <div style={{ opacity: 0.92, fontSize: 14 }}>
          {loaded && budgeted.length > 0 && <>{onPace} of {budgeted.length} on pace</>}{heading.length ? ` · keep an eye on ${heading.map((x) => x.f.name).join(", ")}` : ""}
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

      <div className="stack">
        {paces.map(({ f, p }) => <Fragment key={f.fund_id}><FundCard f={f} p={p} fit={checkup(history.get(f.fund_id) ?? [])} pacePct={current ? Math.round((100 * elapsed) / days) : 0} current={current}
          need={needOf(f, p)}
          onCover={() => setSheet({ kind: "cover", fund: f.fund_id })}>
          {giftCards.data && <GiftCardHint cards={giftCards.data} slug={f.slug} />}
          {/* Personal money lives inside its parent's card (Fun), but each line keeps its own amount and rollover. */}
          {personal.some((x) => x.parent_id === f.fund_id) && <PersonalLines funds={personal.filter((x) => x.parent_id === f.fund_id)} balances={personalBal.data ?? []} month={month} current={current} />}
        </FundCard></Fragment>)}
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
            <Link href={`/budget/purchases/?fund=${save[0]?.fund_id ?? ""}&month=${month}`} style={{ flex: 1, minWidth: 140, color: "inherit", textDecoration: "none" }}><div className="small muted">{current ? "Moved to savings & investments so far" : "Moved to savings & investments"} ›</div><b className="num" style={{ fontSize: 18 }}>{loaded ? money(moved, true) : "…"}</b>{planned > 0 && <span className="small muted"> of {money(planned, true)} planned</span>}</Link>
            <div style={{ flex: 1, minWidth: 140 }}><div className="small muted">Set aside for saving goals</div><b className="num" style={{ fontSize: 18 }}>{loaded ? money(setAside, true) : "…"}</b></div>
          </div>
        );
      })()}
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <div className="small muted" style={{ flex: 1 }}>Saving up for things</div>
        <button className="btn sm" onClick={() => setGoalEdit({})}>+ Saving goal</button>
      </div>
      {goals.length ? (
        <div className="stack">
          {goals.map((g) => g.slug === "emergency"
            ? <EmergencyCard key={g.id} f={g} month={month} fm={(all.data ?? []).filter((x) => x.month === month)} funds={fundList.data ?? []} goalBal={goalBal.data ?? []} onEdit={() => setGoalEdit(g)} />
            : <GoalCard key={g.id} f={g} b={goalBal.data?.find((x) => x.fund_id === g.id)} month={month} onEdit={() => setGoalEdit(g)} />)}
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

      {!!moves.data?.length && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 6 }}>
          <b>Money moved this month</b>
          {moves.data.map((m) => (
            <div key={m.id} className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span style={{ flex: 1 }}>{money(m.amount_cents, true)} {m.from_fund ? fundById.get(m.from_fund)?.name : "Money with no job"} → {fundById.get(m.to_fund)?.name}{m.note ? <span className="muted"> · {m.note}</span> : null}{m.kind === "close" ? <span className="muted"> · month-end</span> : null}</span>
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
        return null;
      })()}

      {fundList.data && idealTaxes.data !== null && ideal.anySet && (
        <Link href="/budget/ideal/" className="card" style={{ padding: 14, display: "grid", gap: 6, color: "inherit", textDecoration: "none" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}><b style={{ flex: 1 }}>🌱 {ideal.gap ? `Working budget is ${ideal.pct}% of our ideal` : "We're on our ideal budget"}</b><span className="muted">›</span></div>
          <div className="bar"><i style={{ width: `${ideal.pct}%`, background: "var(--grn)" }} /></div>
          <div className="small muted num">{money(ideal.working, true)} a month now · ideal {money(ideal.ideal, true)}</div>
        </Link>
      )}

      <div className="btn-row" style={{ flexWrap: "wrap" }}><Link className="btn" href="/budget/ideal/">🌱 Ideal budget</Link><Link className="btn" href="/budget/plan/">Where extra money goes</Link><Link className="btn" href="/budget/import/">Add a bank download</Link><Link className="btn" href="/budget/amazon/">🛒 Amazon orders</Link><Link className="btn" href="/budget/check/">Double-check sorting</Link><Link className="btn" href="/budget/bills/">📅 Bills</Link><Link className="btn" href="/budget/subscriptions/">🔄 Subscriptions</Link><Link className="btn" href="/budget/utilities/">💡 Utilities</Link><Link className="btn" href="/budget/wars/">⚔️ Wars</Link></div>
    </>
  );
}

function FundCard({ f, p, fit, pacePct, current, need, onCover, children }: { f: FundMonth; p: Pace; fit: Fit; pacePct: number; current: boolean; need: number; onCover: () => void; children?: React.ReactNode }) {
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
    <div className="card" style={{ padding: 14, display: "grid", gap: 8, alignContent: "start" }}>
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
      {/* Spare money isn't moved from here: it shows up on "Where our money is" as money with no job yet. */}
      {need > 0 && <div className="btn-row"><button className="btn sm" onClick={onCover}>Top up from another fund</button></div>}
      {fit.kind !== "new" && fit.kind !== "fits" && (
        <div className="small" style={{ color: FIT_FG[fit.kind] }}>
          {fit.kind === "over" ? "This budget usually runs a bit short" : "This budget is usually more than you need"}: {fit.text.split(" · ")[0].toLowerCase()}{fit.suggest !== null ? `, a typical month is ${money(fit.suggest, true)}` : ""}.
        </div>
      )}
      {children}
    </div>
  );
}
