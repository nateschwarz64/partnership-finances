"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { useStoreNames } from "@/lib/stores";
import type { Category, Fund, Tx } from "@/lib/types";
import { InlineSort } from "@/components/InlineSort";
import { Icon } from "@/components/Icon";

// How many purchases Today shows at once. The rest wait on the Sort page.
const SHOWN = 3;

// The newest purchases waiting to be sorted, right on Today: one tap takes the guess, or pick a fund.
// Anything trickier (repeats, gifts set aside for someone, splitting) stays on the Sort page.
export function TodaySort() {
  const txs = useQuery<Tx[]>("today_to_sort", (sb) => sb.from("pf_transactions").select("*").eq("status", "to_sort").is("split_of", null).order("tx_date", { ascending: false }).limit(200));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const cats = useQuery<Category[]>("cats", (sb) => sb.from("pf_categories").select("*").is("archived_at", null).order("name"));
  const store = useStoreNames();
  const [picking, setPicking] = useState<string | null>(null);
  const router = useRouter();
  const fundById = useMemo(() => new Map((funds.data ?? []).map((f) => [f.id, f])), [funds.data]);
  const catById = useMemo(() => new Map((cats.data ?? []).map((c) => [c.id, c])), [cats.data]);
  const all = txs.data ?? [];
  if (!txs.data || !funds.data || !cats.data || !all.length) return null;

  const place = (f: string, c: string | null) => { const fund = fundById.get(f); return `${fund?.icon ?? ""} ${c ? catById.get(c)?.name ?? fund?.name : fund?.name ?? ""}`.trim(); };
  async function apply(t: Tx, fundId: string, catId: string | null) {
    const f = fundById.get(fundId);
    // Gifts set aside for someone ask who gave them; that's on the Sort page.
    if (f?.kind === "held") { router.push("/budget/sort/"); return; }
    if (f?.kind === "spending" && !catId) return; // still needs a category
    setPicking(null);
    txs.set(all.filter((r) => r.id !== t.id));
    const { error } = await supabase().rpc("pf_sort", { p_ids: [t.id], p_fund: fundId, p_category: catId });
    if (error) { toastError(error); txs.reload(); return; }
    toast(`${store.name(t)} → ${place(fundId, catId)}`, { label: "Undo", run: async () => {
      const { error } = await supabase().from("pf_transactions").update({ fund_id: null, category_id: null, status: "to_sort", auto_sorted: false }).eq("id", t.id);
      if (error) return toastError(error);
      refreshAll();
    } });
    refreshAll();
  }

  const shown = all.slice(0, SHOWN);
  return (
    <section className="card" style={{ padding: "14px 16px 6px" }} id="sort">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h2>Sort purchases</h2>
        <span className="pill p-amb">{all.length >= 200 ? "200+" : all.length} to sort</span>
      </div>
      <div className="row-list" style={{ marginTop: 6 }}>
        {shown.map((t) => {
          const guess = t.guess_fund_id && fundById.has(t.guess_fund_id) && fundById.get(t.guess_fund_id)!.kind !== "held" ? t.guess_fund_id : null;
          const open = picking === t.id || !guess;
          const into = t.amount_cents > 0;
          return (
            <div key={t.id} style={{ display: "grid", gap: 8, padding: "12px 0" }}>
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <span className={`itile ${into ? "b-euc" : "b-butter"}`} style={{ fontSize: 19 }}>{into ? "💵" : "🧾"}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{store.name(t)}</div>
                  <div className="small muted">{shortDate(t.tx_date)}{t.note ? ` · ${t.note}` : ""}</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div className="num" style={{ fontWeight: 800, color: into ? "var(--grn)" : undefined }}>{money(t.amount_cents)}</div>
                  <div className="small muted">{into ? "Money in" : "Spent"}</div>
                </div>
              </div>
              {guess && !open && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn pri" style={{ minHeight: 44, flex: "1 1 auto", justifyContent: "flex-start", overflow: "hidden" }} onClick={() => apply(t, guess, t.guess_category_id)}>
                    <Icon name="check" size="sm" /><span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{place(guess, t.guess_category_id)}</span>
                  </button>
                  <button className="btn" style={{ minHeight: 44 }} onClick={() => setPicking(t.id)}>Something else</button>
                </div>
              )}
              {open && <InlineSort funds={funds.data!} cats={cats.data!} fundId={null} catId={null} onPick={(f, c) => apply(t, f, c)} />}
            </div>
          );
        })}
        <Link href="/budget/sort/" className="li small muted" style={{ padding: "12px 0" }}>
          <span className="grow">{all.length > SHOWN ? `See all ${all.length >= 200 ? "200+" : all.length}, split one, or sort a few at once` : "Split one or add a note on the Sort page"}</span><Icon name="chev" />
        </Link>
      </div>
    </section>
  );
}
