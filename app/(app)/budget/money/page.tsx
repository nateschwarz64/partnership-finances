"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, useQuery } from "@/lib/data";
import { addMonths, money, monthKey, shortDate } from "@/lib/format";
import { billsDue, billWindow, type Bill, type BillLine } from "@/lib/bills";
import { fundPace, type Pace } from "@/lib/pace";
import type { Fund, FundMonth } from "@/lib/types";
import type { GoalBalance } from "@/components/Goals";
import type { PersonalBalance } from "@/components/Personal";

type Acct = { account_id: string; name: string; kind: "checking" | "savings" | "card"; typed_cents: number | null; typed_on: string | null; since_cents: number; today_cents: number | null };
type Carry = { fund_id: string; carried_cents: number; budget_cents: number; spent_cents: number };
type Where = "checking" | "savings";
type Job = { key: string; icon: string; name: string; cents: number; note?: string; badge?: { text: string; tone: "good" | "watch" }; fund?: Fund };

const STALE_DAYS = 7;
const daysAgo = (d: string) => Math.floor((Date.now() - new Date(`${d}T12:00:00`).getTime()) / 86400000);
const toCents = (s: string) => Math.round(parseFloat(s.replace(/[$,\s]/g, "") || "0") * 100);
const sum = (xs: { cents: number }[]) => xs.reduce((t, x) => t + x.cents, 0);
const PACE_TEXT: Record<Pace["state"], string> = { good: "On pace", tight: "Close, but on track", over: "Running a little ahead", done: "All used ✓", none: "" };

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
  const settings = useQuery<{ cushion_cents: number }>("cushion", (sb) => sb.from("pf_settings").select("cushion_cents").eq("id", 1).single());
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
  const list = funds.data ?? [];
  const fundById = new Map(list.map((f) => [f.id, f]));
  const own = list.filter((f) => f.saving || f.personal || f.slug === "subs");
  const cushion = settings.data?.cushion_cents ?? 0;

  const all = accts.data ?? [];
  const checking = all.filter((a) => a.kind === "checking");
  const savings = all.filter((a) => a.kind === "savings");
  const cards = all.filter((a) => a.kind === "card" && (a.today_cents ?? 0) > 0);
  const total = (xs: Acct[]) => xs.reduce((t, a) => t + (a.today_cents ?? 0), 0);

  // Checking's jobs, in the order money is needed.
  const cardJobs: Job[] = cards.map((a) => ({ key: a.account_id, icon: "💳", name: a.name, cents: a.today_cents!, note: "Already spent, so it comes first" }));
  const fundJobs: Job[] = (fm.data ?? []).filter((f) => !own.some((o) => o.id === f.fund_id)).map((f) => {
    const p = fundPace(f, due, true, elapsed, days);
    // Keep what's left of the budget; if the fund is running ahead, keep what it's likely to need.
    const cents = Math.max(0, f.budget_cents - f.spent_cents, p.projected - f.spent_cents);
    const save = f.slug === "save";
    const note = [save ? "Still to move to savings" : `${money(Math.max(0, f.budget_cents - f.spent_cents), true)} left of ${money(f.budget_cents, true)}`,
      p.billsLeftCount ? `includes ${p.billsLeftCount} ${p.billsLeftCount === 1 ? "bill" : "bills"} still due (${money(p.billsLeft, true)})` : "",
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
  const goals = list.filter((f) => f.saving);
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

  const checkingGroups: [string, Job[]][] = [
    ["Card to pay off", cardJobs], ["Left this month in each fund", fundJobs], ["Saving up", keptIn("checking")],
    ["Personal money", personalJobs], ["Subscriptions", subsJobs],
  ];
  const savingsGroups: [string, Job[]][] = [["Saving up", keptIn("savings")]];
  const checkingJobs = checkingGroups.reduce((t, [, js]) => t + sum(js), 0);
  const savingsJobs = savingsGroups.reduce((t, [, js]) => t + sum(js), 0) + cushion;
  const free = { checking: total(checking) - checkingJobs, savings: total(savings) - savingsJobs };

  const missing = [...checking, ...savings, ...all.filter((a) => a.kind === "card")].filter((a) => a.typed_cents === null);
  const stale = [...checking, ...savings, ...all.filter((a) => a.kind === "card")].filter((a) => a.typed_on && daysAgo(a.typed_on) > STALE_DAYS);
  const loading = !accts.data || !fm.data || !funds.data;

  // "Can we do this?": only money with no job counts.
  const want = toCents(amt);
  const other: Where = from === "checking" ? "savings" : "checking";
  const label = what.trim() ? what.trim() : "this";
  const answer = (() => {
    if (want <= 0) return null;
    const f = free[from], o = Math.max(0, free[other]);
    if (want <= f) return { ok: true, head: `Yes, you can do ${label} ✓`, sub: `Every fund, goal${from === "savings" ? " and the emergency cushion" : ""} stays whole. ${money(f - want, true)} in ${from} still has no job afterward.` };
    const short = want - Math.max(0, f);
    const dips = from === "savings"
      ? (short <= cushion ? `the emergency cushion (${money(short, true)})` : `the emergency cushion${keptIn("savings").length ? " and saving goals" : ""}`)
      : "money already set aside for this month's funds, bills and goals";
    const tips = [
      o >= want ? `${other[0].toUpperCase() + other.slice(1)} has ${money(o, true)} with no job, enough for all of it.`
        : f > 0 && o >= short ? `Or split it: ${money(f, true)} from ${from} and ${money(short, true)} from ${other}.` : "",
      "If a payday is coming, check again after it lands.",
    ].filter(Boolean);
    return { ok: false, head: `Not without dipping into ${dips}`, sub: `${from[0].toUpperCase() + from.slice(1)} has ${money(Math.max(0, f), true)} with no job, ${money(short, true)} less than ${label}. ${tips.join(" ")}` };
  })();

  async function moveTo(f: Fund, w: Where) {
    const { error } = await supabase().from("pf_funds").update({ kept_in: w }).eq("id", f.id);
    if (error) return toast(error.message);
    toast(`${f.name} now counts in ${w}`); funds.reload(); refreshAll();
  }
  async function saveCushion(cents: number) {
    const { error } = await supabase().from("pf_settings").update({ cushion_cents: Math.max(0, cents) }).eq("id", 1);
    if (error) return toast(error.message);
    setCushionEdit(null); settings.reload();
  }
  const threeMonths = 3 * (fm.data ?? []).reduce((t, f) => t + f.budget_cents, 0);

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
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 2 }}>Emergency cushion</div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--line)" }}>
              <span style={{ fontSize: 20, width: 26, textAlign: "center" }}>🛟</span>
              <div style={{ flex: 1 }}>
                {cushionEdit === null ? <div className="small muted">{cushion ? "For real emergencies only" : "Not set yet: how much should always stay in savings?"} <button className="btn ghost sm" style={{ padding: 0, minHeight: 0 }} onClick={() => setCushionEdit(cushion ? String(cushion / 100) : "")}>{cushion ? "Change" : "Set it"}</button></div>
                  : <div style={{ display: "grid", gap: 6 }}>
                      <input className="input num" inputMode="decimal" autoFocus placeholder="$0" value={cushionEdit} onChange={(e) => setCushionEdit(e.target.value)} />
                      <div className="btn-row">
                        <button className="btn pri sm" onClick={() => saveCushion(toCents(cushionEdit))}>Save</button>
                        {threeMonths > 0 && <button className="btn sm" onClick={() => setCushionEdit(String(Math.round(threeMonths / 100)))}>3 months of our budget ({money(threeMonths, true)})</button>}
                        <button className="btn ghost sm" onClick={() => setCushionEdit(null)}>Cancel</button>
                      </div>
                    </div>}
              </div>
              <b className="num">{money(cushion, true)}</b>
            </div>
          </div>
        )}
        <div style={{ borderTop: "2px solid var(--ink)", paddingTop: 10, display: "grid", gap: 6 }}>
          {f >= 0 ? (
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
        {!answer && <div className="small">Type an amount. Only money with no job counts, so the answer never borrows from a fund, a goal or the cushion.</div>}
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
      <p className="small muted">Investments and the AIMS account aren&apos;t counted here. Each fund is judged on its own on the Budget tab.</p>

      {assign && <AssignSheet where={assign} free={free[assign]} month={month} cushion={cushion}
        options={[...goals.filter((g) => g.kept_in === assign), ...(assign === "checking" ? list.filter((f) => f.slug === "save") : [])]}
        onCushion={(c) => saveCushion(cushion + c).then(() => setAssign(null))} onClose={() => setAssign(null)} />}
    </>
  );
}

