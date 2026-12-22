"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError, useQuery } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { useMixedStores, useStoreNames } from "@/lib/stores";
import { setFlag } from "@/lib/flags";
import { AmazonHelp } from "@/components/AmazonHelp";
import type { Category, Fund, Tx } from "@/lib/types";
import { InlineSort } from "@/components/InlineSort";
import { SplitSheet } from "@/components/SplitSheet";
import { AttachReceipt, ViewReceipt } from "@/components/Receipts";
import { SwipeSort } from "@/components/SwipeSort";
import { Confetti } from "@/components/Confetti";
import { GiverPicker, type Giver } from "@/components/GiverPicker";
import { Occasions } from "@/components/Occasions";
import { doneLine, factFor, type Contender, type FactLine, type War } from "@/lib/funfacts";

// One table for everything waiting: tick rows, pick a fund and category, done.
// Guesses come from what you've sorted before and from expected bills.
export default function Sort() {
  const txs = useQuery<Tx[]>("unsorted", (sb) => sb.from("pf_transactions").select("*").in("status", ["to_sort", "review"]).is("split_of", null).order("tx_date", { ascending: false }).limit(1000));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const cats = useQuery<Category[]>("cats", (sb) => sb.from("pf_categories").select("*").is("archived_at", null).order("name"));
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [fund, setFund] = useState<string | null>(null);
  const [newCat, setNewCat] = useState("");
  const [splitting, setSplitting] = useState<Tx | null>(null);
  const [asking, setAsking] = useState<null | { title: string; resolve: (g: Giver | null) => void }>(null);
  const askGiver = (title: string) => new Promise<Giver | null>((resolve) => setAsking({ title, resolve }));
  // Lines sorted for you because the store always goes the same place: a quick look, change or undo.
  const autos = useQuery<Tx[]>("auto_sorted", (sb) => sb.from("pf_transactions").select("*").eq("auto_sorted", true).order("tx_date", { ascending: false }).limit(300));
  const [showAutos, setShowAutos] = useState(false);
  const receipts = useQuery<{ tx_id: string; path: string }[]>("receipts_tx", (sb) => sb.from("pf_receipts").select("tx_id,path").not("tx_id", "is", null));
  const receiptFor = useMemo(() => new Map((receipts.data ?? []).map((r) => [r.tx_id, r.path])), [receipts.data]);
  const store = useStoreNames();
  const mixedStores = useMixedStores();
  // Swipe on phones, table on bigger screens; either can be switched.
  const [mode, setMode] = useState<"swipe" | "table" | null>(null);
  useEffect(() => { setMode((m) => m ?? (window.innerWidth < 760 ? "swipe" : "table")); }, []);
  const yearStart = `${new Date().getFullYear()}-01-01`;
  const factLines = useQuery<FactLine[]>(`fact_lines:${yearStart}`, (sb) => sb.from("pf_transactions").select("payee_key,amount_cents,tx_date")
    .is("split_of", null).neq("status", "review").lt("amount_cents", 0).gte("tx_date", yearStart).limit(10000));
  const wars = useQuery<War[]>("wars", (sb) => sb.from("pf_wars").select("*").order("sort"));
  const cons = useQuery<Contender[]>("war_contenders", (sb) => sb.from("pf_war_contenders").select("*"));
  const fact = (t: Tx) => factFor({ ...t, name: store.name(t) }, factLines.data ?? [], wars.data ?? [], cons.data ?? []);
  // Celebrate once when the list goes from something to nothing while you're here.
  const hadRows = useRef(false);
  const [party, setParty] = useState<string | null>(null);
  useEffect(() => {
    const n = txs.data?.length ?? 0;
    if (n > 0) hadRows.current = true;
    else if (txs.data && hadRows.current) {
      hadRows.current = false;
      const leaders = (wars.data ?? []).map((w) => {
        const t = (cons.data ?? []).filter((c) => c.war_id === w.id).map((c) => ({ c, n: (factLines.data ?? []).filter((l) => l.payee_key.includes(c.match)).length })).sort((a, b) => b.n - a.n);
        return t.length > 1 && t[0].n > t[1].n ? `${t[0].c.label} still leads ${w.name}. 👑` : null;
      }).filter(Boolean) as string[];
      setParty(doneLine(leaders));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txs.data]);
  const [order, setOrder] = useState<"date" | "store" | "amount">("date");
  const all = txs.data ?? [];
  // Sorting by store puts all the Chick-fil-A lines (etc.) together so you can tick them as a group.
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? all.filter((t) => `${store.name(t)} ${t.description} ${t.memo ?? ""} ${t.note ?? ""} ${money(t.amount_cents)}`.toLowerCase().includes(s)) : [...all];
    if (order === "store") list.sort((a, b) => store.name(a).localeCompare(store.name(b)) || b.tx_date.localeCompare(a.tx_date));
    if (order === "amount") list.sort((a, b) => a.amount_cents - b.amount_cents);
    return list;
  }, [all, order, store.name, q]);
  const storeCount = useMemo(() => { const m = new Map<string, number>(); for (const r of all) { const k = store.name(r); m.set(k, (m.get(k) ?? 0) + 1); } return m; }, [all, store.name]);
  const tickStore = (name: string) => setSel(new Set(all.filter((r) => store.name(r) === name).map((r) => r.id)));
  const fundById = useMemo(() => new Map((funds.data ?? []).map((f) => [f.id, f])), [funds.data]);
  const catById = useMemo(() => new Map((cats.data ?? []).map((c) => [c.id, c])), [cats.data]);
  const label = (f: string | null, c: string | null) => [f && fundById.get(f)?.name, c && catById.get(c)?.name].filter(Boolean).join(" › ");

  // Optimistic: rows leave the table at once; the database catches up in the background.
  async function apply(ids: string[], fundId: string, catId: string | null) {
    const f = fundById.get(fundId);
    const done = f && (f.kind !== "spending" || catId);
    txs.set(all.filter((r) => !ids.includes(r.id) || !done).map((r) => (ids.includes(r.id) ? { ...r, fund_id: fundId, category_id: catId } : r)));
    setSel(new Set());
    const { error } = await supabase().rpc("pf_sort", { p_ids: ids, p_fund: fundId, p_category: catId });
    if (error) { toastError(error); txs.reload(); return; }
    if (ids.length > 1) toast(`Sorted ${ids.length}`);
    // Gifts set aside for someone: note who gave each one, for thank-yous.
    if (f?.kind === "held") {
      for (const r of all.filter((x) => ids.includes(x.id) && x.amount_cents > 0)) {
        const g = await askGiver(`Who gave the ${money(r.amount_cents)} (${shortDate(r.tx_date)})?`);
        if (g) { const { error } = await supabase().from("pf_fund_gifts").insert({ fund_id: f.id, tx_id: r.id, giver: g.giver, partner_id: g.partner_id, amount_cents: r.amount_cents, gift_date: r.tx_date }); if (error) toastError(error); }
      }
    }
    refreshAll();
  }

  async function flagRow(t: Tx) {
    const r = await setFlag(t.id, !t.flagged_at, t.flag_note);
    if (r) txs.set((txs.data ?? []).map((x) => (x.id === t.id ? { ...x, ...r } : x)));
  }

  async function saveNote(id: string, note: string) {
    txs.set(all.map((r) => (r.id === id ? { ...r, note: note || null } : r)));
    const { error } = await supabase().from("pf_transactions").update({ note: note || null }).eq("id", id);
    if (error) toastError(error);
  }

  // Sorted-for-you grouped by store (A to Z), so each store is checked once.
  const placeOf = (r: Tx) => {
    const f = (funds.data ?? []).find((x) => x.id === r.fund_id), c = (cats.data ?? []).find((x) => x.id === r.category_id);
    return f ? `${f.icon ?? ""} ${f.name}${c ? ` › ${c.name}` : ""}`.trim() : "nowhere";
  };
  const autoGroups = (() => {
    const m = new Map<string, Tx[]>();
    for (const r of autos.data ?? []) { const n = store.name(r); m.set(n, [...(m.get(n) ?? []), r]); }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, rows]) => ({ name, rows, places: [...new Set(rows.map(placeOf))] }));
  })();
  async function undoAuto(r: Tx) {
    autos.set((autos.data ?? []).filter((x) => x.id !== r.id));
    const { error } = await supabase().from("pf_transactions").update({ fund_id: null, category_id: null, status: "to_sort", auto_sorted: false }).eq("id", r.id);
    if (error) { toastError(error); autos.reload(); } else { toast("Back in To sort"); refreshAll(); }
  }
  async function changeAuto(r: Tx | Tx[], fundId: string, catId: string | null) {
    const ids = (Array.isArray(r) ? r : [r]).map((x) => x.id);
    autos.set((autos.data ?? []).filter((x) => !ids.includes(x.id)));
    const { error } = await supabase().rpc("pf_sort", { p_ids: ids, p_fund: fundId, p_category: catId });
    if (error) { toastError(error); autos.reload(); } else { toast("Changed"); refreshAll(); }
  }
  async function autosLookGood(only?: string[]) {
    const ids = only ?? (autos.data ?? []).map((r) => r.id);
    autos.set((autos.data ?? []).filter((r) => !ids.includes(r.id)));
    const { error } = await supabase().from("pf_transactions").update({ auto_sorted: false }).in("id", ids);
    if (error) { toastError(error); autos.reload(); } else toast("Thanks! Those are all set.");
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
    if (error) return toastError(error);
    cats.set([...(cats.data ?? []), data as Category]);
    setNewCat("");
    if (sel.size) apply([...sel], fund, (data as Category).id);
  }

  async function notRepeat(r: Tx) {
    txs.set(all.map((x) => (x.id === r.id ? { ...x, status: "to_sort", duplicate_of: null } : x)));
    const { error } = await supabase().from("pf_transactions").update({ status: "to_sort", duplicate_of: null }).eq("id", r.id);
    if (error) { toastError(error); txs.reload(); } else toast("Not a repeat. Sort it like any other");
  }

  async function dropRepeat(id: string) {
    txs.set(all.filter((r) => r.id !== id));
    const { error } = await supabase().from("pf_transactions").delete().eq("id", id);
    if (error) { toastError(error); txs.reload(); } else toast("Removed the repeat");
  }

  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const guessed = rows.filter((r) => r.guess_fund_id && r.status !== "review").length;
  const fundCats = (cats.data ?? []).filter((c) => c.fund_id === fund);

  return (
    <>
      <div className="page-head">
        <div><h1>To sort</h1><p className="muted">{rows.length ? `${rows.length} waiting` : txs.data ? "All caught up" : "Checking…"}</p></div>
        {rows.length > 0 && <div className="btn-row">
          <button className={`btn sm ${mode === "swipe" ? "pri" : ""}`} onClick={() => setMode("swipe")}>Swipe</button>
          <button className={`btn sm ${mode === "table" ? "pri" : ""}`} onClick={() => setMode("table")}>Table</button>
        </div>}
        {rows.some((r) => r.status === "review") && <Link className="btn" href="/budget/repeats/">Check {rows.filter((r) => r.status === "review").length} possible repeats</Link>}
        {guessed > 0 && <button className="btn pri" onClick={acceptGuesses}>Use {sel.size ? "guesses for ticked" : `all ${guessed} guesses`}</button>}
      </div>

      {!!autos.data?.length && (
        <div className="card" style={{ padding: 12, display: "grid", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ flex: 1 }}>✨ <b>{autos.data.length} sorted for you</b> <span className="small muted">stores that always go to the same place</span></span>
            <button className="btn ghost sm" onClick={() => setShowAutos(!showAutos)}>{showAutos ? "Hide" : "Look"}</button>
            <button className="btn sm" onClick={() => autosLookGood()}>All look good</button>
          </div>
          {showAutos && autoGroups.map((g) => (
            <div key={g.name} style={{ display: "grid", gap: 6, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 160px", minWidth: 0 }}><b>{g.name}</b> <span className="small muted">· {g.rows.length} · {money(g.rows.reduce((t, r) => t + r.amount_cents, 0))}</span>
                  <div className="small muted">{g.places.length === 1 ? `All went to ${g.places[0]}` : `Went to ${g.places.join(", ")}`}</div></div>
                <div style={{ flex: "2 1 240px" }}><InlineSort funds={funds.data ?? []} cats={cats.data ?? []} fundId={g.rows[0].fund_id} catId={g.rows[0].category_id} onPick={(f, c) => changeAuto(g.rows, f, c)} /></div>
                <button className="btn sm" onClick={() => autosLookGood(g.rows.map((r) => r.id))}>✓ Right</button>
              </div>
              {g.rows.map((r) => (
                <div key={r.id} style={{ display: "flex", gap: 8, alignItems: "center", paddingLeft: 12 }}>
                  <span className="small muted" style={{ flex: 1 }}>{shortDate(r.tx_date)} · <span className="num">{money(r.amount_cents)}</span>{g.places.length > 1 ? ` · ${placeOf(r)}` : ""}{r.note ? ` · ${r.note}` : ""}</span>
                  {r.amount_cents < 0 && <Occasions cats={cats.data ?? []} onPick={(f, c) => changeAuto(r, f, c)} />}
                  <button className="btn ghost sm" onClick={() => undoAuto(r)}>Undo</button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {asking && <GiverPicker title={asking.title} onDone={(g) => { asking.resolve(g); setAsking(null); }} />}

      {party && (
        <>
          <Confetti />
          <div className="card" style={{ padding: 24, textAlign: "center", display: "grid", gap: 8 }}>
            <div style={{ fontSize: 40 }}>🎉</div>
            <b style={{ fontSize: 18 }}>{party}</b>
            <Link className="btn" href="/budget/" style={{ justifySelf: "center" }}>See the budget</Link>
          </div>
        </>
      )}

      {all.length > 0 && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input className="input" type="search" placeholder="🔍 Find a store, amount or note" value={q} onChange={(e) => setQ(e.target.value)} style={{ fontSize: 16, flex: "1 1 220px" }} />
          {q.trim() && <span className="small muted">{rows.length} match{rows.length === 1 ? "" : "es"}</span>}
          {q.trim() && rows.length > 1 && mode !== "swipe" && <button className="btn sm" onClick={() => setSel(new Set(rows.map((r) => r.id)))}>Tick all {rows.length}</button>}
          {q.trim() && <button className="btn ghost sm" onClick={() => setQ("")}>Clear</button>}
        </div>
      )}

      {mode === "swipe" && rows.length > 0 && (
        <SwipeSort rows={rows} funds={funds.data ?? []} cats={cats.data ?? []} name={store.name} fact={fact} receiptFor={receiptFor}
          onApply={(id, f, c) => apply([id], f, c)} onRemoveRepeat={dropRepeat} onSplit={setSplitting}
          mixed={(t) => (mixedStores.isMixed(t) ? mixedStores.picks(t) : null)} onNote={saveNote}
          onToggleMixed={(t) => mixedStores.toggle(t, () => txs.reload())} onFlag={flagRow} />
      )}

      {mode !== "swipe" && sel.size > 0 && (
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

      {mode !== "swipe" && <div className="card table-wrap">
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr className="small muted" style={{ textAlign: "left" }}>
              <th style={{ padding: 8 }}><input type="checkbox" aria-label="Tick all" checked={rows.length > 0 && sel.size === rows.length} onChange={(e) => setSel(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} /></th>
              <th><SortHead label="Date" on={order === "date"} onClick={() => setOrder("date")} /></th>
              <th><SortHead label="Where" on={order === "store"} onClick={() => setOrder("store")} /></th>
              <th style={{ textAlign: "right" }}><SortHead label="Amount" on={order === "amount"} onClick={() => setOrder("amount")} /></th><th style={{ paddingLeft: 12 }}>Fund and category</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} style={{ borderTop: "1px solid var(--line)", background: sel.has(r.id) ? "var(--acc-s)" : undefined }} onClick={() => toggle(r.id)}>
                <td style={{ padding: 8 }}><input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} onClick={(e) => e.stopPropagation()} /></td>
                <td className="small num" style={{ whiteSpace: "nowrap" }}>{shortDate(r.tx_date)}</td>
                <td>
                  <button className="linklike" style={{ fontWeight: 700 }} title="Rename this store" onClick={(e) => { e.stopPropagation(); store.rename(r); }}>{store.name(r)} <span className="muted small">✎</span></button>
                  <div className="small muted">{r.description}</div>
                  {r.note && <div className="small">📝 {r.note}</div>}
                  <AmazonHelp tx={r} />
                  {(storeCount.get(store.name(r)) ?? 0) > 1 && <button className="btn ghost sm" style={{ padding: "0 4px" }} onClick={(e) => { e.stopPropagation(); setOrder("store"); tickStore(store.name(r)); }}>Tick all {storeCount.get(store.name(r))}</button>}
                </td>
                <td className="num" style={{ textAlign: "right", whiteSpace: "nowrap", color: r.amount_cents > 0 ? "var(--grn)" : undefined }}>{r.amount_cents > 0 ? "+" : ""}{money(r.amount_cents)}</td>
                <td style={{ paddingLeft: 12, paddingTop: 6, paddingBottom: 6 }} className="small">
                  {r.status === "review"
                    ? <span>Looks like a repeat <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); dropRepeat(r.id); }}>Remove</button> <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); notRepeat(r); }}>Not a repeat</button> <Link className="btn ghost sm" href="/budget/repeats/" onClick={(e) => e.stopPropagation()}>Compare</Link></span>
                    : <div style={{ display: "grid", gap: 4 }}>
                        <InlineSort funds={funds.data ?? []} cats={cats.data ?? []} fundId={r.fund_id ?? r.guess_fund_id} catId={r.fund_id ? r.category_id : r.guess_category_id} onPick={(f, c) => apply([r.id], f, c)} />
                        <span className="muted">
                          {!r.fund_id && r.guess_fund_id && <>Guess. <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); apply([r.id], r.guess_fund_id!, r.guess_category_id); }}>Use it</button> </>}
                          <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setSplitting(r); }}>Split</button>
                          <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); const v = window.prompt("Note (what was it for?)", r.note ?? ""); if (v !== null) saveNote(r.id, v.trim()); }}>📝 Note</button>
                          <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); flagRow(r); }}>{r.flagged_at ? "🚩 Unflag" : "🚩 Flag"}</button>
                          {r.amount_cents < 0 && <Occasions cats={cats.data ?? []} onPick={(f, c) => apply([r.id], f, c)} />}
                          {receiptFor.get(r.id) ? <ViewReceipt path={receiptFor.get(r.id)!} /> : <AttachReceipt txId={r.id} onDone={() => receipts.reload()} />}
                        </span>
                      </div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {txs.data && !rows.length && !party && <div className="empty"><b>Nothing to sort</b>New purchases show up here as alert emails arrive.</div>}
      </div>}
      {splitting && <SplitSheet tx={splitting} receipt={receiptFor.get(splitting.id) ?? null} funds={funds.data ?? []} cats={cats.data ?? []} onClose={() => setSplitting(null)}
        onDone={() => { txs.set(all.filter((r) => r.id !== splitting.id)); setSplitting(null); refreshAll(); }} />}
    </>
  );
}

function SortHead({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return <button className="btn ghost sm" style={{ padding: "0 2px", fontWeight: on ? 800 : 500, textDecoration: on ? "underline" : "none" }} onClick={onClick}>{label}{on ? " ▾" : ""}</button>;
}
