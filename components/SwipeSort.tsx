"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { money, shortDate } from "@/lib/format";
import type { Category, Fund, Tx } from "@/lib/types";
import { childFunds, firstCat, topFunds } from "@/lib/funds";
import { ViewReceipt } from "@/components/Receipts";
import { Occasions } from "@/components/Occasions";
import type { MixPick } from "@/lib/stores";
import { AmazonHelp } from "@/components/AmazonHelp";

// One purchase at a time. Swipe right to take the guess, left (or Pick) to choose.
export function SwipeSort({ rows, funds, cats, name, fact, receiptFor, onApply, onRemoveRepeat, onSplit, mixed, onNote, onToggleMixed, onFlag }: {
  rows: Tx[]; funds: Fund[]; cats: Category[]; name: (t: Tx) => string; fact: (t: Tx) => string | null;
  receiptFor: Map<string, string>; onApply: (id: string, fund: string, cat: string | null) => void;
  onRemoveRepeat: (id: string) => void; onSplit: (t: Tx) => void;
  mixed: (t: Tx) => MixPick[] | null; onNote: (id: string, note: string) => void; onToggleMixed: (t: Tx) => void; onFlag: (t: Tx) => void;
}) {
  const [later, setLater] = useState<string[]>([]);
  const [dx, setDx] = useState(0);
  const [picking, setPicking] = useState(false);
  const [pickFund, setPickFund] = useState<string | null>(null);
  const start = useRef<number | null>(null);

  const queue = [...rows.filter((r) => !later.includes(r.id)), ...later.map((id) => rows.find((r) => r.id === id)).filter(Boolean) as Tx[]];
  const tx = queue[0];
  if (!tx) return null;
  const fundById = new Map(funds.map((f) => [f.id, f]));
  const catName = (id: string | null) => cats.find((c) => c.id === id)?.name;
  const guess = tx.guess_fund_id ? `${fundById.get(tx.guess_fund_id)?.icon ?? ""} ${fundById.get(tx.guess_fund_id)?.name}${tx.guess_category_id ? ` › ${catName(tx.guess_category_id)}` : ""}` : null;
  const repeat = tx.status === "review";
  const line = fact(tx);
  const mix = tx.amount_cents < 0 ? mixed(tx) : null;

  const reset = () => { setDx(0); setPicking(false); setPickFund(null); };
  const useGuess = () => { if (tx.guess_fund_id) { onApply(tx.id, tx.guess_fund_id, tx.guess_category_id); reset(); } };
  const skip = () => { setLater((l) => [...l.filter((x) => x !== tx.id), tx.id]); reset(); };
  const pick = (f: Fund) => { if (f.kind !== "spending") { onApply(tx.id, f.id, null); reset(); } else setPickFund(f.id); };

  function end() {
    if (start.current === null) return;
    start.current = null;
    if (dx > 90 && !repeat) { if (guess) useGuess(); else { setDx(0); setPicking(true); } }
    else if (dx < -90) { setDx(0); setPicking(true); }
    else setDx(0);
  }

  const tint = dx > 40 ? "var(--grn-s)" : dx < -40 ? "var(--blu-s)" : "var(--card)";
  return (
    <div style={{ display: "grid", gap: 10, maxWidth: 480, margin: "0 auto", width: "100%" }}>
      <div className="small muted" style={{ textAlign: "center" }}>{queue.length} to go{later.length ? ` · ${later.length} saved for later` : ""}</div>
      <div className={`card swipe-card ${start.current !== null ? "dragging" : ""}`} key={tx.id}
        style={{ padding: 20, display: "grid", gap: 8, background: tint, transform: `translateX(${dx}px) rotate(${dx / 30}deg)`, animation: "pop .18s ease-out" }}
        onPointerDown={(e) => { if (picking) return; start.current = e.clientX; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); }}
        onPointerMove={(e) => { if (start.current !== null) setDx(e.clientX - start.current); }}
        onPointerUp={end} onPointerCancel={() => { start.current = null; setDx(0); }}>
        <div className="small muted">{shortDate(tx.tx_date)}</div>
        <div style={{ fontSize: 24, fontWeight: 800, lineHeight: 1.2 }}>{tx.flagged_at ? "🚩 " : ""}{name(tx)}</div>
        {tx.flag_note && <div className="small" style={{ color: "var(--amb)" }}>🚩 {tx.flag_note}</div>}
        <div className="num" style={{ fontSize: 30, fontWeight: 800, color: tx.amount_cents > 0 ? "var(--grn)" : undefined }}>{tx.amount_cents > 0 ? "+" : ""}{money(tx.amount_cents)}</div>
        <div className="small muted" style={{ overflowWrap: "anywhere" }}>{tx.description}</div>
        {line && <div className="small" style={{ background: "var(--acc-s)", borderRadius: 10, padding: "6px 10px" }}>{line}</div>}
        {repeat ? <div className="small" style={{ color: "var(--amb)", fontWeight: 700 }}>This looks like a repeat of one already here. <Link href="/budget/repeats/" onPointerDown={(e) => e.stopPropagation()} style={{ textDecoration: "underline" }}>See them side by side</Link></div>
          : mix ? <div className="small">{name(tx)} is different every time, so no guess. Tap where it went{mix.length ? ", or Pick" : ""}.</div>
          : guess ? <div className="small">Guess: <b>{guess}</b></div> : <div className="small muted">No guess yet. Swipe either way to pick.</div>}
        {mix && !repeat && (
          <div onPointerDown={(e) => e.stopPropagation()} style={{ display: "grid", gap: 8 }}>
            {mix.length > 0 && <div className="btn-row" style={{ flexWrap: "wrap" }}>
              {mix.map((m) => <button key={m.fund_id + m.category_id} className="btn sm" onClick={() => { onApply(tx.id, m.fund_id, m.category_id); reset(); }}>
                {fundById.get(m.fund_id)?.icon} {catName(m.category_id)}</button>)}
            </div>}
          </div>
        )}
        {!repeat && <input key={tx.id} defaultValue={tx.note ?? ""} placeholder={mix ? "What was it? (optional, e.g. diapers, phone case)" : "Note (optional): what was it for?"}
          onPointerDown={(e) => e.stopPropagation()}
          onBlur={(e) => { const v = e.target.value.trim(); if (v !== (tx.note ?? "")) onNote(tx.id, v); }}
          style={{ fontSize: 16, padding: "8px 10px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--card)", color: "var(--fg)" }} />}
        <div><AmazonHelp tx={tx} /></div>
        {receiptFor.get(tx.id) && <div><ViewReceipt path={receiptFor.get(tx.id)!} /></div>}
        {!picking && !repeat && <div className="small muted" style={{ textAlign: "center" }}>← pick · {guess ? "use guess →" : "pick →"}</div>}
        {tx.amount_cents < 0 && tx.payee_key && !repeat && <button className="linklike small muted" style={{ justifySelf: "center" }} onPointerDown={(e) => e.stopPropagation()} onClick={() => onToggleMixed(tx)}>
          {mix ? "This store is usually the same: guess again" : "Different every time? Stop guessing this store"}</button>}
      </div>

      {repeat ? (
        <div className="btn-row" style={{ justifyContent: "center" }}>
          <button className="btn pri" onClick={() => { onRemoveRepeat(tx.id); reset(); }}>Remove the repeat</button>
          <button className="btn" onClick={() => setPicking(true)}>Not a repeat, sort it</button>
          <button className="btn ghost" onClick={skip}>Later</button>
        </div>
      ) : !picking ? (
        <div className="btn-row" style={{ justifyContent: "center", flexWrap: "wrap" }}>
          {guess && <button className="btn pri" onClick={useGuess}>✓ Use guess</button>}
          <button className="btn" onClick={() => setPicking(true)}>Pick</button>
          {tx.amount_cents < 0 && <button className="btn" onClick={() => onSplit(tx)}>Split</button>}
          {tx.amount_cents < 0 && <Occasions cats={cats} size="" onPick={(f, c) => { onApply(tx.id, f, c); reset(); }} />}
          <button className="btn ghost" onClick={() => { onFlag(tx); skip(); }}>🚩 Flag</button>
          <button className="btn ghost" onClick={skip}>Later</button>
        </div>
      ) : null}

      {picking && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 10 }}>
          {!pickFund ? (
            <>
              <b>Which fund?</b>
              <div className="btn-row" style={{ flexWrap: "wrap" }}>
                {topFunds(funds).map((f) => <button key={f.id} className="btn sm" onClick={() => pick(f)}>{f.icon} {f.name}</button>)}
              </div>
            </>
          ) : (
            <>
              <b>{fundById.get(pickFund)?.icon} {fundById.get(pickFund)?.name}: which category?</b>
              <div className="btn-row" style={{ flexWrap: "wrap" }}>
                {cats.filter((c) => c.fund_id === pickFund).map((c) => <button key={c.id} className="btn sm" onClick={() => { onApply(tx.id, pickFund, c.id); reset(); }}>{c.name}</button>)}
                {childFunds(funds, pickFund).map((k) => <button key={k.id} className="btn sm" onClick={() => { onApply(tx.id, k.id, firstCat(cats, k.id)); reset(); }}>{k.icon} {k.name}</button>)}
              </div>
              <button className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => setPickFund(null)}>‹ Other fund</button>
            </>
          )}
          <button className="btn ghost sm" style={{ justifySelf: "start" }} onClick={reset}>Cancel</button>
        </div>
      )}
    </div>
  );
}
