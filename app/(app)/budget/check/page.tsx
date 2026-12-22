"use client";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { money, payee, shortDate } from "@/lib/format";
import { FundPicker } from "@/components/FundPicker";
import { InlineSort } from "@/components/InlineSort";
import type { Category, Fund } from "@/lib/types";

type Flag = { id: string; tx_date: string; amount_cents: number; description: string; fund_id: string | null; category_id: string | null; reason: string; sort_order: number };

// Purchases whose sorting looks off. Fix them, or mark them "looks right" so they stop showing.
export default function DoubleCheck() {
  const flags = useQuery<Flag[]>("sort_flags", (sb) => sb.from("pf_v_sort_flags").select("*").order("sort_order").order("tx_date", { ascending: false }).limit(1000));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const cats = useQuery<Category[]>("cats", (sb) => sb.from("pf_categories").select("*").is("archived_at", null).order("name"));
  const [sel, setSel] = useState<Set<string>>(new Set());

  // One purchase can be flagged for more than one reason: show it once, with every reason.
  const rows = useMemo(() => {
    const m = new Map<string, Flag & { reasons: string[] }>();
    for (const f of flags.data ?? []) { const r = m.get(f.id); if (r) r.reasons.push(f.reason); else m.set(f.id, { ...f, reasons: [f.reason] }); }
    return [...m.values()];
  }, [flags.data]);

  const drop = (ids: string[]) => { flags.set((flags.data ?? []).filter((f) => !ids.includes(f.id))); setSel(new Set()); };
  async function pick(fund: string, cat: string | null) {
    const ids = [...sel]; drop(ids);
    const { error } = await supabase().rpc("pf_sort", { p_ids: ids, p_fund: fund, p_category: cat });
    if (error) { toastError(error); flags.reload(); } else { toast(`Moved ${ids.length}`); refreshAll(); }
  }
  async function pickOne(id: string, fund: string, cat: string | null) {
    drop([id]);
    const { error } = await supabase().rpc("pf_sort", { p_ids: [id], p_fund: fund, p_category: cat });
    if (error) { toastError(error); flags.reload(); } else { toast("Moved"); refreshAll(); }
  }
  async function looksRight(ids: string[]) {
    drop(ids);
    const { error } = await supabase().from("pf_transactions").update({ checked_ok: true }).in("id", ids);
    if (error) { toastError(error); flags.reload(); } else toast(ids.length > 1 ? `${ids.length} marked as right` : "Marked as right");
  }
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <>
      <div className="page-head">
        <div><h1>Double-check</h1><p className="muted">{rows.length ? `${rows.length} purchases look a little off. Fix them, or tap "Looks right".` : flags.data ? "Everything looks right." : "Checking…"}</p></div>
        {sel.size > 0 && <button className="btn" onClick={() => looksRight([...sel])}>Ticked look right</button>}
      </div>
      {sel.size > 0 && <FundPicker count={sel.size} funds={funds.data ?? []} cats={cats.data ?? []} onCats={cats.set} onPick={pick} />}
      <div className="card row-list">
        {rows.map((r) => (
          <div key={r.id} className="li" style={{ background: sel.has(r.id) ? "var(--acc-s)" : undefined, alignItems: "flex-start" }}>
            <input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} style={{ marginTop: 4 }} aria-label="Tick" />
            <div className="grow" onClick={() => toggle(r.id)}>
              <div className="t">{payee(r.description)} <span className="num muted" style={{ fontWeight: 600 }}>· {r.amount_cents > 0 ? "+" : ""}{money(r.amount_cents)} · {shortDate(r.tx_date)}</span></div>
              <div className="small" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} onClick={(e) => e.stopPropagation()}>
                <span>Now:</span>
                <InlineSort funds={funds.data ?? []} cats={cats.data ?? []} fundId={r.fund_id} catId={r.category_id} onPick={(f, c) => pickOne(r.id, f, c)} />
              </div>
              {r.reasons.map((x) => <div key={x} className="small" style={{ color: "var(--amb)" }}>{x}</div>)}
            </div>
            <button className="btn ghost sm" onClick={() => looksRight([r.id])}>Looks right</button>
          </div>
        ))}
        {flags.data && !rows.length && <div className="empty"><b>Nothing to double-check</b>Every sorted purchase looks consistent.</div>}
      </div>
    </>
  );
}
