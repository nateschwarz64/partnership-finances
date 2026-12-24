"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { addMonths, money, monthKey, shortDate } from "@/lib/format";
import { billsDue, billWindow, type Bill, type BillLine, type Due } from "@/lib/bills";
import { fundPace, type Pace } from "@/lib/pace";
import type { Fund, FundMonth } from "@/lib/types";
import type { GoalBalance } from "@/components/Goals";
import type { PersonalBalance } from "@/components/Personal";
import { emergencySaved, emergencyTarget, monthSpend } from "@/lib/emergency";
import { targets } from "@/lib/moves";
import { Stocks } from "@/components/Stocks";

type Acct = { account_id: string; name: string; kind: "checking" | "savings" | "card"; typed_cents: number | null; typed_on: string | null; since_cents: number; today_cents: number | null };
type Carry = { fund_id: string; carried_cents: number; budget_cents: number; spent_cents: number };
type Where = "checking" | "savings";
type Job = { key: string; icon: string; name: string; cents: number; note?: string; badge?: { text: string; tone: "good" | "watch" }; fund?: Fund };

const STALE_DAYS = 7;
const daysAgo = (d: string) => Math.floor((Date.now() - new Date(`${d}T12:00:00`).getTime()) / 86400000);
const toCents = (s: string) => Math.round(parseFloat(s.replace(/[$,\s]/g, "") || "0") * 100);
const sum = (xs: { cents: number }[]) => xs.reduce((t, x) => t + x.cents, 0);
const PACE_TEXT: Record<Pace["state"], string> = { good: "On pace", tight: "Close, but on track", over: "Running a little ahead", done: "All used ✓", none: "" };

// What to hold for an unpaid bill: the most of its saved amount, the last 3 payments and the same month last year
// (so December's electric during the light show is held at last December's level). Fixed bills come out unchanged.
function holdAmount(d: Due, past: BillLine[]): { cents: number; varies: boolean; why: string } {
  const mine = past.filter((l) => l.payee_key === d.bill.payee_key).sort((a, b) => b.tx_date.localeCompare(a.tx_date));
  const recent = mine.slice(0, 3).map((l) => -l.amount_cents);
  const lastYear = new Date(`${d.date}T12:00:00`); lastYear.setFullYear(lastYear.getFullYear() - 1);
  const ly = mine.filter((l) => Math.abs(Date.parse(`${l.tx_date}T12:00:00`) - lastYear.getTime()) <= 20 * 86400000).map((l) => -l.amount_cents);
  const seen = [...recent, ...ly];
  const varies = seen.length >= 2 && Math.max(...seen) - Math.min(...seen) > Math.max(500, 0.1 * Math.max(...seen));
  const top = Math.max(d.bill.amount_cents, ...seen);
  const why = ly.length && Math.max(...ly) === top ? "last year's bill this month" : "highest recent bill";
  return { cents: varies ? top : d.bill.amount_cents, varies, why };
}

