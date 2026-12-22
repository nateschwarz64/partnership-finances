"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { toastError } from "@/lib/data";
import type { Category, Fund } from "@/lib/types";
import { childFunds, firstCat, topFunds } from "@/lib/funds";

// Pick a fund, then a category (or add a new one). Non-spending funds need no category.
export function FundPicker({ count, funds, cats, onCats, onPick }: {
  count: number; funds: Fund[]; cats: Category[]; onCats: (c: Category[]) => void; onPick: (fund: string, cat: string | null) => void;
}) {
  const [fund, setFund] = useState<string | null>(null);
  const [newCat, setNewCat] = useState("");
  async function addCategory() {
    if (!fund || !newCat.trim()) return;
    const { data, error } = await supabase().from("pf_categories").insert({ fund_id: fund, name: newCat.trim() }).select().single();
    if (error) return toastError(error);
    onCats([...cats, data as Category]); setNewCat("");
    onPick(fund, (data as Category).id);
  }
  return (
    <div className="card" style={{ padding: 14, display: "grid", gap: 10, position: "sticky", top: 64, zIndex: 5 }}>
      <b>{count} ticked. Which fund?</b>
      <div className="btn-row" style={{ flexWrap: "wrap" }}>
        {topFunds(funds).map((f) => <button key={f.id} className={`btn sm ${fund === f.id ? "pri" : ""}`} onClick={() => (f.kind === "spending" ? setFund(f.id) : onPick(f.id, null))}>{f.icon} {f.name}</button>)}
      </div>
      {fund && (
        <div className="btn-row" style={{ flexWrap: "wrap" }}>
          {cats.filter((c) => c.fund_id === fund).map((c) => <button key={c.id} className="btn sm" onClick={() => onPick(fund, c.id)}>{c.name}</button>)}
          {childFunds(funds, fund).map((k) => <button key={k.id} className="btn sm" onClick={() => onPick(k.id, firstCat(cats, k.id))}>{k.icon} {k.name}</button>)}
          <input className="input" style={{ maxWidth: 180 }} placeholder="New category" value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCategory()} />
        </div>
      )}
    </div>
  );
}
