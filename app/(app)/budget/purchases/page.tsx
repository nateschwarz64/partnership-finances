"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import { addMonths, money, monthKey, monthLabel, shortDate } from "@/lib/format";
import { useStoreNames } from "@/lib/stores";
import { setFlag } from "@/lib/flags";
import { InlineSort } from "@/components/InlineSort";
import { ViewReceipt } from "@/components/Receipts";
import type { Category, Fund, Tx } from "@/lib/types";

// Every purchase, month by month, with search. Flag one to come back to; flagged ones collect here.
export default function Purchases() {
  const [month, setMonth] = useState(monthKey());
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  useEffect(() => { if (new URLSearchParams(location.search).has("flagged")) setFlaggedOnly(true); }, []);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const txs = useQuery<Tx[]>(flaggedOnly ? "purchases:flagged" : `purchases:${month}`, (sb) => {
    let x = sb.from("pf_transactions").select("*").neq("status", "split").neq("status", "review");
    x = flaggedOnly ? x.not("flagged_at", "is", null) : x.eq("month", month);
    return x.order("tx_date", { ascending: false }).limit(2000);
  });
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const cats = useQuery<Category[]>("cats", (sb) => sb.from("pf_categories").select("*").is("archived_at", null).order("name"));
  const receipts = useQuery<{ tx_id: string; path: string }[]>("receipts_tx", (sb) => sb.from("pf_receipts").select("tx_id,path").not("tx_id", "is", null));
  const receiptFor = useMemo(() => new Map((receipts.data ?? []).map((r) => [r.tx_id, r.path])), [receipts.data]);
  const store = useStoreNames();
  const fundById = new Map((funds.data ?? []).map((f) => [f.id, f]));
  const catById = new Map((cats.data ?? []).map((c) => [c.id, c]));
  const where = (t: Tx) => t.fund_id ? `${fundById.get(t.fund_id)?.icon ?? ""} ${fundById.get(t.fund_id)?.name ?? ""}${t.category_id ? ` › ${catById.get(t.category_id)?.name ?? ""}` : ""}` : "Not sorted yet";

  const rows = (txs.data ?? []).filter((t) => {
    if (!q.trim()) return true;
    const s = q.trim().toLowerCase();
    return `${store.name(t)} ${t.description} ${t.memo ?? ""} ${t.note ?? ""} ${t.flag_note ?? ""} ${where(t)} ${money(t.amount_cents)}`.toLowerCase().includes(s);
  });
  const flaggedCount = useQuery<number>("flagged_count", async (sb) => {
    const r = await sb.from("pf_transactions").select("id", { count: "exact", head: true }).not("flagged_at", "is", null);
    return { data: r.count ?? 0, error: r.error };
  });

  async function flag(t: Tx, on: boolean) {
    const r = await setFlag(t.id, on, t.flag_note);
    if (!r) return;
    txs.set((txs.data ?? []).flatMap((x) => (x.id !== t.id ? [x] : flaggedOnly && !on ? [] : [{ ...x, ...r }])));
    flaggedCount.reload();
  }
  async function move(t: Tx, fundId: string, catId: string | null) {
    txs.set((txs.data ?? []).map((x) => (x.id === t.id ? { ...x, fund_id: fundId, category_id: catId } : x)));
    const { error } = await supabase().rpc("pf_sort", { p_ids: [t.id], p_fund: fundId, p_category: catId });
    if (error) { toast(error.message); txs.reload(); } else toast("Moved");
  }

  return (
    <>
      <div className="page-head">
        <div><h1>{flaggedOnly ? "🚩 Flagged" : "All purchases"}</h1><p className="muted">{flaggedOnly ? `${rows.length} to look at` : monthLabel(month)}</p></div>
        <div className="btn-row">
          {!flaggedOnly && <>
            <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">‹</button>
            <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button>
          </>}
          <button className={`btn sm ${flaggedOnly ? "pri" : ""}`} onClick={() => setFlaggedOnly(!flaggedOnly)}>🚩 Flagged{flaggedCount.data ? ` (${flaggedCount.data})` : ""}</button>
        </div>
      </div>
      <input className="input" placeholder="Search store, amount, fund or note" value={q} onChange={(e) => setQ(e.target.value)} style={{ fontSize: 16 }} />
      <div className="card row-list">
        {rows.map((t) => (
          <div key={t.id} className="li" style={{ display: "grid", gap: 6, cursor: "pointer" }} onClick={() => setOpen(open === t.id ? null : t.id)}>
            <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="t">{t.flagged_at ? "🚩 " : ""}{store.name(t)}</div>
                <div className="sub">{shortDate(t.tx_date)} · {where(t)}{t.flag_note ? ` · ${t.flag_note}` : ""}</div>
              </div>
              <div className="num" style={{ fontWeight: 700, color: t.amount_cents > 0 ? "var(--grn)" : undefined }}>{t.amount_cents > 0 ? "+" : ""}{money(t.amount_cents)}</div>
            </div>
            {open === t.id && (
              <div style={{ display: "grid", gap: 8 }} onClick={(e) => e.stopPropagation()}>
                <div className="small muted" style={{ overflowWrap: "anywhere" }}>{t.description}{t.memo ? ` · ${t.memo}` : ""}{t.note ? ` · ${t.note}` : ""}</div>
                <InlineSort funds={funds.data ?? []} cats={cats.data ?? []} fundId={t.fund_id} catId={t.category_id} onPick={(f, c) => move(t, f, c)} />
                <div className="btn-row" style={{ flexWrap: "wrap" }}>
                  {t.flagged_at
                    ? <><button className="btn sm pri" onClick={() => flag(t, false)}>✓ Done, clear the flag</button><button className="btn ghost sm" onClick={() => flag(t, true)}>Change the note</button></>
                    : <button className="btn sm" onClick={() => flag(t, true)}>🚩 Flag</button>}
                  {receiptFor.get(t.id) && <ViewReceipt path={receiptFor.get(t.id)!} />}
                </div>
              </div>
            )}
          </div>
        ))}
        {txs.data && !rows.length && <div className="li muted">{flaggedOnly ? "Nothing flagged. 👍" : "No purchases here."}</div>}
      </div>
    </>
  );
}
