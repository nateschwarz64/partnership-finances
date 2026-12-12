"use client";
import Link from "next/link";
import { useQuery } from "@/lib/data";
import { SnapReceipt } from "@/components/Receipts";

type Counts = { to_sort: number; review: number; thank: number; flagged: number };

// One list of what to do next. More steps (thank-yous, check-in, month end) join as they're built.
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
  const steps = [
    c.data?.to_sort ? { t: `Sort ${c.data.to_sort} purchases`, s: "Tap to confirm the guesses or pick a fund.", h: "/budget/sort/" } : null,
    c.data?.thank ? { t: `Send ${c.data.thank} thank-you${c.data.thank === 1 ? "" : "s"} for baby gifts`, s: "Gifts for her savings that haven't been thanked yet.", h: "/budget/held/" } : null,
    c.data?.flagged ? { t: `Look at ${c.data.flagged} flagged purchase${c.data.flagged === 1 ? "" : "s"}`, s: "Ones you marked to come back to.", h: "/budget/purchases/?flagged=1" } : null,
    c.data?.review ? { t: `Check ${c.data.review} possible repeats`, s: "Same store and amount within a few days.", h: "/budget/repeats/" } : null,
  ].filter(Boolean) as { t: string; s: string; h: string }[];
  return (
    <>
      <div className="page-head"><div><h1>Next steps</h1></div><SnapReceipt /></div>
      <div className="card row-list">
        {steps.map((s) => <Link key={s.t} href={s.h} className="li"><div className="grow"><div className="t">{s.t}</div><div className="sub">{s.s}</div></div><span className="btn sm">Go</span></Link>)}
        {c.data && !steps.length && <div className="empty"><b>You&apos;re all caught up</b>Nothing needs you right now.</div>}
      </div>
    </>
  );
}
