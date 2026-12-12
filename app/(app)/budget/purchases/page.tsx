"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import { addMonths, money, monthKey, monthLabel, shortDate } from "@/lib/format";
import { useStoreNames } from "@/lib/stores";
import { setFlag } from "@/lib/flags";
import { InlineSort } from "@/components/InlineSort";
import { ViewReceipt } from "@/components/Receipts";
import { SplitSheet } from "@/components/SplitSheet";
import { AmazonHelp } from "@/components/AmazonHelp";
import type { Category, Fund, Tx } from "@/lib/types";
import Link from "next/link";
import { billsDue, billWindow, type Bill, type BillLine } from "@/lib/bills";

// Every purchase, month by month, with search. Flag one to come back to; flagged ones collect here.
export default function Purchases() {
  const qs0 = typeof window !== "undefined" ? new URLSearchParams(location.search) : null;
  const [month, setMonth] = useState(() => (/^\d{4}-\d{2}-01$/.test(qs0?.get("month") ?? "") ? qs0!.get("month")! : monthKey()));
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [fundId, setFundId] = useState<string | null>(() => qs0?.get("fund") ?? null);
  useEffect(() => {
    const qs = new URLSearchParams(location.search);
    if (qs.has("flagged")) setFlaggedOnly(true);
    if (qs.get("fund")) setFundId(qs.get("fund"));
    if (/^\d{4}-\d{2}-01$/.test(qs.get("month") ?? "")) setMonth(qs.get("month")!);
  }, []);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [splitting, setSplitting] = useState<Tx | null>(null);
  const txs = useQuery<Tx[]>(flaggedOnly ? "purchases:flagged" : `purchases:${month}:${fundId ?? ""}`, (sb) => {
    let x = sb.from("pf_transactions").select("*").neq("status", "split").neq("status", "review");
    x = flaggedOnly ? x.not("flagged_at", "is", null) : x.eq("month", month);
    if (fundId && !flaggedOnly) x = x.eq("fund_id", fundId);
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

  // Typing searches every month (bank wording and notes); your renamed store names match within the month shown.
  const term = q.trim().replace(/[%,()]/g, " ").trim();
  const everywhere = useQuery<Tx[]>(`purchases_search:${term}:${fundId ?? ""}`, (sb) => {
    if (term.length < 2) return Promise.resolve({ data: [], error: null }) as never;
    let x = sb.from("pf_transactions").select("*").neq("status", "split").neq("status", "review")
      .or(`description.ilike.%${term}%,memo.ilike.%${term}%,note.ilike.%${term}%,flag_note.ilike.%${term}%`);
    if (fundId) x = x.eq("fund_id", fundId);
    return x.order("tx_date", { ascending: false }).limit(500);
  });
  const searchAll = !flaggedOnly && term.length >= 2;
  const pool = searchAll ? [...new Map([...(everywhere.data ?? []), ...(txs.data ?? [])].map((t) => [t.id, t])).values()].sort((a, b) => b.tx_date.localeCompare(a.tx_date)) : (txs.data ?? []);
  const rows = pool.filter((t) => {
    if (!q.trim()) return true;
    const s = q.trim().toLowerCase();
    return `${store.name(t)} ${t.description} ${t.memo ?? ""} ${t.note ?? ""} ${t.flag_note ?? ""} ${where(t)} ${money(t.amount_cents)}`.toLowerCase().includes(s);
  });
  const fund = fundId ? fundById.get(fundId) : undefined;
  const spentTotal = (txs.data ?? []).reduce((a, t) => a - t.amount_cents, 0);
  const bycat = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of txs.data ?? []) { const k = t.category_id ? catById.get(t.category_id)?.name ?? "Other" : "No category"; m.set(k, (m.get(k) ?? 0) - t.amount_cents); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txs.data, cats.data]);
  const bills = useQuery<Bill[]>("bills", (sb) => sb.from("pf_bills").select("*").is("archived_at", null).order("day_due"));
  const [w0, w1] = billWindow(month, addMonths);
  const lines = useQuery<BillLine[]>(`bill_lines:${month}`, (sb) => sb.from("pf_transactions").select("payee_key,amount_cents,tx_date").lt("amount_cents", 0).is("split_of", null).gte("tx_date", w0).lte("tx_date", w1));
  const due = useMemo(() => fundId ? billsDue((bills.data ?? []).filter((b) => b.fund_id === fundId), lines.data ?? [], month) : [], [bills.data, lines.data, month, fundId]);
  const DUE_LABEL = { paid: "✓ Paid", late: "Not seen yet", soon: "Due soon", later: "Coming up" } as const;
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
  async function saveNote(t: Tx, note: string) {
    txs.set((txs.data ?? []).map((x) => (x.id === t.id ? { ...x, note: note || null } : x)));
    const { error } = await supabase().from("pf_transactions").update({ note: note || null }).eq("id", t.id);
    if (error) { toast(`Didn't save the note: ${error.message}`); txs.reload(); } else toast("Note saved");
  }
  async function move(t: Tx, fundId: string, catId: string | null) {
    txs.set((txs.data ?? []).map((x) => (x.id === t.id ? { ...x, fund_id: fundId, category_id: catId } : x)));
    const { error } = await supabase().rpc("pf_sort", { p_ids: [t.id], p_fund: fundId, p_category: catId });
    if (error) { toast(error.message); txs.reload(); } else toast("Moved");
  }

  return (
    <>
      <div className="page-head">
        <div><h1>{flaggedOnly ? "🚩 Flagged" : fund ? `${fund.icon ?? ""} ${fund.name}` : "All purchases"}</h1><p className="muted">{flaggedOnly ? `${rows.length} to look at` : searchAll ? `${rows.length} found across every month` : monthLabel(month)}</p></div>
        <div className="btn-row">
          {!flaggedOnly && <>
            <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">‹</button>
            <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button>
          </>}
          <button className={`btn sm ${flaggedOnly ? "pri" : ""}`} onClick={() => setFlaggedOnly(!flaggedOnly)}>🚩 Flagged{flaggedCount.data ? ` (${flaggedCount.data})` : ""}</button>
        </div>
      </div>
      {fund && !flaggedOnly && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><b>Spent this month</b><b className="num">{money(spentTotal)}</b></div>
          {bycat.map(([name, v]) => <div key={name} className="small" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><span>{name}</span><span className="num">{v < 0 ? "+" : ""}{money(v)}</span></div>)}
          {due.length > 0 && <>
            <b style={{ marginTop: 6 }}>Bills</b>
            {due.map((d) => (
              <div key={d.bill.id} className="small" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span>{d.bill.name} · {shortDate(d.date)}</span>
                <span><span className="num">{money(d.paid ? -d.paid.amount_cents : d.bill.amount_cents)}</span> <span style={{ color: d.state === "paid" ? "var(--grn)" : d.state === "late" ? "var(--amb)" : undefined, fontWeight: 600 }}>{DUE_LABEL[d.state]}</span></span>
              </div>
            ))}
            <div className="small muted">{money(due.filter((d) => !d.paid).reduce((s, d) => s + d.bill.amount_cents, 0))} still to come this month. <Link href="/budget/bills/">All bills</Link></div>
          </>}
          <button className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => { setFundId(null); history.replaceState(null, "", location.pathname); }}>See every fund</button>
        </div>
      )}
      <input className="input" placeholder="🔍 Search every month: store, amount or note" type="search" value={q} onChange={(e) => setQ(e.target.value)} style={{ fontSize: 16 }} />
      <div className="card row-list">
        {rows.map((t) => (
          <div key={t.id} className="li" style={{ display: "grid", gap: 6, cursor: "pointer" }} onClick={() => setOpen(open === t.id ? null : t.id)}>
            <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="t">{t.flagged_at ? "🚩 " : ""}{store.name(t)}</div>
                <div className="sub">{shortDate(t.tx_date)} · {where(t)}{t.note ? ` · 📝 ${t.note}` : ""}{t.flag_note ? ` · 🚩 ${t.flag_note}` : ""}</div>
              </div>
              <div className="num" style={{ fontWeight: 700, color: t.amount_cents > 0 ? "var(--grn)" : undefined }}>{t.amount_cents > 0 ? "+" : ""}{money(t.amount_cents)}</div>
            </div>
            {open === t.id && (
              <div style={{ display: "grid", gap: 8 }} onClick={(e) => e.stopPropagation()}>
                <div className="small muted" style={{ overflowWrap: "anywhere" }}>{t.description}{t.memo ? ` · ${t.memo}` : ""}</div>
                <input className="input" style={{ fontSize: 16 }} key={t.id} defaultValue={t.note ?? ""} placeholder="Note (optional): what was it for?"
                  onBlur={(e) => { const v = e.target.value.trim(); if (v !== (t.note ?? "")) saveNote(t, v); }} />
                <InlineSort funds={funds.data ?? []} cats={cats.data ?? []} fundId={t.fund_id} catId={t.category_id} onPick={(f, c) => move(t, f, c)} />
                <div className="btn-row" style={{ flexWrap: "wrap" }}>
                  {t.flagged_at
                    ? <><button className="btn sm pri" onClick={() => flag(t, false)}>✓ Done, clear the flag</button><button className="btn ghost sm" onClick={() => flag(t, true)}>Change the note</button></>
                    : <button className="btn sm" onClick={() => flag(t, true)}>🚩 Flag</button>}
                  {t.amount_cents < 0 && !t.split_of && <button className="btn ghost sm" onClick={() => setSplitting(t)}>Split</button>}
                  {receiptFor.get(t.id) && <ViewReceipt path={receiptFor.get(t.id)!} />}
                  <AmazonHelp tx={t} />
                </div>
              </div>
            )}
          </div>
        ))}
        {txs.data && !rows.length && <div className="li muted">{flaggedOnly ? "Nothing flagged. 👍" : "No purchases here."}</div>}
      </div>
      {splitting && <SplitSheet tx={splitting} receipt={receiptFor.get(splitting.id)} funds={funds.data ?? []} cats={cats.data ?? []}
        onClose={() => setSplitting(null)} onDone={() => { setSplitting(null); txs.reload(); }} />}
    </>
  );
}
