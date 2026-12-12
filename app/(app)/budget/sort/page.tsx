"use client";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, useQuery } from "@/lib/data";
import { money, payee, shortDate } from "@/lib/format";
import type { Category, Fund, Tx } from "@/lib/types";
import { InlineSort } from "@/components/InlineSort";

// One table for everything waiting: tick rows, pick a fund and category, done.
// Guesses come from what you've sorted before and from expected bills.
export default function Sort() {
  const txs = useQuery<Tx[]>("unsorted", (sb) => sb.from("pf_transactions").select("*").neq("status", "sorted").is("split_of", null).order("tx_date", { ascending: false }).limit(1000));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const cats = useQuery<Category[]>("cats", (sb) => sb.from("pf_categories").select("*").is("archived_at", null).order("name"));
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [fund, setFund] = useState<string | null>(null);
  const [newCat, setNewCat] = useState("");
  const rows = txs.data ?? [];
  const fundById = useMemo(() => new Map((funds.data ?? []).map((f) => [f.id, f])), [funds.data]);
  const catById = useMemo(() => new Map((cats.data ?? []).map((c) => [c.id, c])), [cats.data]);
  const label = (f: string | null, c: string | null) => [f && fundById.get(f)?.name, c && catById.get(c)?.name].filter(Boolean).join(" › ");

  // Optimistic: rows leave the table at once; the database catches up in the background.
  async function apply(ids: string[], fundId: string, catId: string | null) {
    const f = fundById.get(fundId);
    const done = f && (f.kind !== "spending" || catId);
    txs.set(rows.filter((r) => !ids.includes(r.id) || !done).map((r) => (ids.includes(r.id) ? { ...r, fund_id: fundId, category_id: catId } : r)));
    setSel(new Set());
    const { error } = await supabase().rpc("pf_sort", { p_ids: ids, p_fund: fundId, p_category: catId });
    if (error) { toast(`Didn't save: ${error.message}`); txs.reload(); } else { toast(`Sorted ${ids.length}`); refreshAll(); }
  }

  async function acceptGuesses() {
    const groups = new Map<string, string[]>();
    for (const r of rows) {
      if (!r.guess_fund_id || r.status === "review" || (sel.size && !sel.has(r.id))) continue;
      const k = `${r.guess_fund_id}|${r.guess_category_id ?? ""}`;
      groups.set(k, [...(groups.get(k) ?? []), r.id]);
    }
    for (const [k, ids] of groups) { const [f, c] = k.split("|"); await apply(ids, f, c || null); }
  }

  async function addCategory() {
    if (!fund || !newCat.trim()) return;
    const { data, error } = await supabase().from("pf_categories").insert({ fund_id: fund, name: newCat.trim() }).select().single();
    if (error) return toast(error.message);
    cats.set([...(cats.data ?? []), data as Category]);
    setNewCat("");
    if (sel.size) apply([...sel], fund, (data as Category).id);
  }

  async function dropRepeat(id: string) {
    txs.set(rows.filter((r) => r.id !== id));
    const { error } = await supabase().from("pf_transactions").delete().eq("id", id);
    if (error) { toast(error.message); txs.reload(); } else toast("Removed the repeat");
  }

  async function dropAllRepeats() {
    const ids = rows.filter((r) => r.status === "review").map((r) => r.id);
    if (!window.confirm(`Remove ${ids.length} repeats? Each one matches a purchase that's already here (same store and amount within a few days).`)) return;
    txs.set(rows.filter((r) => r.status !== "review"));
    const { error } = await supabase().from("pf_transactions").delete().in("id", ids);
    if (error) { toast(error.message); txs.reload(); } else { toast(`Removed ${ids.length} repeats`); refreshAll(); }
  }

  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const guessed = rows.filter((r) => r.guess_fund_id && r.status !== "review").length;
  const fundCats = (cats.data ?? []).filter((c) => c.fund_id === fund);

  return (
    <>
      <div className="page-head">
        <div><h1>To sort</h1><p className="muted">{rows.length ? `${rows.length} waiting` : "All caught up"}</p></div>
        {rows.some((r) => r.status === "review") && <button className="btn" onClick={dropAllRepeats}>Remove {rows.filter((r) => r.status === "review").length} repeats</button>}
        {guessed > 0 && <button className="btn pri" onClick={acceptGuesses}>Use {sel.size ? "guesses for ticked" : `all ${guessed} guesses`}</button>}
      </div>

      {sel.size > 0 && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 10, position: "sticky", top: 64, zIndex: 5 }}>
          <b>{sel.size} ticked. Which fund?</b>
          <div className="btn-row" style={{ flexWrap: "wrap" }}>
            {(funds.data ?? []).map((f) => (
              <button key={f.id} className={`btn sm ${fund === f.id ? "pri" : ""}`} onClick={() => (f.kind === "spending" ? setFund(f.id) : apply([...sel], f.id, null))}>{f.icon} {f.name}</button>
            ))}
          </div>
          {fund && (
            <div className="btn-row" style={{ flexWrap: "wrap" }}>
              {fundCats.map((c) => <button key={c.id} className="btn sm" onClick={() => apply([...sel], fund, c.id)}>{c.name}</button>)}
              <input className="input" style={{ maxWidth: 180 }} placeholder="New category" value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCategory()} />
            </div>
          )}
        </div>
      )}

      <div className="card table-wrap">
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr className="small muted" style={{ textAlign: "left" }}>
              <th style={{ padding: 8 }}><input type="checkbox" aria-label="Tick all" checked={rows.length > 0 && sel.size === rows.length} onChange={(e) => setSel(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} /></th>
              <th>Date</th><th>Where</th><th style={{ textAlign: "right" }}>Amount</th><th style={{ paddingLeft: 12 }}>Fund and category</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} style={{ borderTop: "1px solid var(--line)", background: sel.has(r.id) ? "var(--acc-s)" : undefined }} onClick={() => toggle(r.id)}>
                <td style={{ padding: 8 }}><input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} onClick={(e) => e.stopPropagation()} /></td>
                <td className="small num" style={{ whiteSpace: "nowrap" }}>{shortDate(r.tx_date)}</td>
                <td><div style={{ fontWeight: 700 }}>{payee(r.description)}</div><div className="small muted">{r.description}</div></td>
                <td className="num" style={{ textAlign: "right", whiteSpace: "nowrap", color: r.amount_cents > 0 ? "var(--grn)" : undefined }}>{r.amount_cents > 0 ? "+" : ""}{money(r.amount_cents)}</td>
                <td style={{ paddingLeft: 12, paddingTop: 6, paddingBottom: 6 }} className="small">
                  {r.status === "review"
                    ? <span>Looks like a repeat <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); dropRepeat(r.id); }}>Remove</button></span>
                    : <div style={{ display: "grid", gap: 4 }}>
                        <InlineSort funds={funds.data ?? []} cats={cats.data ?? []} fundId={r.fund_id ?? r.guess_fund_id} catId={r.fund_id ? r.category_id : r.guess_category_id} onPick={(f, c) => apply([r.id], f, c)} />
                        {!r.fund_id && r.guess_fund_id && <span className="muted">Guess. <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); apply([r.id], r.guess_fund_id!, r.guess_category_id); }}>Use it</button></span>}
                      </div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <div className="empty"><b>Nothing to sort</b>New purchases show up here as alert emails arrive.</div>}
      </div>
    </>
  );
}