// Money with no job goes to a saving goal, to Savings (from checking) or the cushion (in savings).
function AssignSheet({ where, free, month, cushion, options, onCushion, onClose }: {
  where: Where; free: number; month: string; cushion: number; options: Fund[]; onCushion: (cents: number) => Promise<void>; onClose: () => void;
}) {
  const [to, setTo] = useState(options[0]?.id ?? (where === "savings" ? "cushion" : ""));
  const [amt, setAmt] = useState(String(Math.floor(free / 500) * 5));
  const [busy, setBusy] = useState(false);
  const cents = toCents(amt);
  async function save() {
    if (!to || cents <= 0) return toast("Pick where it goes and an amount");
    if (cents > free) return toast(`Only ${money(free, true)} has no job`);
    setBusy(true);
    if (to === "cushion") { await onCushion(cents); setBusy(false); return; }
    const { error } = await supabase().rpc("pf_assign_money", { p_month: month, p_fund: to, p_cents: cents, p_note: null });
    setBusy(false);
    if (error) return toast(error.message);
    toast(`${money(cents, true)} now has a job`); refreshAll(); onClose();
  }
  return (
    <div className="scrim center" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>Give it a job</h2><button className="btn ghost sm" onClick={onClose}>Close</button></header>
        <div className="body">
          <div className="small muted">{money(free, true)} in {where} has no job. It can go toward something you&apos;re saving for{where === "checking" ? ", or be moved to savings" : ", or the emergency cushion"}.</div>
          <label className="small">Where it goes
            <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
              {options.map((f) => <option key={f.id} value={f.id}>{f.icon} {f.name}{f.slug === "save" ? " (move it to savings)" : ""}</option>)}
              {where === "savings" && <option value="cushion">🛟 Emergency cushion (now {money(cushion, true)})</option>}
            </select>
          </label>
          <label className="small">Amount<input className="input num" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="$0" /></label>
        </div>
        <footer><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={busy} onClick={save}>Give {cents > 0 ? money(cents, true) : ""} a job</button></footer>
      </div>
    </div>
  );
}
