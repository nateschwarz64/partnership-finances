"use client";
import Link from "next/link";
import { money } from "@/lib/format";
import { useSupport } from "@/lib/support";

// Do partners' current pledges cover the budget? A bar from what's pledged to what the budget needs
// (the budget plus taxes and the AIMS fee, less AIMS's own monthly amount).
export function PledgeBar() {
  const { now } = useSupport();
  const pledged = now?.pledged ?? 0, needed = now?.needed ?? 0;
  const pct = needed ? Math.round((pledged / needed) * 100) : 0;
  const covered = !!now && needed > 0 && pledged >= needed;
  return (
    <Link href="/partners/" className="card" style={{ display: "block", padding: "14px 16px", color: "inherit", textDecoration: "none" }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, marginBottom: 6 }}>
        <span>Pledges <b>{now ? money(pledged, true) : "…"}</b>/mo</span><span>Budget needs <b>{now ? money(needed, true) : "…"}</b>/mo</span></div>
      <div style={{ height: 16, background: "var(--gry-s)", borderRadius: 8, overflow: "hidden" }}>
        <div style={{ width: `${Math.min(100, pct)}%`, height: "100%", background: covered ? "var(--grn)" : "var(--amb)", borderRadius: 8 }} /></div>
      <div className="sub" style={{ marginTop: 6 }}>{!now ? "Adding it up…" : !needed ? "No budget set for this month yet" : covered ? `${pct}% · pledges cover the budget 🎉` : `${pct}% · ${money(needed - pledged, true)} a month short of what the budget needs`}</div>
    </Link>
  );
}
