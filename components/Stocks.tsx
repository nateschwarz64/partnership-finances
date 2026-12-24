"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, toastError, useQuery } from "@/lib/data";
import { money } from "@/lib/format";
import { removeRow } from "@/lib/removed";

// Stock someone else owns (one of the kids' shares): just its total market value today.
// It's their money, so it never counts toward ours.
type Value = { owner: string; value_cents: number; priced_at: string | null; unpriced: number };
type Holding = { id: string; owner: string; ticker: string; shares: number; priced_at: string | null };

const FRESH_MIN = 15;
let askedThisVisit = false; // one price check per app open is plenty

const when = (at: string) => {
  const d = new Date(at);
  const today = d.toDateString() === new Date().toDateString();
  return today ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

export function Stocks() {
  const values = useQuery<Value[]>("stock_values", (sb) => sb.rpc("pf_stock_values"));
  const list = useQuery<Holding[]>("stocks", (sb) => sb.from("pf_stocks").select("id,owner,ticker,shares,priced_at").order("owner").order("created_at"));
  const [editing, setEditing] = useState(false);
  const [checking, setChecking] = useState(false);

  async function freshPrices() {
    setChecking(true);
    const { error } = await supabase().functions.invoke("pf-stock-prices", { method: "POST" });
    setChecking(false);
    if (error) console.error("stock prices", error);
    values.reload(); list.reload();
  }

  const holdings = list.data ?? [];
  useEffect(() => {
    if (askedThisVisit || !holdings.length) return;
    const old = holdings.some((h) => !h.priced_at || Date.now() - new Date(h.priced_at).getTime() > FRESH_MIN * 60000);
    if (old) { askedThisVisit = true; freshPrices(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdings.length]);

  return (
    <>
      {(values.data ?? []).map((v) => (
        <div key={v.owner} className="card" style={{ padding: 14, display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ flex: 1 }}>
            <div className="small muted">📈 {v.owner}&apos;s stock</div>
            <b className="num" style={{ fontSize: 22 }}>{v.priced_at ? money(v.value_cents, true) : "…"}</b>
            <div className="small muted">
              {checking ? "Getting today's price…" : v.priced_at ? `Market value as of ${when(v.priced_at)}` : "No price yet"}
              {v.unpriced > 0 && v.priced_at ? " · one stock has no price yet" : ""}. Not counted in our money.
            </div>
          </div>
          <button className="btn ghost sm" onClick={() => setEditing(true)}>Edit</button>
        </div>
      ))}
      {!holdings.length && list.data && <button className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => setEditing(true)}>📈 Add someone&apos;s stock</button>}
      {editing && <EditStocks holdings={holdings} onDone={() => { values.reload(); list.reload(); }} onSaved={freshPrices} onClose={() => setEditing(false)} />}
    </>
  );
}

function EditStocks({ holdings, onDone, onSaved, onClose }: { holdings: Holding[]; onDone: () => void; onSaved: () => void; onClose: () => void }) {
  const [owner, setOwner] = useState(holdings[0]?.owner ?? "");
  const [ticker, setTicker] = useState("");
  const [shares, setShares] = useState("");
  const [busy, setBusy] = useState(false);

  async function add() {
    const t = ticker.trim().toUpperCase(), n = Number(shares.replace(/[,\s]/g, ""));
    if (!owner.trim()) return toast("Whose stock is it?");
    if (!/^[A-Z0-9.\-^=]{1,15}$/.test(t)) return toast("Type the stock's ticker, like VTI");
    if (!(n > 0)) return toast("How many shares?");
    setBusy(true);
    const { error } = await supabase().from("pf_stocks").insert({ owner: owner.trim(), ticker: t, shares: n });
    setBusy(false);
    if (error) return toastError(error);
    setTicker(""); setShares(""); onDone(); onSaved();
  }
  async function saveShares(h: Holding, v: string) {
    const n = Number(v.replace(/[,\s]/g, ""));
    if (!(n > 0) || n === Number(h.shares)) return;
    const { error } = await supabase().from("pf_stocks").update({ shares: n }).eq("id", h.id);
    if (error) return toastError(error);
    toast("Saved"); onDone();
  }

  return (
    <div className="scrim center" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>Stock we keep an eye on</h2><button className="btn ghost sm" onClick={onClose}>Close</button></header>
        <div className="body">
          <div className="small muted">Only the total market value shows. The price updates by itself.</div>
          {holdings.map((h) => (
            <div key={h.id} className="small" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ flex: 1 }}>{h.owner} · <b>{h.ticker}</b></span>
              <input className="input num" style={{ width: 100 }} inputMode="decimal" defaultValue={String(Number(h.shares))} aria-label="Shares" onBlur={(e) => saveShares(h, e.target.value)} />
              <span className="muted">shares</span>
              <button className="btn ghost sm" onClick={async () => { if (await removeRow("pf_stocks", h.id, `Removed ${h.ticker}`)) onDone(); }}>Remove</button>
            </div>
          ))}
          <label className="field"><span>Whose</span><input className="input" value={owner} placeholder="Name" onChange={(e) => setOwner(e.target.value)} /></label>
          <div style={{ display: "grid", gap: 8, gridTemplateColumns: "1fr 1fr" }}>
            <label className="field"><span>Ticker</span><input className="input" value={ticker} placeholder="e.g. VTI" autoCapitalize="characters" onChange={(e) => setTicker(e.target.value)} /></label>
            <label className="field"><span>Shares</span><input className="input num" inputMode="decimal" value={shares} placeholder="0" onChange={(e) => setShares(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} /></label>
          </div>
        </div>
        <footer><button className="btn" onClick={onClose}>Done</button><button className="btn pri" disabled={busy} onClick={add}>Add stock</button></footer>
      </div>
    </div>
  );
}
