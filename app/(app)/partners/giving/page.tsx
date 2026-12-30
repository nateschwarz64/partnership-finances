"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@/lib/data";
import { addMonths, money, monthLabel, shortDate } from "@/lib/format";
import { pname, type Partner } from "@/lib/partners";
import { givingTotals, isAims, usePartnerGiving, useSupport } from "@/lib/support";

type G = { id: string; partner_id: string | null; donor_name: string | null; gift_date: string; amount_cents: number; notes: string | null };

// Personal support, every month: what partners gave, never counting AIMS's own monthly amount.
export default function Giving() {
  const giving = usePartnerGiving();
  const { now: support } = useSupport();
  const rows = giving.data ?? [];
  const gv = givingTotals(rows);
  const [open, setOpen] = useState<string | null>(null);
  const years = [...new Set(rows.map((r) => r.month.slice(0, 4)))];
  return (
    <>
      <div className="page-head"><div>
        <Link href="/partners/" className="muted small">‹ Partners</Link>
        <h1>Personal support</h1>
        <p className="muted">Everything partners have given, month by month. AIMS&apos;s own monthly amount isn&apos;t counted.</p>
      </div></div>
      <div className="card" style={{ padding: 14, display: "flex", justifyContent: "space-around", flexWrap: "wrap", gap: 12, textAlign: "center" }}>
        <div><div className="sub">This month</div><div style={{ fontSize: 22, fontWeight: 800 }}>{giving.data ? money(gv.thisMonth, true) : "…"}</div></div>
        <div><div className="sub">Promised</div><div style={{ fontSize: 22, fontWeight: 800 }}>{support ? `${money(support.pledged, true)}/mo` : "…"}</div></div>
        <div><div className="sub">All time</div><div style={{ fontSize: 22, fontWeight: 800 }}>{giving.data ? money(gv.allTime, true) : "…"}</div>
          {gv.since && <div className="sub">since {monthLabel(gv.since)}</div>}</div>
      </div>
      {giving.data && !rows.length && <div className="card" style={{ padding: 14 }} >No gifts brought in yet.</div>}
      {years.map((y) => {
        const ms = rows.filter((r) => r.month.startsWith(y));
        const total = ms.reduce((t, r) => t + Number(r.given_cents), 0);
        return (
          <div key={y} className="card row-list">
            <div className="li" style={{ display: "flex", justifyContent: "space-between" }}><b>{y}</b><b>{money(total, true)}</b></div>
            {ms.map((r) => (
              <div key={r.month}>
                <button className="li linklike" style={{ display: "flex", width: "100%", justifyContent: "space-between", alignItems: "center", textAlign: "left" }} onClick={() => setOpen(open === r.month ? null : r.month)}>
                  <span><span className="t">{monthLabel(r.month).split(" ")[0]}</span> <span className="sub">· {r.givers} {r.givers === 1 ? "giver" : "givers"}</span></span>
                  <span><b>{money(Number(r.given_cents), true)}</b> <span className="muted">{open === r.month ? "▾" : "›"}</span></span>
                </button>
                {open === r.month && <MonthGifts month={r.month} />}
              </div>
            ))}
          </div>
        );
      })}
    </>
  );
}

// The gifts behind one month, biggest first.
function MonthGifts({ month }: { month: string }) {
  const partners = useQuery<Partner[]>("partners", (sb) => sb.from("pf_partners").select("*").is("archived_at", null).order("last_name").order("first_name"));
  const gifts = useQuery<G[]>(`gifts_month:${month}`, (sb) => sb.from("pf_gifts").select("id,partner_id,donor_name,gift_date,amount_cents,notes").gte("gift_date", month).lt("gift_date", addMonths(month, 1)).order("amount_cents", { ascending: false }));
  const byId = new Map((partners.data ?? []).map((p) => [p.id, p]));
  const list = (gifts.data ?? []).filter((g) => !(g.partner_id && byId.get(g.partner_id) && isAims(byId.get(g.partner_id)!)) && g.donor_name?.trim().toUpperCase() !== "AIMS");
  if (!gifts.data || !partners.data) return <div className="li muted small">Loading…</div>;
  return (
    <>
      {list.map((g) => {
        const p = g.partner_id ? byId.get(g.partner_id) : undefined;
        const name = p ? pname(p) : g.donor_name || "Someone";
        const row = <><span className="grow" style={{ minWidth: 0 }}>{name}<span className="sub"> · {shortDate(g.gift_date)}{g.notes ? ` · ${g.notes}` : ""}</span></span><span>{money(g.amount_cents)}</span></>;
        return p
          ? <Link key={g.id} href={`/partners/p/?id=${p.id}`} className="li small" style={{ display: "flex", gap: 8, paddingLeft: 24 }}>{row}</Link>
          : <div key={g.id} className="li small" style={{ display: "flex", gap: 8, paddingLeft: 24 }}>{row}</div>;
      })}
    </>
  );
}
