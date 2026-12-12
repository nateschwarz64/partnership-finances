"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, useQuery } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import type { Fund } from "@/lib/types";
import { GiverPicker } from "@/components/GiverPicker";

type Bal = { fund_id: string; in_cents: number; out_cents: number; balance_cents: number };
type Gift = { id: string; fund_id: string; tx_id: string | null; giver: string; amount_cents: number; gift_date: string; note: string | null; thanked_at: string | null };

// Money held for someone (gifts for the baby's savings) that sits in our checking until it's moved to her.
export default function Held() {
  const funds = useQuery<Fund[]>("held_funds", (sb) => sb.from("pf_funds").select("*").eq("kind", "held").is("archived_at", null).order("sort"));
  const bals = useQuery<Bal[]>("held_balances", (sb) => sb.from("pf_v_held_balances").select("*"));
  const gifts = useQuery<Gift[]>("held_gifts", (sb) => sb.from("pf_fund_gifts").select("*").order("gift_date", { ascending: false }).limit(500));
  const [adding, setAdding] = useState<string | null>(null);
  const [giver, setGiver] = useState(""); const [partnerId, setPartnerId] = useState<string | null>(null); const [picking, setPicking] = useState(false); const [amt, setAmt] = useState(""); const [note, setNote] = useState("");
  const [on, setOn] = useState(new Date().toLocaleDateString("en-CA"));

  async function rename(f: Fund) {
    const name = window.prompt("What should this be called?", f.name)?.trim();
    if (!name || name === f.name) return;
    const { error } = await supabase().from("pf_funds").update({ name }).eq("id", f.id);
    if (error) return toast(error.message);
    refreshAll(); funds.reload();
  }
  async function addGift(fund: string) {
    const cents = Math.round(parseFloat(amt.replace(/[$,]/g, "") || "0") * 100);
    if (!giver.trim() || cents <= 0) return toast("Add who gave it and how much");
    const { error } = await supabase().from("pf_fund_gifts").insert({ fund_id: fund, giver: giver.trim(), partner_id: partnerId, amount_cents: cents, gift_date: on, note: note || null });
    if (error) return toast(error.message);
    setAdding(null); setGiver(""); setPartnerId(null); setAmt(""); setNote(""); gifts.reload(); refreshAll();
  }
  async function thank(g: Gift) {
    const thanked_at = g.thanked_at ? null : new Date().toLocaleDateString("en-CA");
    gifts.set((gifts.data ?? []).map((x) => (x.id === g.id ? { ...x, thanked_at } : x)));
    const { error } = await supabase().from("pf_fund_gifts").update({ thanked_at }).eq("id", g.id);
    if (error) { toast(error.message); gifts.reload(); } else refreshAll();
  }
  async function remove(g: Gift) {
    if (!window.confirm(`Remove the gift from ${g.giver}?`)) return;
    const { error } = await supabase().from("pf_fund_gifts").delete().eq("id", g.id);
    if (error) return toast(error.message);
    gifts.reload(); refreshAll();
  }

  return (
    <>
      {(funds.data ?? []).map((f) => {
        const b = bals.data?.find((x) => x.fund_id === f.id);
        const list = (gifts.data ?? []).filter((g) => g.fund_id === f.id);
        const toThank = list.filter((g) => !g.thanked_at).length;
        return (
          <div key={f.id} style={{ display: "grid", gap: 12 }}>
            <div className="page-head">
              <div><h1>{f.icon} {f.name}</h1><p className="muted">Gifts for her, kept separate from household money and partner support.</p></div>
              <button className="btn ghost sm" onClick={() => rename(f)}>Rename</button>
            </div>
            <div className="card" style={{ padding: 18, display: "grid", gap: 4, background: "linear-gradient(135deg,#0F7C6E,#18A08C)", color: "#fff" }}>
              <div style={{ opacity: 0.85, fontSize: 13 }}>Set aside in checking for her</div>
              <div style={{ fontSize: 34, fontWeight: 800 }}>{money(b?.balance_cents ?? 0, true)}</div>
              <div style={{ opacity: 0.9, fontSize: 13 }}>{money(b?.in_cents ?? 0, true)} given · {money(b?.out_cents ?? 0, true)} moved to her account or spent on her</div>
            </div>
            <div className="small muted">
              When a gift for her lands in checking, sort the deposit to <b>{f.name}</b> (it&apos;ll ask who gave it). When you move money into her own account, sort that withdrawal to {f.name} too.
            </div>
            <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center" }}>
                <b style={{ flex: 1 }}>Gifts{toThank ? ` · ${toThank} thank-you${toThank === 1 ? "" : "s"} to send` : ""}</b>
                <button className="btn sm" onClick={() => setAdding(f.id)}>+ Log a gift</button>
              </div>
              {adding === f.id && (
                <div style={{ display: "grid", gap: 6, background: "var(--col)", padding: 10, borderRadius: 10 }}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button className="btn" style={{ flex: "2 1 160px", justifyContent: "flex-start" }} onClick={() => setPicking(true)}>{giver || "Who gave it?"}</button>
                    <input className="input num" style={{ flex: "1 1 90px" }} inputMode="decimal" placeholder="$0" value={amt} onChange={(e) => setAmt(e.target.value)} />
                    <input className="input" style={{ flex: "1 1 140px" }} type="date" value={on} onChange={(e) => setOn(e.target.value)} />
                  </div>
                  <input className="input" placeholder="Note (optional), e.g. check, for her college fund" value={note} onChange={(e) => setNote(e.target.value)} />
                  <div className="btn-row"><button className="btn pri sm" onClick={() => addGift(f.id)}>Save</button><button className="btn sm" onClick={() => setAdding(null)}>Cancel</button></div>
                  <div className="small muted">For cash or checks. Bank deposits you sort to {f.name} are logged automatically.</div>
                </div>
              )}
              {picking && <GiverPicker title="Who gave it?" onDone={(g) => { setPicking(false); if (g) { setGiver(g.giver); setPartnerId(g.partner_id); } }} />}
              {list.map((g) => (
                <div key={g.id} style={{ display: "flex", gap: 10, alignItems: "center", borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                  <div className="grow" style={{ flex: 1, minWidth: 0 }}>
                    <b>{g.giver}</b> <span className="num">{money(g.amount_cents, true)}</span>
                    <div className="small muted">{shortDate(g.gift_date)}{g.note ? ` · ${g.note}` : ""}{g.tx_id ? " · in checking" : ""}</div>
                  </div>
                  <button className={`btn sm ${g.thanked_at ? "" : "pri"}`} onClick={() => thank(g)}>{g.thanked_at ? "Thanked ✓" : "Mark thanked"}</button>
                  <button className="btn ghost sm" aria-label="Remove" onClick={() => remove(g)}>✕</button>
                </div>
              ))}
              {gifts.data && !list.length && <div className="small muted">No gifts logged yet.</div>}
            </div>
          </div>
        );
      })}
      <p className="small"><Link href="/budget/">Back to Budget</Link></p>
    </>
  );
}
