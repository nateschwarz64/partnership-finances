"use client";
import { useCallback, useEffect, useState } from "react";
import { HomeMoney, HomeSaving } from "@/components/HomeMoney";
import { SnapReceipt } from "@/components/Receipts";
import { TodaySort } from "@/components/TodaySort";
import { WeekCare, type Whose } from "@/components/Week";
import { useQuery } from "@/lib/data";
import { useTaxes } from "@/lib/taxes";
import { NICK } from "@/lib/week";

const KEY = "pf-home-whose";
type Counts = { sort?: number; care?: number; money?: number };

// Open the app and there's one list of small things to do, each finished right here with a tap or two:
// purchases to sort, partners to reach and thank, bills and reminders. Then what we're saving for.
export default function Today() {
  const [whose, setWhose] = useState<Whose>("both");
  useEffect(() => { try { setWhose((localStorage.getItem(KEY) as Whose) || "both"); } catch { /* private browsing */ } }, []);
  const pick = (w: Whose) => { setWhose(w); try { localStorage.setItem(KEY, w); } catch { /* private browsing */ } };
  useTaxes(); // keeps the Taxes fund in step when a new year starts
  const [n, setN] = useState<Counts>({});
  const care = useCallback((v: number) => setN((c) => ({ ...c, care: v })), []);
  const money = useCallback((v: number) => setN((c) => ({ ...c, money: v })), []);
  // Same list TodaySort shows, so this costs nothing extra.
  const toSort = useQuery<{ id: string }[]>("today_to_sort", (sb) => sb.from("pf_transactions").select("*").eq("status", "to_sort").is("split_of", null).order("tx_date", { ascending: false }).limit(200));
  const sort = toSort.data?.length;
  const ready = sort !== undefined && n.care !== undefined && n.money !== undefined;
  const chips = [
    sort ? { id: "sort", t: `🧾 ${sort >= 200 ? "200+" : sort} to sort` } : null,
    n.care ? { id: "care", t: `💛 ${n.care} ${n.care === 1 ? "partner" : "partners"}` } : null,
    n.money ? { id: "money", t: `📅 ${n.money} money ${n.money === 1 ? "thing" : "things"}` } : null,
  ].filter(Boolean) as { id: string; t: string }[];
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="home-wrap">
      <div className="hello">
        <div><div className="date">{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</div><h1>Today</h1></div>
        <SnapReceipt compact />
      </div>
      <div className="today-sum" role="status">
        {!ready ? <span className="muted small">Getting today&apos;s list…</span>
          : chips.length ? <>{chips.map((c) => <button key={c.id} className="chip-btn" onClick={() => go(c.id)}>{c.t}</button>)}</>
          : <b>You&apos;re all caught up 🎉</b>}
      </div>
      <TodaySort />
      <div className="seg wide" role="group" aria-label="Whose list">
        {(["both", "Nathan", "Janessa"] as Whose[]).map((w) => <button key={w} className={whose === w ? "on" : ""} aria-pressed={whose === w} onClick={() => pick(w)}>{w === "both" ? "Both of us" : NICK[w]}</button>)}
      </div>
      <WeekCare whose={whose} thankHere onCount={care} />
      <HomeMoney onCount={money} />
      <HomeSaving />
    </div>
  );
}
