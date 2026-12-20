"use client";
import Link from "next/link";
import { useQuery } from "@/lib/data";
import { shortDate } from "@/lib/format";
import { SnapReceipt } from "@/components/Receipts";
import { Overview } from "@/components/Overview";

type Counts = { to_sort: number; review: number; thank: number; flagged: number };
type Latest = { id: string; name: string; last: string }[];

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
    return { data: { to_sort: a.count ?? 0, review: b.count ?? 0, thank: t.count ?? 0, flagged: f.count ?? 0 }, error: a.error ?? b.error };
  });
  // Newest purchase date per account (accounts that have never had any are left out).
  const latest = useQuery<Latest>("home_latest", async (sb) => {
    const a = await sb.from("pf_accounts").select("id,name").is("archived_at", null).order("sort");
    if (a.error) return { data: null, error: a.error };
    const rows = await Promise.all(((a.data ?? []) as { id: string; name: string }[]).map((x) =>
      sb.from("pf_transactions").select("tx_date").eq("account_id", x.id).order("tx_date", { ascending: false }).limit(1)
        .then((r: { data: { tx_date: string }[] | null }) => ({ id: x.id, name: x.name, last: r.data?.[0]?.tx_date ?? "" }))));
    return { data: rows.filter((r) => r.last), error: null };
  });
  const behind = (latest.data ?? []).filter((r) => daysAgo(r.last) >= STALE_DAYS).sort((a, b) => a.last.localeCompare(b.last));
  const steps = [
    behind.length ? { t: `Bring in purchases since ${shortDate(behind[0].last)}`, s: `Download from ${behind.map((b) => b.name).join(", ")}, from the date shown below to today.`, h: "/budget/import/" } : null,
    c.data?.to_sort ? { t: `Sort ${c.data.to_sort} purchases`, s: "Tap to confirm the guesses or pick a fund.", h: "/budget/sort/" } : null,
    c.data?.thank ? { t: `Send ${c.data.thank} thank-you${c.data.thank === 1 ? "" : "s"} for baby gifts`, s: "Gifts for her savings that haven't been thanked yet.", h: "/budget/held/" } : null,
    c.data?.flagged ? { t: `Look at ${c.data.flagged} flagged purchase${c.data.flagged === 1 ? "" : "s"}`, s: "Ones you marked to come back to.", h: "/budget/purchases/?flagged=1" } : null,
    c.data?.review ? { t: `Check ${c.data.review} possible repeats`, s: "Same store and amount within a few days.", h: "/budget/repeats/" } : null,
  ].filter(Boolean) as { t: string; s: string; h: string }[];
  return (
    <>
      <div className="page-head no-print"><div><h1>Next steps</h1></div><SnapReceipt /></div>
      <div className="card row-list no-print">
        {steps.map((s) => <Link key={s.t} href={s.h} className="li"><div className="grow"><div className="t">{s.t}</div><div className="sub">{s.s}</div></div><span className="btn sm">Go</span></Link>)}
        {c.data && !steps.length && <div className="empty"><b>You&apos;re all caught up</b>Nothing needs you right now.</div>}
      </div>
      {latest.data && latest.data.length > 0 && (
        <section className="card no-print" style={{ marginTop: 16, padding: 16, display: "grid", gap: 8 }}>
          <h2>Latest purchases in the app</h2>
          <p className="small muted">For each account, download from the date shown to today. Starting on that same day is fine: anything already here is skipped.</p>
          <div className="row-list">
            {latest.data.map((r) => {
              const old = daysAgo(r.last) >= STALE_DAYS;
              return (
                <div key={r.id} className="li">
                  <div className="grow"><div className="t">{r.name}</div><div className="sub">{old ? `Get ${shortDate(r.last)} to today` : "Up to date"}</div></div>
                  <span className={old ? "" : "muted"}>{shortDate(r.last)}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}
      <div className="home-overview"><Overview /></div>
    </>
  );
}
