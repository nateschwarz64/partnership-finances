"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError } from "@/lib/data";
import { money } from "@/lib/format";
import type { Fund } from "@/lib/types";

export type PersonalBalance = { fund_id: string; carried_cents: number; budget_cents: number; spent_cents: number };

// Personal lines shown inside their parent fund's card (Fun): same lines, no card of their own.
export function PersonalLines({ funds, balances, month, current }: { funds: Fund[]; balances: PersonalBalance[]; month: string; current: boolean }) {
  const [editing, setEditing] = useState<Fund | null>(null);
  return (
    <div style={{ display: "grid", gap: 10, borderTop: "1px solid var(--line)", paddingTop: 10 }}>
      <div className="small muted">Personal money: the same amount each month, and what&apos;s left stays with that person.</div>
      {funds.map((f) => <PersonalLine key={f.id} f={f} b={balances.find((x) => x.fund_id === f.id)} month={month} current={current} onEdit={() => setEditing(f)} />)}
      {editing && <AmountSheet fund={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

// Personal money: one line each, the same amount every month, and what isn't spent stays with that person.
// Each line stands on its own: no totals, and nothing moves between them.
export function PersonalCard({ parent, funds, balances, month, current }: { parent?: Fund; funds: Fund[]; balances: PersonalBalance[]; month: string; current: boolean }) {
  const [editing, setEditing] = useState<Fund | null>(null);
  return (
    <div className="card" style={{ padding: 14, display: "grid", gap: 12 }}>
      <div>
        <b style={{ fontSize: 15 }}>{parent ? `${parent.icon ?? ""} ${parent.name} · ` : "🙋 "}Personal money</b>
        <div className="small muted">Each of you gets the same amount every month, no questions asked. Whatever you don&apos;t spend stays yours for next month.</div>
      </div>
      {funds.map((f) => <PersonalLine key={f.id} f={f} b={balances.find((x) => x.fund_id === f.id)} month={month} current={current} onEdit={() => setEditing(f)} />)}
      {editing && <AmountSheet fund={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PersonalLine({ f, b, month, current, onEdit }: { f: Fund; b: PersonalBalance | undefined; month: string; current: boolean; onEdit: () => void }) {
  const carried = b?.carried_cents ?? 0;
  const thisMonth = b?.budget_cents ?? 0;
  const spent = b?.spent_cents ?? 0;
  const available = carried + thisMonth;
  const left = available - spent;
  const pct = available > 0 ? Math.min(100, (100 * Math.max(0, spent)) / available) : spent > 0 ? 100 : 0;
  const color = left < 0 ? "var(--amb)" : "var(--grn)";
  const name = f.name.replace(/'s personal$/i, "");
  const noAmount = !f.monthly_budget_cents && !available && !spent;
  return (
    <div style={{ display: "grid", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Link href={`/budget/purchases/?fund=${f.id}&month=${month}`} style={{ flex: 1, fontWeight: 700, color: "inherit" }}>{f.icon} {name} <span className="muted small">›</span></Link>
        {!noAmount && <b className="num" style={{ color }}>{left < 0 ? `${money(-left, true)} over` : `${money(left, true)} ${current ? "to spend" : "left"}`}</b>}
        {current && <button className="btn ghost sm" onClick={onEdit}>{noAmount ? "Set amount" : "Edit"}</button>}
      </div>
      {noAmount ? (
        <div className="small muted">No monthly amount yet. Tap Set amount to pick one.</div>
      ) : (
        <>
          <div style={{ height: 10, borderRadius: 5, background: "var(--gry-s)" }}><div style={{ width: `${pct}%`, height: "100%", borderRadius: 5, background: color }} /></div>
          <div className="small muted num">
            {money(thisMonth, true)} this month
            {carried > 0 ? ` + ${money(carried, true)} saved from before` : carried < 0 ? ` − ${money(-carried, true)} over from before` : ""}
            {` · ${money(spent, true)} spent`}
          </div>
          {left < 0 && current && <div className="small muted">That&apos;s fine. It just comes out of {name}&apos;s next month, not anyone else&apos;s.</div>}
        </>
      )}
    </div>
  );
}

function AmountSheet({ fund, onClose }: { fund: Fund; onClose: () => void }) {
  const [amount, setAmount] = useState(fund.monthly_budget_cents ? String(fund.monthly_budget_cents / 100) : "");
  const [busy, setBusy] = useState(false);
  const name = fund.name.replace(/'s personal$/i, "");
  async function save() {
    const cents = Math.round(parseFloat(amount.replace(/[$,]/g, "") || "0") * 100);
    if (Number.isNaN(cents) || cents < 0) return toast("Type an amount, like 50");
    setBusy(true);
    const { error } = await supabase().rpc("pf_set_personal_amount", { p_fund: fund.id, p_cents: cents });
    setBusy(false);
    if (error) return toastError(error);
    toast(`${name} gets ${money(cents, true)} a month`);
    refreshAll(); onClose();
  }
  return (
    <div className="scrim center" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>{fund.icon} {name}&apos;s monthly amount</h2><button className="btn ghost sm" onClick={onClose}>Close</button></header>
        <div className="body">
          <label className="small">Each month<input className="input num" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} placeholder="$0" /></label>
          <div className="small muted">Starts this month. What&apos;s already been saved from earlier months stays as it is.</div>
        </div>
        <footer><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={busy} onClick={save}>Save</button></footer>
      </div>
    </div>
  );
}