// Every dollar in checking and savings has a job: the card to pay off, what's left in each fund this month,
// saving goals, personal money, money held for her. Only what's left after all of that is free for a one-off.
// Fund leftovers are never added up into a "spare" number.
export default function Money() {
  const month = monthKey();
  const accts = useQuery<Acct[]>("accounts_today", (sb) => sb.rpc("pf_account_today"));
  const fm = useQuery<FundMonth[]>(`fm:${month}`, (sb) => sb.from("pf_v_fund_months").select("*").eq("month", month).order("sort"));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const bills = useQuery<Bill[]>("bills", (sb) => sb.from("pf_bills").select("*").is("archived_at", null).order("day_due"));
  const [w0, w1] = billWindow(month, addMonths);
  const lines = useQuery<BillLine[]>(`bill_lines:${month}`, (sb) => sb.from("pf_transactions").select("payee_key,amount_cents,tx_date").lt("amount_cents", 0).is("split_of", null).gte("tx_date", w0).lte("tx_date", w1));
  const goalBal = useQuery<GoalBalance[]>(`goals:${month}`, (sb) => sb.rpc("pf_goal_balances", { p_month: month }));
  const personalBal = useQuery<PersonalBalance[]>(`personal:${month}`, (sb) => sb.rpc("pf_personal_balances", { p_month: month }));
  const subsBal = useQuery<Carry[]>(`subs:${month}`, (sb) => sb.rpc("pf_subscriptions_balance", { p_month: month }));
  const held = useQuery<{ fund_id: string; balance_cents: number }[]>("held_balances", (sb) => sb.from("pf_v_held_balances").select("fund_id,balance_cents"));
  const aims = useQuery<{ name: string; balance_cents: number | null; balance_on: string | null; monthly_pay_cents: number | null; months: number | null }[]>("aims_buffer", (sb) => sb.rpc("pf_aims_buffer"));
  const toThank = useQuery<number>("held_to_thank", async (sb) => { const r = await sb.from("pf_fund_gifts").select("id", { count: "exact", head: true }).is("thanked_at", null); return { data: r.count ?? 0, error: r.error }; });
  const waiting = useQuery<number>("to_sort_count", async (sb) => {
    const r = await sb.from("pf_transactions").select("id", { count: "exact", head: true }).in("status", ["to_sort", "review"]);
    return { data: r.count ?? 0, error: r.error };
  });

  const [amt, setAmt] = useState("");
  const [what, setWhat] = useState("");
  const [from, setFrom] = useState<Where>("checking");
  const [assign, setAssign] = useState<Where | null>(null);
  const [cushionEdit, setCushionEdit] = useState<string | null>(null);

  const days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
  const elapsed = new Date().getDate();
  const due = useMemo(() => billsDue(bills.data ?? [], lines.data ?? [], month), [bills.data, lines.data, month]);
  // Bills that change month to month (utilities): hold the most it's likely to be until it's paid.
  const keys = due.filter((d) => !d.paid && d.bill.payee_key).map((d) => d.bill.payee_key!).sort();
  const past = useQuery<BillLine[]>(`bill_past:${keys.join(",")}`, (sb) => keys.length
    ? sb.from("pf_transactions").select("payee_key,amount_cents,tx_date").in("payee_key", keys).lt("amount_cents", 0).is("split_of", null).is("duplicate_of", null).gte("tx_date", addMonths(month, -13))
    : Promise.resolve({ data: [], error: null }));
  const holdFor = (d: Due) => holdAmount(d, past.data ?? []);
  const list = funds.data ?? [];
  const fundById = new Map(list.map((f) => [f.id, f]));
  const own = list.filter((f) => f.saving || f.personal || f.slug === "subs");
  // Emergency savings (a Saving up goal) is what savings holds back: 6 months of spending unless they set their own amount.
  const emergency = list.find((f) => f.slug === "emergency");
  const spend = monthSpend(fm.data ?? [], list);
  const cushionSet = emergency?.goal_cents ?? 0;
  const cushion = emergencyTarget(emergency, spend);

  const all = accts.data ?? [];
  const checking = all.filter((a) => a.kind === "checking");
  const savings = all.filter((a) => a.kind === "savings");
  const cards = all.filter((a) => a.kind === "card" && (a.today_cents ?? 0) > 0);
  const total = (xs: Acct[]) => xs.reduce((t, a) => t + (a.today_cents ?? 0), 0);

  // Checking's jobs, in the order money is needed.
  const cardJobs: Job[] = cards.map((a) => ({ key: a.account_id, icon: "💳", name: a.name, cents: a.today_cents!, note: "Already spent, so it comes first" }));
  const fundJobs: Job[] = (fm.data ?? []).filter((f) => !own.some((o) => o.id === f.fund_id)).map((f) => {
    const p = fundPace(f, due, true, elapsed, days);
    const varying = due.filter((d) => d.bill.fund_id === f.fund_id && !d.paid).map((d) => ({ d, hold: holdFor(d) })).filter((x) => x.hold.varies);
    const extra = varying.reduce((t, x) => t + Math.max(0, x.hold.cents - x.d.bill.amount_cents), 0);
    // Keep what's left of the budget; if the fund is running ahead (or a bill may run high), keep what it's likely to need.
    const cents = Math.max(0, f.budget_cents - f.spent_cents, p.projected + extra - f.spent_cents);
    const save = f.slug === "save";
    const note = [save ? "Still to move to savings" : `${money(Math.max(0, f.budget_cents - f.spent_cents), true)} left of ${money(f.budget_cents, true)}`,
      p.billsLeftCount ? `includes ${p.billsLeftCount} ${p.billsLeftCount === 1 ? "bill" : "bills"} still due (${money(p.billsLeft, true)})` : "",
      ...varying.map((x) => `${x.d.bill.name}: about ${money(x.hold.cents, true)} held until it's paid (it changes; ${x.hold.why})`),
      p.state === "over" && p.projected > f.budget_cents ? `likely needs about ${money(p.projected - Math.max(f.budget_cents, f.spent_cents), true)} more` : ""].filter(Boolean).join(" · ");
    return { key: f.fund_id, icon: f.icon ?? "•", name: f.name, cents, note, badge: !save && p.state !== "none" ? { text: PACE_TEXT[p.state], tone: p.state === "over" ? "watch" : "good" } : undefined } as Job;
  }).filter((j) => j.cents > 0);
  const goalJob = (f: Fund): Job => {
    const b = goalBal.data?.find((x) => x.fund_id === f.id);
    const cents = Math.max(0, (b?.put_in_cents ?? 0) - (b?.spent_cents ?? 0));
    return { key: f.id, icon: f.icon ?? "🎯", name: f.name, cents, fund: f, note: f.goal_cents ? `${money(cents, true)} of ${money(f.goal_cents, true)} goal` : "Saved so far",
      badge: f.goal_cents && cents >= f.goal_cents ? { text: "Goal reached ✓", tone: "good" } : undefined };
  };
  const heldJob = (f: Fund): Job => ({ key: f.id, icon: f.icon ?? "🐣", name: f.name, cents: Math.max(0, held.data?.find((h) => h.fund_id === f.id)?.balance_cents ?? 0), fund: f, note: "Held for her, not ours to spend" });
  const goals = list.filter((f) => f.saving && f.slug !== "emergency");
  const helds = list.filter((f) => f.kind === "held");
  const keptIn = (w: Where) => [...goals.filter((f) => f.kept_in === w).map(goalJob), ...helds.filter((f) => f.kept_in === w).map(heldJob)];
  const personalJobs: Job[] = list.filter((f) => f.personal).map((f) => {
    const b = personalBal.data?.find((x) => x.fund_id === f.id);
    return { key: f.id, icon: f.icon ?? "🙂", name: f.name, cents: Math.max(0, b ? b.carried_cents + b.budget_cents - b.spent_cents : 0), note: "Theirs alone, with its own rollover" };
  }).filter((j) => j.cents > 0);
  const subsJobs: Job[] = (subsBal.data ?? []).map((b) => {
    const f = fundById.get(b.fund_id);
    return { key: b.fund_id, icon: f?.icon ?? "🔄", name: f?.name ?? "Subscriptions", cents: Math.max(0, b.carried_cents + b.budget_cents - b.spent_cents), note: "This month's plus what it kept for yearly renewals" };
  }).filter((j) => j.cents > 0);

  // Set aside (or given) to emergency savings this month but not moved over yet.
  const emRow = (fm.data ?? []).find((f) => f.slug === "emergency");
  const toMove: Job[] = emergency && emRow && emRow.budget_cents > emRow.spent_cents
    ? [{ key: emergency.id, icon: emergency.icon ?? "🛟", name: emergency.name, cents: emRow.budget_cents - emRow.spent_cents, note: "Still to move to savings. Sort the transfer to Emergency savings." }] : [];
  const checkingGroups: [string, Job[]][] = [
    ["Card to pay off", cardJobs], ["Left this month in each fund", fundJobs], ["To move to savings", toMove], ["Saving up", keptIn("checking")],
    ["Personal money", personalJobs], ["Subscriptions", subsJobs],
  ];
  const savingsGroups: [string, Job[]][] = [["Saving up", keptIn("savings")]];
  const checkingJobs = checkingGroups.reduce((t, [, js]) => t + sum(js), 0);
  const savingsJobs = savingsGroups.reduce((t, [, js]) => t + sum(js), 0) + cushion;
  // Savings fills its goals first, then the cushion; a cushion still being built isn't "short", just growing.
  const cushionHave = emergencySaved(total(savings), savingsJobs - cushion, cushion);
  const free = { checking: total(checking) - checkingJobs, savings: total(savings) - savingsJobs };

  const missing = [...checking, ...savings, ...all.filter((a) => a.kind === "card")].filter((a) => a.typed_cents === null);
  const stale = [...checking, ...savings, ...all.filter((a) => a.kind === "card")].filter((a) => a.typed_on && daysAgo(a.typed_on) > STALE_DAYS);
  const loading = !accts.data || !fm.data || !funds.data;

  // "Can we do this?": only money with no job counts.
  const want = toCents(amt);
  const other: Where = from === "checking" ? "savings" : "checking";
  const label = what.trim();
  const Where = (w: Where) => w[0].toUpperCase() + w.slice(1);
  const answer = (() => {
    if (want <= 0) return null;
    const f = free[from], o = Math.max(0, free[other]);
    if (want <= f) return { ok: true, head: `${label ? `${label}: yes` : "Yes"}, that fits ✓`, sub: `Every fund, goal${from === "savings" ? " and the emergency savings" : ""} stays whole. ${money(f - want, true)} in ${from} still has no job afterward.` };
    const short = want - Math.max(0, f);
    const dips = from === "savings"
      ? (short <= cushionHave ? `the emergency savings you're building (${money(short, true)})` : `the emergency savings${keptIn("savings").length ? " and saving goals" : ""}`)
      : "money already set aside for this month's funds, bills and goals";
    const tips = [
      o >= want ? `${Where(other)} has ${money(o, true)} with no job, enough for all of it.`
        : f > 0 && o >= short ? `Or split it: ${money(f, true)} from ${from} and ${money(short, true)} from ${other}.` : "",
      "If a payday is coming, check again after it lands.",
    ].filter(Boolean);
    const have = f < 0 ? `${Where(from)} is already ${money(-f, true)} short of its jobs, so nothing is free right now.` : `${Where(from)} has ${money(f, true)} with no job, ${money(short, true)} less than that.`;
    return { ok: false, head: `${label ? `${label}: not` : "Not"} without dipping into ${dips}`, sub: `${have} ${tips.join(" ")}` };
  })();

  async function moveTo(f: Fund, w: Where) {
    const { error } = await supabase().from("pf_funds").update({ kept_in: w }).eq("id", f.id);
    if (error) return toastError(error);
    toast(`${f.name} now counts in ${w}`); funds.reload(); refreshAll();
  }
  async function saveCushion(cents: number) {
    if (!emergency) return;
    const { error } = await supabase().from("pf_funds").update({ goal_cents: cents > 0 ? cents : null }).eq("id", emergency.id);
    if (error) return toastError(error);
    setCushionEdit(null); funds.reload(); refreshAll();
  }

  // A suggested split of money with no job, down "Where extra money goes" (each up to its limit, and a goal up to what it still needs).
  const plan = (w: Where): { fund: Fund; cents: number }[] => {
    let left = Math.floor(Math.max(0, free[w]) / 100) * 100;
    return targets(list).filter((f) => w === "checking" || (f.saving && f.kept_in === "savings" && f.slug !== "emergency")).map((f) => {
      const room = f.slug === "emergency" ? Math.max(0, cushion - cushionHave - sum(toMove))
        : f.saving && f.goal_cents ? Math.max(0, f.goal_cents - (goalJob(f).cents)) : Number.MAX_SAFE_INTEGER;
      const cents = Math.floor(Math.min(left, room, f.spare_cap_cents ?? Number.MAX_SAFE_INTEGER) / 100) * 100;
      left -= cents;
      return { fund: f, cents };
    });
  };

  const jobRow = (j: Job, where?: Where) => (
    <div key={j.key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--line)" }}>
      <span style={{ fontSize: 20, width: 26, textAlign: "center" }}>{j.icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <b>{j.name}</b>
          {j.badge && <span className="small" style={{ background: j.badge.tone === "good" ? "var(--grn-s)" : "var(--amb-s)", color: j.badge.tone === "good" ? "var(--grn)" : "var(--amb)", fontWeight: 700, padding: "1px 8px", borderRadius: 99 }}>{j.badge.text}</span>}
        </div>
        {j.note && <div className="small muted">{j.note}</div>}
        {j.fund && where && <button className="btn ghost sm" style={{ padding: 0, minHeight: 0 }} onClick={() => moveTo(j.fund!, where === "checking" ? "savings" : "checking")}>Kept in {where === "checking" ? "savings" : "checking"} instead?</button>}
      </div>
      <b className="num">{money(j.cents, true)}</b>
    </div>
  );

  const accountCard = (w: Where, accts: Acct[], groups: [string, Job[]][], jobsTotal: number) => {
    const f = free[w];
    return (
      <div className="card" style={{ padding: 14, display: "grid", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
          <h2 style={{ flex: 1, margin: 0 }}>{w === "checking" ? "🏦 Checking" : "🐷 Savings"}</h2>
          <b className="num" style={{ fontSize: 22 }}>{money(total(accts), true)}</b>
        </div>
        <div className="small muted" style={{ display: "grid", gap: 2 }}>
          {accts.map((a) => <div key={a.account_id}>{a.name}: {a.today_cents === null ? "balance not entered" : <>about {money(a.today_cents, true)}{a.typed_on ? ` (typed ${shortDate(a.typed_on)}${a.since_cents ? `, ${a.since_cents > 0 ? "+" : "−"}${money(a.since_cents, true)} since` : ""})` : ""}</>}</div>)}
          {!accts.length && <div>No {w} account yet. Add one in More › Bank accounts.</div>}
        </div>
        {groups.filter(([, js]) => js.length).map(([title, js]) => (
          <div key={title}>
            <div style={{ display: "flex", fontWeight: 700, fontSize: 13, marginBottom: 2 }}><span style={{ flex: 1 }}>{title}</span><span className="num muted">{money(sum(js), true)}</span></div>
            {js.map((j) => jobRow(j, title === "Saving up" ? w : undefined))}
          </div>
        ))}
        {w === "savings" && (
          <div>
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 2 }}>Emergency savings (6 months)</div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--line)" }}>
              <span style={{ fontSize: 20, width: 26, textAlign: "center" }}>🛟</span>
              <div style={{ flex: 1 }}>
                {cushionEdit === null ? <div style={{ display: "grid", gap: 4 }}>
                    <div className="small muted">{cushionSet ? "Your own goal" : `6 months of our spending (${money(spend, true)} a month), in case of a job loss`} · {cushionHave >= cushion ? "Full ✓" : `building up: ${money(cushionHave, true)} so far, ${money(cushion - cushionHave, true)} to go`} <button className="btn ghost sm" style={{ padding: 0, minHeight: 0 }} onClick={() => setCushionEdit(String(Math.round(cushion / 100)))}>Change</button></div>
                    {cushion > 0 && <div style={{ height: 8, borderRadius: 4, background: "var(--gry-s)" }}><div style={{ width: `${Math.min(100, (100 * cushionHave) / cushion)}%`, height: "100%", borderRadius: 4, background: "var(--grn)" }} /></div>}
                  </div>
                  : <div style={{ display: "grid", gap: 6 }}>
                      <input className="input num" inputMode="decimal" autoFocus placeholder="$0" value={cushionEdit} onChange={(e) => setCushionEdit(e.target.value)} />
                      <div className="btn-row">
                        <button className="btn pri sm" onClick={() => saveCushion(toCents(cushionEdit))}>Save</button>
                        {cushionSet > 0 && <button className="btn sm" onClick={() => saveCushion(0)}>Back to 6 months of spending</button>}
                        <button className="btn ghost sm" onClick={() => setCushionEdit(null)}>Cancel</button>
                      </div>
                    </div>}
              </div>
              <b className="num">{money(cushion, true)}</b>
            </div>
          </div>
        )}
        <div style={{ borderTop: "2px solid var(--ink)", paddingTop: 10, display: "grid", gap: 6 }}>
          {w === "savings" && f < 0 && total(accts) >= jobsTotal - cushion ? (
            <div><b>Nothing free yet: savings is building the emergency savings</b><div className="small muted">{money(cushion - cushionHave, true)} to go. Until it&apos;s full, every savings dollar has a job.</div></div>
          ) : f >= 0 ? (
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 180 }}><b>{money(f, true)} hasn&apos;t been given a job yet</b><div className="small muted">Every job above is covered. This isn&apos;t extra for any fund to spend.</div></div>
              {f >= 500 && <button className="btn sm" onClick={() => setAssign(w)}>Give it a job</button>}
            </div>
          ) : (
            <div className="block b-butter" style={{ padding: 12 }}>
              <b>{w === "checking" ? "Checking" : "Savings"} is {money(-f, true)} short of its jobs</b>
              <div className="small">{stale.length || missing.length ? "Some balances are out of date, so start by updating them. " : ""}If a payday hasn&apos;t landed yet, this catches up when it does.{w === "checking" ? " Otherwise, some funds may need to slow down this month." : ""}</div>
            </div>
          )}
          <div className="small muted num">{money(jobsTotal, true)} has a job · {money(total(accts), true)} in {w}</div>
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="page-head"><div><h1>Where our money is</h1><div className="small muted">What every dollar in checking and savings is for, today.</div></div></div>

      <div className="block b-lav" style={{ padding: 16, gap: 8 }}>
        <div className="lbl">Can we do this?</div>
        <div style={{ display: "grid", gap: 8, gridTemplateColumns: "1fr 1fr" }}>
          <label className="field"><span>How much</span><input className="input num" inputMode="decimal" placeholder="$0" value={amt} onChange={(e) => setAmt(e.target.value)} /></label>
          <label className="field"><span>From</span><select className="input" value={from} onChange={(e) => setFrom(e.target.value as Where)}><option value="checking">Checking</option><option value="savings">Savings</option></select></label>
          <label className="field" style={{ gridColumn: "1 / -1" }}><span>For what (optional)</span><input className="input" placeholder="e.g. Extra mortgage payment, new couch" value={what} onChange={(e) => setWhat(e.target.value)} /></label>
        </div>
        {answer && !loading && (
          <div className="card" style={{ padding: 12, color: "var(--fg)" }}>
            <b style={{ color: answer.ok ? "var(--grn)" : "var(--amb)" }}>{answer.ok ? "✅ " : "🟡 "}{answer.head}</b>
            <div className="small">{answer.sub}</div>
          </div>
        )}
        {!answer && <div className="small">Type an amount. Only money with no job counts, so the answer never borrows from a fund, a goal or the emergency savings.</div>}
      </div>

      {(stale.length > 0 || missing.length > 0) && (
        <div className="banner"><b>Update balances for the best answer</b>
          <span className="sub">{missing.length ? `${missing.map((a) => a.name).join(", ")} ${missing.length === 1 ? "has" : "have"} no balance yet. ` : ""}{stale.length ? `Typed more than a week ago: ${stale.map((a) => a.name).join(", ")}. Bank lines since then are counted, so it's close.` : ""}</span>
          <Link className="btn sm" href="/more/accounts/">Update</Link></div>
      )}
      {!!waiting.data && <div className="small muted">{waiting.data} purchases still to sort. Until they are, their funds look a little fuller than they are. <Link href="/budget/sort/">Sort now</Link></div>}

      {loading ? <div className="muted">Loading…</div> : (
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", alignItems: "start" }}>
          {accountCard("checking", checking, checkingGroups, checkingJobs)}
          {accountCard("savings", savings, savingsGroups, savingsJobs)}
        </div>
      )}
      {(aims.data ?? []).map((b) => (
        <Link key="aims" href="/partners/statements/" className="card" style={{ padding: 14, display: "flex", alignItems: "center", gap: 10, color: "inherit", textDecoration: "none" }}>
          <span style={{ fontSize: 24 }}>🛡️</span>
          <div style={{ flex: 1 }}>
            <div className="small muted">{b.name} · buffer for the AIMS part of our pay</div>
            <b className="num" style={{ fontSize: 22 }}>{b.balance_cents === null ? "Not entered yet" : money(b.balance_cents, true)}</b>
            <div className="small muted">{b.months !== null ? `Covers about ${Number(b.months).toLocaleString("en-US", { maximumFractionDigits: 1 })} months of AIMS pay (${money(b.monthly_pay_cents, true)} a month). ` : ""}{b.balance_on ? `As of ${shortDate(b.balance_on)}. ` : ""}Kept for pay, not counted in checking or savings.</div>
          </div>
        </Link>
      ))}

      {/* Savings that belong to someone else: shown here with ours, never ours to spend. */}
      <h2 style={{ margin: "4px 0 0" }}>Not ours to spend</h2>
      {helds.map((f) => (
        <Link key={f.id} href="/budget/held/" className="card" style={{ padding: 14, display: "flex", alignItems: "center", gap: 10, color: "inherit", textDecoration: "none" }}>
          <span style={{ fontSize: 24 }}>{f.icon}</span>
          <div style={{ flex: 1 }}><b>{f.name}</b><div className="small muted">{money(held.data?.find((h) => h.fund_id === f.id)?.balance_cents ?? 0, true)} set aside in {f.kept_in} for her{toThank.data ? ` · ${toThank.data} thank-you${toThank.data === 1 ? "" : "s"} to send` : ""}</div></div>
          <span className="btn sm">Open</span>
        </Link>
      ))}
      <Stocks />
      <p className="small muted">Investments and the AIMS account aren&apos;t counted in checking or savings. Each fund is judged on its own on the Budget tab.</p>

      {assign && <AssignSheet where={assign} free={free[assign]} month={month} plan={plan(assign)} all={list.filter((f) => f.kind === "spending" && !f.personal && f.slug !== "subs" && (assign === "checking" || (f.saving && f.kept_in === "savings" && f.slug !== "emergency")))} onClose={() => setAssign(null)} />}
    </>
  );
}

