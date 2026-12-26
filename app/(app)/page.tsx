"use client";
import { useEffect, useState } from "react";
import { HomeMoney, HomeSaving } from "@/components/HomeMoney";
import { SnapReceipt } from "@/components/Receipts";
import { WeekCare, type Whose } from "@/components/Week";
import { useTaxes } from "@/lib/taxes";
import { NICK, weekStart } from "@/lib/week";

const KEY = "pf-home-whose";

// The three things we want to know when we open the app: who to care for this week, what to do to pay bills
// and stay on track, and what we're saving for.
export default function Home() {
  const [whose, setWhose] = useState<Whose>("both");
  useEffect(() => { try { setWhose((localStorage.getItem(KEY) as Whose) || "both"); } catch { /* private browsing */ } }, []);
  const pick = (w: Whose) => { setWhose(w); try { localStorage.setItem(KEY, w); } catch { /* private browsing */ } };
  useTaxes(); // keeps the Taxes fund in step when a new year starts
  return (
    <div className="home-wrap">
      <div className="hello">
        <div><div className="date">Week of {new Date(`${weekStart()}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" })}</div><h1>This week</h1></div>
        <SnapReceipt compact />
      </div>
      <div className="seg wide" role="group" aria-label="Whose list">
        {(["both", "Nathan", "Janessa"] as Whose[]).map((w) => <button key={w} className={whose === w ? "on" : ""} aria-pressed={whose === w} onClick={() => pick(w)}>{w === "both" ? "Both of us" : NICK[w]}</button>)}
      </div>
      <WeekCare whose={whose} />
      <HomeMoney />
      <HomeSaving />
    </div>
  );
}
