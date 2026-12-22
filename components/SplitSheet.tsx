"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { money, shortDate } from "@/lib/format";
import { useStoreNames } from "@/lib/stores";
import { toast, toastError } from "@/lib/data";
import type { Category, Fund, Tx } from "@/lib/types";
import { InlineSort } from "@/components/InlineSort";
import { ReceiptImage } from "@/components/Receipts";

type Part = { fund: string | null; cat: string | null; amount: string; note?: string };
const cents = (s: string) => Math.round(parseFloat(s.replace(/[$,]/g, "") || "0") * 100);

// Split one purchase (a Costco run) across funds. Amounts are typed as positive dollars.
export function SplitSheet({ tx, receipt, funds, cats, onClose, onDone }: {
  tx: Tx; receipt?: string | null; funds: Fund[]; cats: Category[]; onClose: () => void; onDone: () => void;
}) {
  const store = useStoreNames();
  const total = Math.abs(tx.amount_cents);
  const [parts, setParts] = useState<Part[]>([
    { fund: tx.fund_id ?? tx.guess_fund_id, cat: tx.fund_id ? tx.category_id : tx.guess_category_id, amount: "" },
    { fund: null, cat: null, amount: "" },
  ]);
  const [busy, setBusy] = useState(false);
  const typed = parts.reduce((s, p) => s + cents(p.amount), 0);
  const left = total - typed;
  const set = (i: number, p: Partial<Part>) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const ready = left === 0 && parts.every((p) => p.fund && cents(p.amount) > 0);

  async function save() {
    setBusy(true);
    const sign = tx.amount_cents < 0 ? -1 : 1;
    const { error } = await supabase().rpc("pf_split", {
      p_id: tx.id,
      p_parts: parts.map((p) => ({ fund: p.fund, category: p.cat, amount_cents: sign * cents(p.amount), note: p.note ?? "" })),
    });
    setBusy(false);
    if (error) return toastError(error);
    toast(`Split into ${parts.length}`);
    onDone();
  }

  return (
    <div className="scrim center" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>Split {store.name(tx)}</h2><button className="btn ghost sm" onClick={onClose}>Close</button></header>
        <div className="body">
          <div className="small muted">{shortDate(tx.tx_date)} · {money(total)} total</div>
          {receipt && <ReceiptImage path={receipt} height={280} />}
          {parts.map((p, i) => (
            <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <InlineSort funds={funds} cats={cats} fundId={p.fund} catId={p.cat} onPick={(f, c) => set(i, { fund: f, cat: c })} />
              <input className="input num" inputMode="decimal" style={{ width: 100 }} placeholder="$0.00" value={p.amount} onChange={(e) => set(i, { amount: e.target.value })} />
              {left > 0 && !p.amount && <button className="btn ghost sm" onClick={() => set(i, { amount: (left / 100).toFixed(2) })}>Rest</button>}
              {parts.length > 2 && <button className="btn ghost sm" aria-label="Remove part" onClick={() => setParts(parts.filter((_, j) => j !== i))}>✕</button>}
              <input className="input" style={{ flex: "1 1 100%", fontSize: 16 }} placeholder="What was it? (optional)" value={p.note ?? ""} onChange={(e) => set(i, { note: e.target.value })} />
            </div>
          ))}
          <button className="btn sm" style={{ justifySelf: "start" }} onClick={() => setParts([...parts, { fund: null, cat: null, amount: "" }])}>+ Another part</button>
          <div className="small" style={{ color: left === 0 ? "var(--grn)" : left < 0 ? "var(--red)" : undefined }}>
            {left === 0 ? "Adds up. Ready to save." : left > 0 ? `${money(left)} left to split` : `${money(-left)} too much`}
          </div>
        </div>
        <footer><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={!ready || busy} onClick={save}>Save split</button></footer>
      </div>
    </div>
  );
}
