"use client";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { COPY_EVERY_DAYS, copyStopped, lastCopy, type CopyStatus } from "@/lib/backup";
import { billsDue, billWindow, type Bill, type BillLine } from "@/lib/bills";
import { toastError, useQuery } from "@/lib/data";
import { emergencyNow, goalSaved, stillToMove } from "@/lib/emergency";
import { addMonths, localToday, money, monthKey, shortDate } from "@/lib/format";
import { fundPace, pacedFunds } from "@/lib/pace";
import { isShowing, whenText, type Reminder } from "@/lib/reminders";
import { matchPeriods } from "@/lib/statements";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast } from "@/lib/data";
import { inDays } from "@/lib/week";
import type { Fund, FundMonth } from "@/lib/types";
import type { GoalBalance } from "@/components/Goals";
import { Icon } from "@/components/Icon";

const daysAgo = (d: string) => Math.floor((Date.now() - new Date(`${d}T12:00:00`).getTime()) / 86400000);
// After this many days without anything new, an account needs a bank download.
const STALE_DAYS = 3;
const names = (xs: string[]) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, 2).join(", ")} and ${xs.length - 2} more`);
// todo: something to do (rather than just to know), counted on Today. act: a button to finish it right here.
type Row = { key: string; icon: string; tile: string; t: string; s: string; h: string; todo?: boolean; act?: ReactNode };

function Line({ r }: { r: Row }) {
  const link = (
    <Link href={r.h} className="li" style={{ padding: "12px 0", flex: 1 }}>
      <span className={`itile ${r.tile}`} style={{ fontSize: 19 }}>{r.icon}</span>
      <div className="grow"><div className="t">{r.t}</div><div className="sub" style={{ whiteSpace: "normal" }}>{r.s}</div></div>
      {!r.act && <span className="muted"><Icon name="chev" /></span>}
    </Link>
  );
  return r.act ? <div style={{ display: "flex", gap: 8, alignItems: "center" }}>{link}{r.act}</div> : link;
}

// last = newest purchase; upto = the later of that and the day the account was last brought in.
type Latest = { id: string; name: string; last: string; upto: string }[];

// What to do to pay our bills and stay on track this month.
export function HomeMoney({ onCount }: { onCount?: (n: number) => void } = {}) {
  // Newest purchase date per account (accounts that have never had any are left out).
  const latest = useQuery<Latest>("home_latest", async (sb) => {
    const a = await sb.from("pf_accounts").select("id,name,synced_on").is("archived_at", null).order("sort");
    if (a.error) return { data: null, error: a.error };
    const rows = await Promise.all(((a.data ?? []) as { id: string; name: string; synced_on: string | null }[]).map((x) =>
      sb.from("pf_transactions").select("tx_date").eq("account_id", x.id).order("tx_date", { ascending: false }).limit(1)
        .then((r: { data: { tx_date: string }[] | null; error: { message: string } | null }) => {
          if (r.error) throw r.error;
          const last = r.data?.[0]?.tx_date ?? "";
          return { id: x.id, name: x.name, last, upto: x.synced_on && x.synced_on > last ? x.synced_on : last };
        })));
    return { data: rows.filter((r) => r.last), error: null };
  });
  const month = monthKey(), next = addMonths(month, 1);
  const fm = useQuery<FundMonth[]>(`fm:${month}`, (sb) => sb.from("pf_v_fund_months").select("*").eq("month", month).order("sort"));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const subs = useQuery<{ carried_cents: number }[]>(`subs:${month}`, (sb) => sb.rpc("pf_subscriptions_balance", { p_month: month }));
  const bills = useQuery<Bill[]>("bills", (sb) => sb.from("pf_bills").select("*").is("archived_at", null).order("day_due"));
  const [w0, w1] = billWindow(month, addMonths);
  const lines = useQuery<BillLine[]>(`bill_lines:${month}`, (sb) => sb.from("pf_transactions").select("payee_key,amount_cents,tx_date").lt("amount_cents", 0).is("split_of", null).gte("tx_date", w0).lte("tx_date", w1));
  const reminders = useQuery<Reminder[]>("home_reminders", (sb) => sb.from("pf_reminders").select("*").is("done_on", null).order("due_on"));
  const year = new Date().getFullYear();
  const stmts = useQuery<{ pay_date: string }[]>(`statement_dates:${year}`, (sb) => sb.from("pf_support_statements").select("pay_date").gte("pay_date", `${year}-01-20`));
  const auto = useQuery<CopyStatus>("copy_status", (sb) => sb.from("pf_copy_status").select("on_since,checked_at,saved_at").single());
  // Only on a device that keeps copies, so it doesn't ask both of you.
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => setCopied(lastCopy()), []);

  const due = useMemo(() => billsDue(bills.data ?? [], lines.data ?? [], month), [bills.data, lines.data, month]);
  const today = localToday(), soon = inDays(7);
  const days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate(), day = new Date().getDate();
  const coming = [...due, ...billsDue(bills.data ?? [], lines.data ?? [], next)].filter((d) => !d.paid && d.date >= today && d.date <= soon);
  // Not seen in the bank a few days after it was due. Only fair to ask once every account is up to date.
  const late = latest.data?.every((x) => daysAgo(x.upto) < STALE_DAYS) ? due.filter((d) => d.state === "late" && d.bill.payee_key) : [];
  const byHand = coming.filter((d) => !d.bill.autopay);
  const total = coming.reduce((t, d) => t + d.bill.amount_cents, 0);
  // Each fund has to cover its own bills; one fund's leftovers don't count for another.
  const short = [...new Set(coming.filter((d) => d.date < next && d.bill.fund_id).map((d) => d.bill.fund_id!))].map((id) => fm.data?.find((f) => f.fund_id === id)).filter((f): f is FundMonth =>
    !!f && f.budget_cents - f.spent_cents < coming.filter((d) => d.date < next && d.bill.fund_id === f.fund_id).reduce((t, d) => t + d.bill.amount_cents, 0));
  const covered = coming.every((d) => d.date < next && d.bill.fund_id) && !short.length;
  const setAside = covered ? " The money is set aside." : short.length ? ` ${names(short.map((f) => f.name))} may be short for ${coming.length === 1 ? "it" : "them"}.` : "";

  const ahead = pacedFunds(fm.data ?? [], funds.data ?? [], subs.data?.[0]?.carried_cents ?? 0).map((f) => ({ f, p: fundPace(f, due, true, day, days) })).filter((x) => x.p.state === "over");
  const missing = stmts.data ? matchPeriods(year, today, stmts.data).filter((r) => !r.stmt) : [];
  const stmt = missing[missing.length - 1];
  const copyDue = !!auto.data && !auto.data.on_since && !!copied && daysAgo(copied) >= COPY_EVERY_DAYS;

  const rows = [
    late.length ? { key: "late", icon: "🔎", tile: "b-butter", h: "/budget/bills/", todo: true, t: late.length === 1 ? `Did ${late[0].bill.name} get paid?` : `Did these ${late.length} bills get paid?`,
      s: late.length === 1 ? `It was due ${shortDate(late[0].date)} and hasn't shown up in the bank yet.` : `${names(late.map((d) => d.bill.name))} haven't shown up in the bank yet.` } : null,
    coming.length ? { key: "bills", icon: "📅", tile: "b-lav", h: "/budget/bills/", todo: byHand.length > 0,
      act: byHand.length === 1 && byHand[0].bill.url?.startsWith("https://") ? <a className="btn sm" style={{ minHeight: 40 }} href={byHand[0].bill.url} target="_blank" rel="noreferrer">Pay ↗</a> : undefined,
      t: byHand.length ? `${byHand.length} ${byHand.length === 1 ? "bill" : "bills"} to pay by ${shortDate(byHand[byHand.length - 1].date)}` : `${coming.length} ${coming.length === 1 ? "bill comes" : "bills come"} out by ${shortDate(coming[coming.length - 1].date)}`,
      s: byHand.length ? `${names(byHand.map((d) => d.bill.name))}. ${coming.length > byHand.length ? `${coming.length - byHand.length} more on autopay. ` : ""}${money(total, true)} in all.${setAside}` : `On autopay. ${money(total, true)} in all.${setAside}` } : null,
    ...ahead.slice(0, 3).map(({ f, p }) => ({ key: f.fund_id, icon: f.icon ?? "•", tile: "b-butter", h: `/budget/purchases/?fund=${f.fund_id}&month=${month}`, t: `${f.name} is a little ahead`,
      s: f.spent_cents > f.budget_cents ? `${money(f.spent_cents - f.budget_cents, true)} past its budget so far.` : `Likely to end about ${money(p.projected - f.budget_cents, true)} over.` })),
    ahead.length > 3 ? { key: "more", icon: "👀", tile: "b-butter", h: "/budget/", t: `${ahead.length - 3} more ${ahead.length === 4 ? "fund is" : "funds are"} a little ahead`, s: names(ahead.slice(3).map((x) => x.f.name)) } : null,
    stmt ? { key: "stmt", icon: "📄", tile: "b-lav", h: "/partners/import/", todo: true, t: `Bring in the AIMS statement for ${stmt.label}`, s: missing.length > 1 ? `${missing.length} this year are missing.` : `Payday was around ${shortDate(stmt.payday)}.` } : null,
    ...(reminders.data ?? []).filter(isShowing).map((r) => ({ key: r.id, icon: "⏰", tile: "b-lav", h: "/more/reminders/", t: r.title, s: whenText(r.due_on), todo: true,
      act: <button className="btn sm" style={{ minHeight: 40 }} onClick={() => reminderDone(r)}><Icon name="check" size="sm" />Done</button> })),
    copyStopped(auto.data) ? { key: "copy", icon: "🛟", tile: "b-blush", h: "/more/copy/", todo: true, t: "The midnight copy has stopped", s: "Nothing is lost. See how to start it again." } : null,
    copyDue ? { key: "copy2", icon: "🛟", tile: "b-euc", h: "/more/copy/", todo: true, t: "Save a fresh copy of the app", s: `The last one from this device is from ${shortDate(copied!)}.` } : null,
  ].filter(Boolean) as Row[];
  const ready = fm.data && funds.data && subs.data && bills.data && lines.data && reminders.data && stmts.data && auto.data && latest.data;
  const todo = rows.filter((r) => r.todo).length;
  useEffect(() => { if (ready) onCount?.(todo); }, [ready, todo, onCount]);
  async function reminderDone(r: Reminder) {
    const { data, error } = await supabase().rpc("pf_reminder_done", { p_id: r.id });
    if (error) return toastError(error);
    const next = data as Reminder | null;
    toast(next && !next.done_on ? `Done · next one ${shortDate(next.due_on)}` : "Done");
    reminders.reload();
  }

  return (
    <section className="card" style={{ padding: "14px 16px 6px", scrollMarginTop: 72 }} id="money">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h2>Pay bills, stay on track</h2>
        {ready && <span className={`pill ${ahead.length ? "p-amb" : "p-grn"}`}>{ahead.length ? `${ahead.length} to watch` : "On track"}</span>}
      </div>
      <div className="row-list" style={{ marginTop: 6 }}>
        {!ready ? <div className="muted small" style={{ padding: "12px 0" }}>Adding it up…</div> : rows.map((r) => <Line key={r.key} r={r} />)}
        <CheckIn latest={latest} />
        <Link href="/budget/" className="li small muted" style={{ padding: "12px 0" }}><span className="grow">Day {day} of {days}. See every fund</span><Icon name="chev" /></Link>
      </div>
    </section>
  );
}

// Bringing the bank up to date: what's left to do, and how fresh each account is.
type Counts = { to_sort: number; review: number; flagged: number };
function CheckIn({ latest }: { latest: { data: Latest | null; reload: () => void } }) {
  const [open, setOpen] = useState(false);
  const c = useQuery<Counts>("home_counts", async (sb) => {
    const [a, b, f] = await Promise.all([
      sb.from("pf_transactions").select("id", { count: "exact", head: true }).eq("status", "to_sort"),
      sb.from("pf_transactions").select("id", { count: "exact", head: true }).eq("status", "review"),
      sb.from("pf_transactions").select("id", { count: "exact", head: true }).not("flagged_at", "is", null),
    ]);
    return { data: { to_sort: a.count ?? 0, review: b.count ?? 0, flagged: f.count ?? 0 }, error: a.error ?? b.error ?? f.error };
  });
  const behind = (latest.data ?? []).filter((r) => daysAgo(r.upto) >= STALE_DAYS).sort((a, b) => a.upto.localeCompare(b.upto));
  // For an account that simply had no purchases lately.
  async function markUpToDate(id: string) {
    const { error } = await supabase().from("pf_accounts").update({ synced_on: localToday() }).eq("id", id);
    if (error) return toastError(error);
    latest.reload();
  }
  if (!c.data || !latest.data) return null;
  const n = c.data, jobs = [
    behind.length ? { k: "in", t: `Bring in purchases since ${shortDate(behind[0].upto)}`, s: `Download from ${behind.map((b) => b.name).join(", ")}.`, h: "/budget/import/", does: "bring in the bank" } : null,
    n.to_sort ? { k: "sort", t: `Sort ${n.to_sort} ${n.to_sort === 1 ? "purchase" : "purchases"}`, s: "Tap to confirm the guesses or pick a fund.", h: "/budget/sort/", does: `sort ${n.to_sort} ${n.to_sort === 1 ? "purchase" : "purchases"}` } : null,
    n.review ? { k: "rep", t: `Check ${n.review} possible ${n.review === 1 ? "repeat" : "repeats"}`, s: "Same store and amount within a few days.", h: "/budget/repeats/", does: `check ${n.review} possible ${n.review === 1 ? "repeat" : "repeats"}` } : null,
    n.flagged ? { k: "flag", t: `Look at ${n.flagged} flagged ${n.flagged === 1 ? "purchase" : "purchases"}`, s: "Ones you marked to come back to.", h: "/budget/purchases/?flagged=1", does: `look at ${n.flagged} flagged` } : null,
  ].filter(Boolean) as { k: string; t: string; s: string; h: string; does: string }[];
  const say = jobs.map((j) => j.does).join(", then ");
  return (
    <div>
      <button className="li linklike" style={{ padding: "12px 0", width: "100%" }} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="itile b-euc" style={{ fontSize: 19 }}>{jobs.length ? "🏦" : <Icon name="check" />}</span>
        <div className="grow"><div className="t">{jobs.length ? "Money check-in" : "Purchases are up to date"}</div><div className="sub" style={{ whiteSpace: "normal" }}>{jobs.length ? `${say[0].toUpperCase()}${say.slice(1)}.` : "Everything is brought in and sorted."}</div></div>
        <span className="muted" style={{ transform: open ? "rotate(90deg)" : undefined }}><Icon name="chev" /></span>
      </button>
      {open && (
        <div style={{ display: "grid", gap: 10, paddingBottom: 12 }}>
          {jobs.map((j, i) => (
            <Link key={j.k} href={j.h} className="card" style={{ padding: "10px 12px", display: "flex", gap: 10, alignItems: "center", boxShadow: "none" }}>
              <b className="pill p-acc">{i + 1}</b><div className="grow" style={{ flex: 1, minWidth: 0 }}><b>{j.t}</b><div className="small muted">{j.s}</div></div><Icon name="chev" />
            </Link>
          ))}
          <div className="small muted">Newest purchase in each account. Quiet account? Tap No new purchases.</div>
          {latest.data.map((r) => {
            const old = daysAgo(r.upto) >= STALE_DAYS;
            return (
              <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <div style={{ flex: 1, minWidth: 0 }}><b>{r.name}</b>
                  <div className="small" style={{ fontWeight: 700, color: old ? "var(--amb)" : "var(--grn)" }}>{old ? `Get ${shortDate(r.upto)} to today` : `Up to date${r.upto > r.last ? ` · checked ${shortDate(r.upto)}` : ""}`}</div></div>
                {old && <button className="btn sm" onClick={() => markUpToDate(r.id)}>No new purchases</button>}
                <span className="small muted" style={{ fontWeight: 600 }}>{shortDate(r.last)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// What we're saving for, and what to move this month.
export function HomeSaving() {
  const month = monthKey();
  const fm = useQuery<FundMonth[]>(`fm:${month}`, (sb) => sb.from("pf_v_fund_months").select("*").eq("month", month).order("sort"));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const bal = useQuery<GoalBalance[]>(`goals:${month}`, (sb) => sb.rpc("pf_goal_balances", { p_month: month }));
  const accts = useQuery<{ kind: string; today_cents: number | null }[]>("accounts_today", (sb) => sb.rpc("pf_account_today"));
  const moved = useQuery<{ fund_id: string; cents: number }[]>(`savings_moved:${month}`, (sb) => sb.from("pf_savings_moved").select("fund_id,cents").eq("month", month));
  const [busy, setBusy] = useState(false);
  const ready = fm.data && funds.data && bal.data && accts.data && moved.data;
  const list = funds.data ?? [];
  // Emergency savings first; taxes are set aside rather than saved for, so they come last.
  // One whose month is here is for spending; if nothing was put in it, there's nothing to show.
  const m = +month.slice(5, 7), putIn = (f: Fund) => bal.data?.find((b) => b.fund_id === f.id)?.put_in_cents ?? 0;
  const goals = list.filter((f) => f.saving && (f.opens_month !== m || putIn(f) > 0)).sort((a, b) => Number(a.slug === "taxes") - Number(b.slug === "taxes") || Number(b.slug === "emergency") - Number(a.slug === "emergency") || a.sort - b.sort);
  const move = ready ? stillToMove(fm.data!, list, moved.data!) : [];
  const total = move.reduce((t, x) => t + x.cents, 0);

  async function weMovedIt() {
    setBusy(true);
    const before = moved.data ?? [];
    const spent = (id: string) => fm.data?.find((x) => x.fund_id === id)?.spent_cents ?? 0;
    const now = move.map((x) => ({ month, fund_id: x.fund.id, cents: Math.max(spent(x.fund.id), before.find((b) => b.fund_id === x.fund.id)?.cents ?? 0) + x.cents }));
    const { error } = await supabase().from("pf_savings_moved").upsert(now, { onConflict: "month,fund_id" });
    setBusy(false);
    if (error) return toastError(error);
    toast(`Got it. When it shows up in To sort, pick ${names(move.map((x) => x.fund.name))}.`, { label: "Undo", run: async () => {
      for (const x of now) {
        const was = before.find((b) => b.fund_id === x.fund_id);
        const row = supabase().from("pf_savings_moved");
        const { error } = was ? await row.update({ cents: was.cents }).eq("month", month).eq("fund_id", x.fund_id) : await row.delete().eq("month", month).eq("fund_id", x.fund_id);
        if (error) return toastError(error);
      }
      refreshAll();
    } });
    refreshAll();
  }
  const bar = (name: string, right: string, pct: number | null) => (
    <div style={{ display: "grid", gap: 5 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}><b style={{ minWidth: 0 }}>{name}</b><span className="num" style={{ whiteSpace: "nowrap" }}>{right}</span></div>
      {pct !== null && <div className="bar" style={{ height: 10 }}><i style={{ width: `${Math.min(100, Math.max(pct, pct > 0 ? 2 : 0))}%`, background: "var(--grn)" }} /></div>}
    </div>
  );
  return (
    <section className="card card-pad" style={{ display: "grid", gap: 12 }}>
      <h2>What we&apos;re saving for</h2>
      {!ready ? <div className="muted small">Adding it up…</div> : <>
        {goals.map((f) => {
          if (f.slug === "emergency") {
            const e = emergencyNow({ f, fm: fm.data!, funds: list, goalBal: bal.data!, accts: accts.data! });
            return <div key={f.id}>{bar(`${f.icon ?? ""} ${f.name}`, `${money(e.saved, true)} of ${money(e.target, true)}`, e.target ? (100 * e.saved) / e.target : null)}</div>;
          }
          const saved = goalSaved(f, bal.data!);
          const open = f.opens_month === m;
          return <div key={f.id}>{bar(`${f.icon ?? ""} ${f.name}`, open ? `${money(saved, true)} left to spend` : f.goal_cents ? `${money(saved, true)} of ${money(f.goal_cents, true)}` : `${money(saved, true)} saved`, !open && f.goal_cents ? (100 * saved) / f.goal_cents : null)}</div>;
        })}
        {!goals.length && <p className="small muted">No saving goals yet. Add one on Budget.</p>}
        {total > 0 && (
          <div style={{ display: "flex", gap: 12, alignItems: "center", borderTop: "1px solid var(--line)", paddingTop: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}><b>Move {money(total, true)} to savings</b><div className="small muted">{move.length === 1 ? `For ${move[0].fund.name}, set aside this month.` : move.map((x) => `${money(x.cents, true)} ${x.fund.name}`).join(", ")}</div></div>
            <button className="btn pri" style={{ minHeight: 44 }} disabled={busy} onClick={weMovedIt}>We moved it</button>
          </div>
        )}
        <Link href="/budget/money/" className="small muted" style={{ display: "flex", justifyContent: "space-between", borderTop: "1px solid var(--line)", paddingTop: 12 }}>What every dollar is for<Icon name="chev" /></Link>
      </>}
    </section>
  );
}
