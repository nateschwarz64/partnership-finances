"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError } from "@/lib/data";
import { money } from "@/lib/format";
import type { Fund } from "@/lib/types";

export type Option = { fund: Fund; hint?: string };

// One move of budget between two funds for this month.
export function MoveSheet({ title, intro, month, kind, from, to, fromId, toId, amount, onClose }: {
  title: string; intro?: string; month: string; kind: "move" | "cover";
  from: Option[]; to: Option[]; fromId?: string; toId?: string; amount: number; onClose: () => void;
}) {
  const [f, setF] = useState(fromId ?? from[0]?.fund.id ?? "");
  const [t, setT] = useState(toId ?? to.find((o) => o.fund.id !== (fromId ?? from[0]?.fund.id))?.fund.id ?? "");
  const [amt, setAmt] = useState(amount > 0 ? (amount / 100).toFixed(0) : "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const cents = Math.round(parseFloat(amt.replace(/[$,]/g, "") || "0") * 100);

  async function save() {
    if (!f || !t || f === t || cents <= 0) return toast("Pick two different funds and an amount");
    setBusy(true);
    const { error } = await supabase().rpc("pf_move_money", { p_month: month, p_kind: kind, p_moves: [{ from: f, to: t, amount_cents: cents, note }] });
    setBusy(false);
    if (error) return toastError(error);
    const name = (id: string) => [...from, ...to].find((o) => o.fund.id === id)?.fund.name;
    toast(`Moved ${money(cents, true)} from ${name(f)} to ${name(t)}`);
    refreshAll(); onClose();
  }
  const pick = (opts: Option[], v: string, set: (v: string) => void, label: string) => (
    <label className="small">{label}
      <select className="input" value={v} onChange={(e) => set(e.target.value)}>
        {opts.map((o) => <option key={o.fund.id} value={o.fund.id}>{o.fund.icon} {o.fund.name}{o.hint ? ` · ${o.hint}` : ""}</option>)}
      </select>
    </label>
  );
  return (
    <div className="scrim center" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>{title}</h2><button className="btn ghost sm" onClick={onClose}>Close</button></header>
        <div className="body">
          {intro && <div className="small muted">{intro}</div>}
          {pick(from, f, setF, "Take from")}
          {pick(to, t, setT, "Give to")}
          <label className="small">Amount<input className="input num" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="$0" /></label>
          <label className="small">Why (optional)<input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Car repair, birthday gift" /></label>
        </div>
        <footer><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={busy} onClick={save}>Move {cents > 0 ? money(cents, true) : ""}</button></footer>
      </div>
    </div>
  );
}