// Money with no job gets a job: the plan follows "Where extra money goes"; every amount can be changed.
function AssignSheet({ where, free, month, plan, all, onClose }: { where: Where; free: number; month: string; plan: { fund: Fund; cents: number }[]; all: Fund[]; onClose: () => void }) {
  const [amts, setAmts] = useState<Record<string, string>>(Object.fromEntries(plan.map((p) => [p.fund.id, p.cents ? String(p.cents / 100) : ""])));
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const rows = [...plan.map((p) => p.fund), ...(other && !plan.some((p) => p.fund.id === other) ? all.filter((f) => f.id === other) : [])];
  const chosen = rows.map((f) => ({ f, cents: toCents(amts[f.id] ?? "") })).filter((x) => x.cents > 0);
  const totalC = chosen.reduce((t, x) => t + x.cents, 0);
  async function save() {
    if (!chosen.length) return toast("Add an amount");
    if (totalC > free) return toast(`Only ${money(free, true)} has no job`);
    setBusy(true);
    for (const x of chosen) {
      const { error } = await supabase().rpc("pf_assign_money", { p_month: month, p_fund: x.f.id, p_cents: x.cents, p_note: null });
      if (error) { setBusy(false); toastError(error); refreshAll(); return; }
    }
    setBusy(false);
    toast(chosen.some((x) => x.f.slug === "emergency" || x.f.slug === "save") ? `${money(totalC, true)} has a job. Move the savings part over when you can.` : `${money(totalC, true)} has a job`);
    refreshAll(); onClose();
  }
  return (
    <div className="scrim center" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>Give it a job</h2><button className="btn ghost sm" onClick={onClose}>Close</button></header>
        <div className="body">
          <div className="small muted">{money(free, true)} in {where} has no job. Here&apos;s where it would go, following <Link href="/budget/plan/">Where extra money goes</Link>. Change any amount.</div>
          {rows.map((f) => (
            <label key={f.id} className="small" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ flex: 1 }}>{f.icon} {f.name}{f.slug === "emergency" && where === "checking" ? " (move it to savings)" : ""}</span>
              <input className="input num" style={{ width: 110 }} inputMode="decimal" placeholder="$0" value={amts[f.id] ?? ""} onChange={(e) => setAmts({ ...amts, [f.id]: e.target.value })} />
            </label>
          ))}
          <label className="small">Somewhere else
            <select className="input" value={other} onChange={(e) => setOther(e.target.value)}>
              <option value="">Pick a fund or goal…</option>
              {all.filter((f) => !plan.some((p) => p.fund.id === f.id)).map((f) => <option key={f.id} value={f.id}>{f.icon} {f.name}</option>)}
            </select>
          </label>
          <div className="small muted num">{money(totalC, true)} of {money(free, true)}{totalC < free ? ` · ${money(free - totalC, true)} stays without a job` : ""}</div>
        </div>
        <footer><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={busy || !totalC} onClick={save}>Give {totalC > 0 ? money(totalC, true) : ""} a job</button></footer>
      </div>
    </div>
  );
}
