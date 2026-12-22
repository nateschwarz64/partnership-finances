"use client";
import Link from "next/link";
import { useMemo } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { useStoreNames } from "@/lib/stores";
import type { Account, Category, Fund, Tx } from "@/lib/types";

// Possible repeats, each next to the line it looks like, so you decide one pair at a time.
export default function Repeats() {
  const held = useQuery<Tx[]>("repeats", (sb) => sb.from("pf_transactions").select("*").eq("status", "review").order("tx_date", { ascending: false }).limit(500));
  const ids = useMemo(() => [...new Set((held.data ?? []).map((t) => t.duplicate_of).filter(Boolean) as string[])], [held.data]);
  const matches = useQuery<Tx[]>(`repeat_matches:${ids.join(",")}`, (sb) => sb.from("pf_transactions").select("*").in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]));
  const accts = useQuery<Account[]>("accounts_all", (sb) => sb.from("pf_accounts").select("*"));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const cats = useQuery<Category[]>("cats", (sb) => sb.from("pf_categories").select("*").is("archived_at", null).order("name"));
  const store = useStoreNames();
  const byId = new Map((matches.data ?? []).map((t) => [t.id, t]));
  const acct = (id: string | null) => (accts.data ?? []).find((a) => a.id === id)?.name ?? "No account";
  const where = (t: Tx) => {
    if (t.status === "split") return "Split";
    const f = (funds.data ?? []).find((x) => x.id === t.fund_id);
    const c = (cats.data ?? []).find((x) => x.id === t.category_id);
    return f ? `${f.icon ?? ""} ${f.name}${c ? ` › ${c.name}` : ""}` : "Not sorted yet";
  };
  const rows = held.data ?? [];

  async function remove(t: Tx) {
    held.set(rows.filter((r) => r.id !== t.id));
    const { error } = await supabase().from("pf_transactions").delete().eq("id", t.id);
    if (error) { toastError(error); held.reload(); } else { toast("Removed the repeat"); refreshAll(); }
  }
  async function keep(t: Tx) {
    held.set(rows.filter((r) => r.id !== t.id));
    const { error } = await supabase().from("pf_transactions").update({ status: "to_sort", duplicate_of: null }).eq("id", t.id);
    if (error) { toastError(error); held.reload(); } else { toast("Not a repeat. It's in To sort now"); refreshAll(); }
  }

  const Side = ({ t, label }: { t: Tx; label: string }) => (
    <div style={{ display: "grid", gap: 2, minWidth: 0 }}>
      <div className="small muted" style={{ fontWeight: 700 }}>{label}</div>
      <div style={{ fontWeight: 700 }}>{store.name(t)}</div>
      <div className="num" style={{ fontWeight: 800, fontSize: 18 }}>{t.amount_cents > 0 ? "+" : ""}{money(t.amount_cents)}</div>
      <div className="small">{shortDate(t.tx_date)} · {acct(t.account_id)}</div>
      <div className="small muted" style={{ overflowWrap: "anywhere" }}>{t.description}{t.memo ? ` · ${t.memo}` : ""}</div>
      <div className="small">{where(t)}</div>
    </div>
  );

  return (
    <>
      <div className="page-head">
        <div><h1>Possible repeats</h1><p className="muted">{rows.length ? `${rows.length} to check. Each is shown next to the line it looks like.` : held.data ? "Nothing to check" : "Checking…"}</p></div>
        <Link className="btn" href="/budget/sort/">Back to To sort</Link>
      </div>
      {held.data && !rows.length && <div className="card" style={{ padding: 20, textAlign: "center" }}>All checked. 👍</div>}
      <div style={{ display: "grid", gap: 10 }}>
        {rows.map((t) => {
          const m = t.duplicate_of ? byId.get(t.duplicate_of) : undefined;
          const days = m ? Math.abs((+new Date(t.tx_date) - +new Date(m.tx_date)) / 864e5) : 0;
          const hints = m ? [
            m.account_id !== t.account_id ? "Different accounts, so these may both be real." : null,
            m.amount_cents !== t.amount_cents ? "Amounts aren't exactly the same." : null,
            days >= 2 ? `${Math.round(days)} days apart.` : days === 0 ? "Same day." : null,
          ].filter(Boolean) : [];
          return (
            <div key={t.id} className="card" style={{ padding: 14, display: "grid", gap: 10 }}>
              <div style={{ display: "grid", gridTemplateColumns: m ? "1fr 1fr" : "1fr", gap: 12 }}>
                <Side t={t} label="New line" />
                {m ? <Side t={m} label="Already here" /> : <div className="small muted">The line it matched is gone, so this one is probably real.</div>}
              </div>
              {hints.length > 0 && <div className="small" style={{ background: "var(--acc-s)", borderRadius: 10, padding: "6px 10px" }}>{hints.join(" ")}</div>}
              <div className="btn-row" style={{ flexWrap: "wrap" }}>
                <button className="btn pri" onClick={() => remove(t)}>Same thing: remove the new one</button>
                <button className="btn" onClick={() => keep(t)}>Not a repeat</button>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
