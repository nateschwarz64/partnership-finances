"use client";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { refreshAll, toastError, useQuery } from "@/lib/data";
import { money } from "@/lib/format";
import { targets } from "@/lib/moves";
import type { Fund } from "@/lib/types";

// Decide once where extra money goes: money in the bank with no job yet (Where our money is).
// "Give it a job" suggests a split down this list; nothing moves on its own.
export default function ExtraMoneyPlan() {
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const all = (funds.data ?? []).filter((f) => f.kind === "spending" && !f.personal && f.slug !== "subs");
  const list = targets(all);
  const rest = all.filter((f) => f.spare_rank === null);

  async function saveOrder(next: Fund[], extra?: { id: string; spare_rank: null }) {
    const updates = next.map((f, i) => ({ id: f.id, spare_rank: i + 1, spare_cap_cents: f.spare_cap_cents }));
    funds.set((funds.data ?? []).map((f) => { const u = updates.find((x) => x.id === f.id); return u ? { ...f, ...u } : extra?.id === f.id ? { ...f, spare_rank: null } : f; }));
    const sb = supabase();
    const results = await Promise.all([
      ...updates.map((u) => sb.from("pf_funds").update({ spare_rank: u.spare_rank, spare_cap_cents: u.spare_cap_cents }).eq("id", u.id)),
      ...(extra ? [sb.from("pf_funds").update({ spare_rank: null }).eq("id", extra.id)] : []),
    ]);
    const err = results.find((r) => r.error)?.error;
    if (err) { toastError(err); funds.reload(); } else refreshAll();
  }
  const move = (i: number, d: number) => { const n = [...list]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); saveOrder(n); };
  const setCap = (f: Fund, v: string) => {
    const cap = v.trim() === "" ? null : Math.max(0, Math.round(parseFloat(v.replace(/[$,]/g, "")) * 100));
    saveOrder(list.map((x) => (x.id === f.id ? { ...x, spare_cap_cents: Number.isNaN(cap) ? null : cap } : x)));
  };

  return (
    <>
      <div className="page-head"><div><h1>Where extra money goes</h1><p className="muted">Leftovers stay in the bank as money with no job yet. When you give it a job on <Link href="/budget/money/">Where our money is</Link>, it&apos;s split down this list. Decide it together once; change it any time.</p></div></div>
      <div className="card row-list">
        {list.map((f, i) => (
          <div key={f.id} className="li" style={{ gap: 10 }}>
            <b style={{ width: 22 }}>{i + 1}</b>
            <div className="grow"><div className="t">{f.icon} {f.name}</div>
              <div className="sub">{f.spare_cap_cents === null ? (f.saving && (f.goal_cents || f.slug === "emergency") ? "Until its goal is reached" : "No limit") : `Up to ${money(f.spare_cap_cents, true)} each time`}</div></div>
            <input className="input num" style={{ width: 90 }} inputMode="decimal" placeholder="No limit" defaultValue={f.spare_cap_cents === null ? "" : String(f.spare_cap_cents / 100)}
              onBlur={(e) => setCap(f, e.target.value)} aria-label={`Monthly limit for ${f.name}`} />
            <button className="btn ghost sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
            <button className="btn ghost sm" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
            <button className="btn ghost sm" onClick={() => saveOrder(list.filter((x) => x.id !== f.id), { id: f.id, spare_rank: null })} aria-label={`Take ${f.name} off the list`}>✕</button>
          </div>
        ))}
        {!list.length && <div className="empty"><b>Nothing on the list yet</b>Add where extra money should go, most important first.</div>}
      </div>
      {!!rest.length && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
          <b>Add to the list</b>
          <div className="btn-row" style={{ flexWrap: "wrap" }}>{rest.map((f) => <button key={f.id} className="btn sm" onClick={() => saveOrder([...list, f])}>{f.icon} {f.name}</button>)}</div>
          <div className="small muted">Tip: emergency savings fills up to its 6 months, then the next one on the list gets the rest. An extra mortgage payment goes in Housing.</div>
        </div>
      )}
      <p className="small muted">Personal money and Subscriptions keep their own leftovers, so they aren&apos;t on this list. Nothing moves between funds by itself.</p>
      <p className="small"><Link href="/budget/">Back to Budget</Link></p>
    </>
  );
}
