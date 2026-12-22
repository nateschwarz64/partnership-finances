"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toastError, useQuery } from "@/lib/data";
import { supabase } from "@/lib/supabase";
import { localToday, shortDate } from "@/lib/format";
import { SnapReceipt } from "@/components/Receipts";
import { COPY_EVERY_DAYS, copyStopped, lastCopy, type CopyStatus } from "@/lib/backup";
import { Overview } from "@/components/Overview";
import { Icon } from "@/components/Icon";
import { isShowing, whenText, type Reminder } from "@/lib/reminders";

type Counts = { to_sort: number; review: number; thank: number; flagged: number };
// last = newest purchase; upto = the later of that and the day the account was last brought in.
type Latest = { id: string; name: string; last: string; upto: string }[];

// Days from a YYYY-MM-DD date to today.
const daysAgo = (d: string) => Math.floor((Date.now() - new Date(`${d}T12:00:00`).getTime()) / 86400000);
// After this many days without anything new, an account needs a bank download.
const STALE_DAYS = 3;

// What to do next, then our finances at a glance (the part that prints / saves as PDF).
export default function Home() {
  const c = useQuery<Counts>("home_counts", async (sb) => {
    const [a, b, t, f] = await Promise.all([
      sb.from("pf_transactions").select("id", { count: "exact", head: true }).eq("status", "to_sort"),
      sb.from("pf_transactions").select("id", { count: "exact", head: true }).eq("status", "review"),
      sb.from("pf_fund_gifts").select("id", { count: "exact", head: true }).is("thanked_at", null),
      sb.from("pf_transactions").select("id", { count: "exact", head: true }).not("flagged_at", "is", null),
    ]);
    return { data: { to_sort: a.count ?? 0, review: b.count ?? 0, thank: t.count ?? 0, flagged: f.count ?? 0 }, error: a.error ?? b.error ?? t.error ?? f.error };
  });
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
  // Renewals and other dated reminders whose heads-up has started.
  const reminders = useQuery<Reminder[]>("home_reminders", (sb) => sb.from("pf_reminders").select("*").is("done_on", null).order("due_on"));
  const behind = (latest.data ?? []).filter((r) => daysAgo(r.upto) >= STALE_DAYS).sort((a, b) => a.upto.localeCompare(b.upto));
  // For an account that simply had no purchases lately.
  async function markUpToDate(id: string) {
    const { error } = await supabase().from("pf_accounts").update({ synced_on: localToday() }).eq("id", id);
    if (error) return toastError(error);
    latest.reload();
  }
  // Only on a device that keeps copies, so it doesn't ask both of you.
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => setCopied(lastCopy()), []);
  const auto = useQuery<CopyStatus>("copy_status", (sb) => sb.from("pf_copy_status").select("on_since,checked_at,saved_at").single());
  const copyDue = !!auto.data && !auto.data.on_since && !!copied && daysAgo(copied) >= COPY_EVERY_DAYS;
  type Step = { t: string; s: string; h: string; icon: string; tile: string };
  const steps = [
    behind.length ? { t: `Bring in purchases since ${shortDate(behind[0].upto)}`, s: `Download from ${behind.map((b) => b.name).join(", ")}, from the Get date below to today.`, h: "/budget/import/", icon: "download", tile: "b-euc" } : null,
    c.data?.to_sort ? { t: `Sort ${c.data.to_sort} purchases`, s: "Tap to confirm the guesses or pick a fund.", h: "/budget/sort/", icon: "sort", tile: "b-blush" } : null,
    c.data?.thank ? { t: `Send ${c.data.thank} thank-you${c.data.thank === 1 ? "" : "s"} for baby gifts`, s: "Gifts for her savings that haven't been thanked yet.", h: "/budget/held/", icon: "heart", tile: "b-lav" } : null,
    c.data?.flagged ? { t: `Look at ${c.data.flagged} flagged purchase${c.data.flagged === 1 ? "" : "s"}`, s: "Ones you marked to come back to.", h: "/budget/purchases/?flagged=1", icon: "flag", tile: "b-butter" } : null,
    c.data?.review ? { t: `Check ${c.data.review} possible repeats`, s: "Same store and amount within a few days.", h: "/budget/repeats/", icon: "repeat", tile: "b-euc" } : null,
    ...(reminders.data ?? []).filter(isShowing).map((r) => ({ t: r.title, s: whenText(r.due_on), h: "/more/reminders/", icon: "clock", tile: "b-lav" })),
    copyStopped(auto.data) ? { t: "The midnight copy has stopped", s: "Nothing is lost. See how to start it again.", h: "/more/copy/", icon: "shield", tile: "b-blush" } : null,
    copyDue ? { t: "Save a fresh copy of the app", s: `The last one from this device is from ${shortDate(copied!)}.`, h: "/more/copy/", icon: "shield", tile: "b-euc" } : null,
  ].filter(Boolean) as Step[];
  // Only call it "all caught up" once every list behind these steps has loaded.
  const ready = c.data && latest.data && reminders.data && auto.data;
  const now = new Date();
  const hour = now.getHours();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const day = now.getDate(), days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return (
    <div className="home-wrap">
      <div className="hello no-print">
        <div><div className="date">{now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</div><h1>{hello}</h1></div>
        <SnapReceipt compact />
      </div>
      <div className="blocks no-print" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <a href="#next-steps" className="block b-euc">
          <span className="big">{ready ? (steps.length || <Icon name="check" />) : "…"}</span>
          <span className="lbl">{!ready ? "Checking…" : steps.length ? (steps.length === 1 ? "thing needs you" : "things need you") : "All caught up"}</span>
        </a>
        <Link href="/budget/" className="block b-lav">
          <span className="big">{day}/{days}</span>
          <span className="lbl">days into the month · see the budget</span>
        </Link>
      </div>
      <section id="next-steps" className="card no-print" style={{ padding: "14px 16px 4px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2>Next steps</h2>
          {steps.length > 0 && <span className="pill p-red">{steps.length} to do</span>}
        </div>
        <div className="row-list">
          {steps.map((s) => (
            <Link key={s.t} href={s.h} className="li" style={{ padding: "12px 0" }}>
              <span className={`itile ${s.tile}`}><Icon name={s.icon} /></span>
              <div className="grow"><div className="t">{s.t}</div><div className="sub">{s.s}</div></div>
              <span className="muted"><Icon name="chev" /></span>
            </Link>
          ))}
          {ready && !steps.length && <div className="empty"><b>You&apos;re all caught up</b>Nothing needs you right now.</div>}
        </div>
      </section>
      {latest.data && latest.data.length > 0 && (
        <section className="card no-print" style={{ padding: "14px 16px 6px", display: "grid", gap: 4 }}>
          <h2>Latest purchases</h2>
          <p className="small muted">The date on the right is the newest purchase in the app. A download counts the account as up to date through the day you bring it in, even if nothing new showed up. Quiet account? Tap Nothing new.</p>
          <div className="row-list">
            {latest.data.map((r) => {
              const old = daysAgo(r.upto) >= STALE_DAYS;
              return (
                <div key={r.id} className="li" style={{ padding: "10px 0" }}>
                  <div className="grow">
                    <div className="t">{r.name}</div>
                    {old
                      ? <div className="small" style={{ fontWeight: 700, color: "var(--amb)" }}>Get {shortDate(r.upto)} to today</div>
                      : <div className="small" style={{ fontWeight: 700, color: "var(--grn)", display: "flex", alignItems: "center", gap: 4 }}><Icon name="check" size="sm" />Up to date{r.upto > r.last ? ` · checked ${shortDate(r.upto)}` : ""}</div>}
                  </div>
                  {old && <button className="btn ghost sm" onClick={() => markUpToDate(r.id)}>Nothing new</button>}
                  <span className="small muted" style={{ fontWeight: 600 }}>{shortDate(r.last)}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}
      <div className="home-overview"><Overview /></div>
    </div>
  );
}
