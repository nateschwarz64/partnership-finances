"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, toastError, useQuery } from "@/lib/data";
import { addMonths, money, monthKey, monthLabel, shortDate } from "@/lib/format";
import { useStoreNames } from "@/lib/stores";
import { setFlag } from "@/lib/flags";
import { InlineSort } from "@/components/InlineSort";
import { ViewReceipt } from "@/components/Receipts";
import { SplitSheet } from "@/components/SplitSheet";
import { AmazonHelp } from "@/components/AmazonHelp";
import { PersonalLines, type PersonalBalance } from "@/components/Personal";
import type { Account, Category, Fund, Tx } from "@/lib/types";
import Link from "next/link";
import { billsDue, billWindow, type Bill, type BillLine } from "@/lib/bills";

// Every transaction from every account in one list: pick a month (or every month), an account and a fund, and search.
// Flag one to come back to; flagged ones collect here.
const MONTH_RE = /^(\d{4}-\d{2}-01|all)$/;
export default function Purchases() {
  const qs0 = typeof window !== "undefined" ? new URLSearchParams(location.search) : null;
  const [month, setMonth] = useState(() => (MONTH_RE.test(qs0?.get("month") ?? "") ? qs0!.get("month")! : monthKey()));
  const allMonths = month === "all";
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [fundId, setFundId] = useState<string | null>(() => qs0?.get("fund") ?? null); // "none" = not sorted yet
  const [accountId, setAccountId] = useState<string | null>(() => qs0?.get("account") ?? null);
  useEffect(() => {
    const qs = new URLSearchParams(location.search);
    if (qs.has("flagged")) setFlaggedOnly(true);
    if (qs.get("fund")) setFundId(qs.get("fund"));
    if (qs.get("account")) setAccountId(qs.get("account"));
    if (MONTH_RE.test(qs.get("month") ?? "")) setMonth(qs.get("month")!);
  }, []);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [splitting, setSplitting] = useState<Tx | null>(null);
  // Narrow a query to the fund and account picked.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const narrow = (x: any) => {
    if (fundId === "none") x = x.is("fund_id", null);
    else if (fundId) x = x.eq("fund_id", fundId);
    if (accountId) x = x.eq("account_id", accountId);
    return x;
  };
  const txs = useQuery<Tx[]>(flaggedOnly ? "purchases:flagged" : `purchases:${month}:${fundId ?? ""}:${accountId ?? ""}`, (sb) => {
    let x = sb.from("pf_transactions").select("*").neq("status", "split").neq("status", "review");
    if (flaggedOnly) x = x.not("flagged_at", "is", null);
    else { if (!allMonths) x = x.eq("month", month); x = narrow(x); }
    return x.order("tx_date", { ascending: false }).limit(allMonths ? 3000 : 2000);
  });
  const accts = useQuery<(Account & { archived_at: string | null })[]>("accounts_all", (sb) => sb.from("pf_accounts").select("*").order("sort"));
  const acctById = new Map((accts.data ?? []).map((a) => [a.id, a]));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const cats = useQuery<Category[]>("cats", (sb) => sb.from("pf_categories").select("*").is("archived_at", null).order("name"));
  const receipts = useQuery<{ tx_id: string; path: string }[]>("receipts_tx", (sb) => sb.from("pf_receipts").select("tx_id,path").not("tx_id", "is", null));
  const receiptFor = useMemo(() => new Map((receipts.data ?? []).map((r) => [r.tx_id, r.path])), [receipts.data]);
  const store = useStoreNames();
  const fundById = new Map((funds.data ?? []).map((f) => [f.id, f]));
  const catById = new Map((cats.data ?? []).map((c) => [c.id, c]));
  const acctName = (t: Tx) => (t.account_id ? acctById.get(t.account_id)?.name ?? "" : "");
  const where = (t: Tx) => t.fund_id ? `${fundById.get(t.fund_id)?.icon ?? ""} ${fundById.get(t.fund_id)?.name ?? ""}${t.category_id ? ` › ${catById.get(t.category_id)?.name ?? ""}` : ""}` : "Not sorted yet";

  // Typing searches every month (bank wording and notes); your renamed store names match within the month shown.
  const term = q.trim().replace(/[%,()]/g, " ").trim();
  const everywhere = useQuery<Tx[]>(`purchases_search:${term}:${fundId ?? ""}:${accountId ?? ""}`, (sb) => {
    if (term.length < 2) return Promise.resolve({ data: [], error: null }) as never;
    let x = sb.from("pf_transactions").select("*").neq("status", "split").neq("status", "review")
      .or(`description.ilike.%${term}%,memo.ilike.%${term}%,note.ilike.%${term}%,flag_note.ilike.%${term}%`);
    x = narrow(x);
    return x.order("tx_date", { ascending: false }).limit(500);
  });
  const searchAll = !flaggedOnly && !allMonths && term.length >= 2;
  const pool = searchAll ? [...new Map([...(everywhere.data ?? []), ...(txs.data ?? [])].map((t) => [t.id, t])).values()].sort((a, b) => b.tx_date.localeCompare(a.tx_date)) : (txs.data ?? []);
  const rows = pool.filter((t) => {
    if (!q.trim()) return true;
    const s = q.trim().toLowerCase();
    return `${store.name(t)} ${acctName(t)} ${t.description} ${t.memo ?? ""} ${t.note ?? ""} ${t.flag_note ?? ""} ${where(t)} ${money(t.amount_cents)}`.toLowerCase().includes(s);
  });
  const fund = fundId && fundId !== "none" ? fundById.get(fundId) : undefined;
  const moneyIn = rows.reduce((a, t) => a + Math.max(0, t.amount_cents), 0);
  const spent = rows.reduce((a, t) => a + Math.max(0, -t.amount_cents), 0);
  // Personal money lives inside its fund (Fun): each person's amount, what's left, and Edit, shown here rather than on Budget.
  const personalHere = fund ? (funds.data ?? []).filter((f) => f.personal && (f.parent_id === fund.id || f.id === fund.id)) : [];
  const personalBal = useQuery<PersonalBalance[]>(`personal:${month}`, (sb) => sb.rpc("pf_personal_balances", { p_month: month === "all" ? monthKey() : month }));
  const monthChoices = Array.from({ length: 24 }, (_, i) => addMonths(monthKey(), -i));
  // Change a filter and keep the address in step, so Back and shared links land on the same view.
  function pick(next: { month?: string; fund?: string | null; account?: string | null }) {
    const m = next.month ?? month, f = next.fund !== undefined ? next.fund : fundId, a = next.account !== undefined ? next.account : accountId;
    if (next.month !== undefined) setMonth(m);
    if (next.fund !== undefined) setFundId(f);
    if (next.account !== undefined) setAccountId(a);
    const qs = new URLSearchParams();
    if (m !== monthKey()) qs.set("month", m);
    if (f) qs.set("fund", f);
    if (a) qs.set("account", a);
    const str = qs.toString();
    history.replaceState(null, "", `${location.pathname}${str ? `?${str}` : ""}`);
  }
  const spentTotal = (txs.data ?? []).reduce((a, t) => a - t.amount_cents, 0);
  const bills = useQuery<Bill[]>("bills", (sb) => sb.from("pf_bills").select("*").is("archived_at", null).order("day_due"));
  const [w0, w1] = billWindow(month, addMonths);
  const lines = useQuery<BillLine[]>(`bill_lines:${month}`, (sb) => sb.from("pf_transactions").select("payee_key,amount_cents,tx_date").lt("amount_cents", 0).is("split_of", null).gte("tx_date", w0).lte("tx_date", w1));
  const due = useMemo(() => fund && !allMonths ? billsDue((bills.data ?? []).filter((b) => b.fund_id === fundId), lines.data ?? [], month) : [], [bills.data, lines.data, month, fundId, allMonths]);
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
    if (error) { toastError(error); txs.reload(); } else toast("Note saved");
  }
  async function move(t: Tx, fundId: string, catId: string | null) {
    txs.set((txs.data ?? []).map((x) => (x.id === t.id ? { ...x, fund_id: fundId, category_id: catId } : x)));
    const { error } = await supabase().rpc("pf_sort", { p_ids: [t.id], p_fund: fundId, p_category: catId });
    if (error) { toastError(error); txs.reload(); } else toast("Moved");
  }

  // Inside a fund, transactions come grouped by category: biggest first, uncategorized last.
  const grouped = !!fund && !flaggedOnly;
  const groups = (() => {
    const m = new Map<string, { key: string; name: string; txs: Tx[]; spent: number }>();
    for (const t of rows) {
      const k = t.category_id ?? "";
      const g = m.get(k) ?? { key: k, name: t.category_id ? catById.get(t.category_id)?.name ?? "Other" : "No category", txs: [], spent: 0 };
      g.txs.push(t); g.spent -= t.amount_cents; m.set(k, g);
    }
    return [...m.entries()].sort((a, b) => (a[0] === "") !== (b[0] === "") ? (a[0] === "" ? 1 : -1) : b[1].spent - a[1].spent).map(([, g]) => g);
  })();
  const row = (t: Tx) => (
          <div key={t.id} className="li" style={{ display: "grid", gap: 6, cursor: "pointer" }} onClick={() => setOpen(open === t.id ? null : t.id)}>
            <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="t">{t.flagged_at ? "🚩 " : ""}{store.name(t)}</div>
                <div className="sub">{shortDate(t.tx_date)}{allMonths && !t.tx_date.startsWith(String(new Date().getFullYear())) ? ` ${t.tx_date.slice(0, 4)}` : ""}{grouped ? "" : ` · ${where(t)}`}{acctName(t) ? ` · ${acctName(t)}` : ""}{t.note ? ` · 📝 ${t.note}` : ""}{t.flag_note ? ` · 🚩 ${t.flag_note}` : ""}</div>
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
  );

  return (
    <>
      <div className="page-head">
        <div><h1>{flaggedOnly ? "🚩 Flagged" : fund ? `${fund.icon ?? ""} ${fund.name}` : "All transactions"}</h1><p className="muted">{flaggedOnly ? `${rows.length} to look at` : searchAll ? `${rows.length} found across every month` : allMonths ? "Every month" : monthLabel(month)}</p></div>
        <div className="btn-row">
          {!flaggedOnly && !allMonths && <>
            <button className="btn ghost sm" onClick={() => pick({ month: addMonths(month, -1) })} aria-label="Previous month">‹</button>
            <button className="btn ghost sm" onClick={() => pick({ month: addMonths(month, 1) })} aria-label="Next month">›</button>
          </>}
          <button className={`btn sm ${flaggedOnly ? "pri" : ""}`} onClick={() => setFlaggedOnly(!flaggedOnly)}>🚩 Flagged{flaggedCount.data ? ` (${flaggedCount.data})` : ""}</button>
        </div>
      </div>
      {!flaggedOnly && (
        <div className="filters">
          <select aria-label="Month" value={month} onChange={(e) => pick({ month: e.target.value })} style={{ fontSize: 16 }}>
            <option value="all">Every month</option>
            {[...new Set([month, ...monthChoices])].filter((m) => m !== "all").sort().reverse().map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
          <select aria-label="Account" value={accountId ?? ""} onChange={(e) => pick({ account: e.target.value || null })} style={{ fontSize: 16 }}>
            <option value="">All accounts</option>
            {(accts.data ?? []).filter((a) => !a.archived_at || a.id === accountId).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <select aria-label="Fund" value={fundId ?? ""} onChange={(e) => pick({ fund: e.target.value || null })} style={{ fontSize: 16 }}>
            <option value="">All funds</option>
            <option value="none">Not sorted yet</option>
            {(funds.data ?? []).map((f) => <option key={f.id} value={f.id}>{f.icon ? `${f.icon} ` : ""}{f.name}</option>)}
          </select>
        </div>
      )}
      {!flaggedOnly && !fund && rows.length > 0 && (
        <div className="small muted">{rows.length} transaction{rows.length === 1 ? "" : "s"} · {money(spent)} spent · {money(moneyIn)} money in</div>
      )}
      {fund && !flaggedOnly && !allMonths && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><b>Spent this month</b><b className="num">{money(spentTotal)}</b></div>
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
          {personalHere.length > 0 && <PersonalLines funds={personalHere} balances={personalBal.data ?? []} month={month} current={month === monthKey()} />}
          <button className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => pick({ fund: null })}>See every fund</button>
        </div>
      )}
      <input className="input" placeholder="🔍 Search every month: store, amount, account or note" type="search" value={q} onChange={(e) => setQ(e.target.value)} style={{ fontSize: 16 }} />
      {grouped && groups.map((g) => (
        <div key={g.key} className="card row-list">
          <div className="li" style={{ display: "flex", gap: 8, alignItems: "baseline", background: "var(--gry-s)" }}>
            <b className="grow">{g.name} <span className="muted small" style={{ fontWeight: 500 }}>· {g.txs.length}</span></b>
            <b className="num">{g.spent < 0 ? "+" : ""}{money(g.spent)}</b>
          </div>
          {g.txs.map(row)}
        </div>
      ))}
      <div className="card row-list" style={grouped && rows.length ? { display: "none" } : undefined}>
        {!grouped && rows.map(row)}
        {txs.data && !rows.length && <div className="li muted">{flaggedOnly ? "Nothing flagged. 👍" : "No transactions match."}</div>}
      </div>
      {splitting && <SplitSheet tx={splitting} receipt={receiptFor.get(splitting.id)} funds={funds.data ?? []} cats={cats.data ?? []}
        onClose={() => setSplitting(null)} onDone={() => { setSplitting(null); txs.reload(); }} />}
    </>
  );
}
