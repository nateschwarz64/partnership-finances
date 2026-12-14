"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, useQuery } from "@/lib/data";
import { InlineSort } from "@/components/InlineSort";
import { AmazonHelp } from "@/components/AmazonHelp";
import type { Category, Fund, Tx } from "@/lib/types";
import { money, shortDate } from "@/lib/format";
import { isoDate, num, parseCsv } from "@/lib/bank";

// Amazon order history -> "what was it?" notes on Amazon charges.
// The file is read here in the browser; only the short item notes are saved, on the matching purchases.
type Group = { key: string; order: string; date: string; ship: string | null; cents: number; items: string[]; used?: boolean };
type Charge = { id: string; tx_date: string; amount_cents: number; description: string; note: string | null };
type TxC = Tx & { checked_ok?: boolean };
type Match = { tx: Charge; group: Group; note: string; skip: boolean };

const MARK = "🛒 ";
const YEAR_START = "2026-01-01";
const short = (s: string) => { s = s.replace(/\s+/g, " ").trim(); if (s.length <= 55) return s; const c = s.slice(0, 55); return `${c.slice(0, c.lastIndexOf(" ") > 30 ? c.lastIndexOf(" ") : 55)}…`; };
const noteFor = (items: string[]) => {
  const uniq = [...new Set(items.map(short))];
  return MARK + uniq.slice(0, 3).join("; ") + (uniq.length > 3 ? ` (+${uniq.length - 3} more)` : "");
};
const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);

function readOrders(text: string): { shipments: Group[]; orders: Group[]; rows: number } {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  const head = rows[0]?.map((h) => h.trim()) ?? [];
  const col = (n: string) => head.indexOf(n);
  const [cOrder, cDate, cShip, cTotal, cName, cStatus] = ["Order ID", "Order Date", "Ship Date", "Total Amount", "Product Name", "Order Status"].map(col);
  if (cOrder < 0 || cDate < 0 || cTotal < 0 || cName < 0) throw new Error("This doesn't look like the Amazon order history file. Look for the one with Order ID, Order Date and Total Amount columns.");
  const ships = new Map<string, Group>(), orders = new Map<string, Group>();
  let n = 0;
  for (const r of rows.slice(1)) {
    if (!r[cOrder]) continue;
    if (cStatus >= 0 && /cancel/i.test(r[cStatus] ?? "")) continue;
    const date = isoDate(r[cDate]); if (!date) continue;
    const ship = cShip >= 0 ? isoDate(r[cShip]) : null;
    const cents = Math.round(num(r[cTotal]) * 100);
    n++;
    for (const [map, key] of [[ships, `${r[cOrder]}|${ship ?? ""}`], [orders, r[cOrder]]] as const) {
      const g = map.get(key) ?? { key, order: r[cOrder], date, ship, cents: 0, items: [] };
      g.cents += cents; g.items.push(r[cName] ?? "");
      if (ship && (!g.ship || ship > g.ship)) g.ship = ship;
      map.set(key, g);
    }
  }
  return { shipments: [...ships.values()], orders: [...orders.values()], rows: n };
}

function match(charges: Charge[], shipments: Group[], orders: Group[]): Match[] {
  const out: Match[] = [];
  const fits = (t: Charge, g: Group) => !g.used && Math.abs(-t.amount_cents - g.cents) <= 2 && days(t.tx_date, g.date) >= -1 && days(t.tx_date, g.ship ?? g.date) <= 10;
  // Oldest first so earlier charges take earlier orders.
  for (const t of [...charges].sort((a, b) => a.tx_date.localeCompare(b.tx_date))) {
    const pick = (gs: Group[]) => gs.filter((g) => fits(t, g)).sort((a, b) => Math.abs(days(t.tx_date, a.ship ?? a.date)) - Math.abs(days(t.tx_date, b.ship ?? b.date)))[0];
    const g = pick(shipments) ?? pick(orders);
    if (!g) continue;
    g.used = true;
    if (g.key === g.order) shipments.filter((s) => s.order === g.order).forEach((s) => (s.used = true));
    else { const o = orders.find((x) => x.order === g.order); if (o && o.cents === g.cents) o.used = true; }
    const note = noteFor(g.items);
    out.push({ tx: t, group: g, note, skip: !!t.note && !t.note.startsWith(MARK) });
  }
  return out.sort((a, b) => b.tx.tx_date.localeCompare(a.tx.tx_date));
}

export default function AmazonOrders() {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ matches: Match[]; charges: number; rows: number } | null>(null);
  const [replaceMine, setReplaceMine] = useState(false);

  async function pick(f: File | undefined) {
    if (!f) return;
    setBusy(true); setRes(null);
    try {
      const { shipments, orders, rows } = readOrders(await f.text());
      if (!orders.length) throw new Error("No orders found in that file.");
      const from = [orders.map((o) => o.date).sort()[0], YEAR_START].sort()[1];
      const { data, error } = await supabase().from("pf_transactions").select("id,tx_date,amount_cents,description,note")
        .or("description.ilike.%amazon%,description.ilike.%amzn%").lt("amount_cents", 0).is("split_of", null).gte("tx_date", from).limit(5000);
      if (error) throw new Error(error.message);
      const charges = (data ?? []) as Charge[];
      setRes({ matches: match(charges, shipments, orders), charges: charges.length, rows });
    } catch (e) { toast((e as Error).message); }
    setBusy(false);
  }

  async function save() {
    if (!res) return;
    const todo = res.matches.filter((m) => (!m.skip || replaceMine) && m.tx.note !== m.note);
    setBusy(true);
    const sb = supabase();
    let done = 0;
    for (let i = 0; i < todo.length; i += 25) {
      const part = todo.slice(i, i + 25);
      const results = await Promise.all(part.map((m) => sb.from("pf_transactions").update({ note: m.skip && m.tx.note ? `${m.tx.note} · ${m.note}` : m.note }).eq("id", m.tx.id)));
      const bad = results.find((r) => r.error);
      if (bad?.error) { toast(bad.error.message); break; }
      done += part.length;
    }
    setBusy(false);
    toast(`Added what was bought to ${done} Amazon purchase${done === 1 ? "" : "s"}`);
    refreshAll(); setRes(null); list.reload();
  }

  // Category check: every Amazon charge this year, items next to where it's sorted.
  const list = useQuery<TxC[]>(`amazon_check:${YEAR_START}`, (sb) => sb.from("pf_transactions").select("*")
    .or("description.ilike.%amazon%,description.ilike.%amzn%").lt("amount_cents", 0).is("split_of", null).gte("tx_date", YEAR_START).order("tx_date", { ascending: false }).limit(2000));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const cats = useQuery<Category[]>("cats", (sb) => sb.from("pf_categories").select("*").is("archived_at", null).order("name"));
  const [show, setShow] = useState<"check" | "nomatch" | "all">("check");
  const L = list.data ?? [];
  const withItems = (t: TxC) => !!t.note && t.note.includes(MARK);
  const toCheck = L.filter((t) => withItems(t) && !t.checked_ok && t.status !== "split");
  const noMatch = L.filter((t) => !withItems(t));
  const shown = show === "check" ? toCheck : show === "nomatch" ? noMatch : L;
  async function move(t: TxC, fundId: string, catId: string | null) {
    list.set(L.map((x) => (x.id === t.id ? { ...x, fund_id: fundId, category_id: catId, status: "sorted", checked_ok: true } : x)));
    const sb = supabase();
    const { error } = await sb.rpc("pf_sort", { p_ids: [t.id], p_fund: fundId, p_category: catId });
    if (error) { toast(error.message); list.reload(); return; }
    await sb.from("pf_transactions").update({ checked_ok: true }).eq("id", t.id);
    toast("Saved"); refreshAll();
  }
  async function looksRight(t: TxC) {
    list.set(L.map((x) => (x.id === t.id ? { ...x, checked_ok: true } : x)));
    const { error } = await supabase().from("pf_transactions").update({ checked_ok: true }).eq("id", t.id);
    if (error) { toast(error.message); list.reload(); }
  }

  const ms = res?.matches ?? [];
  const mine = ms.filter((m) => m.skip).length;
  return (
    <>
      <div className="page-head"><div><h1>🛒 Amazon orders</h1><p className="muted">See what each Amazon charge was for.</p></div>
        <Link className="btn ghost" href="/budget/">Back</Link></div>

      <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <div>Pick the order history file Amazon gave you (the CSV with <b>Order ID</b>, <b>Order Date</b> and <b>Total Amount</b>). It&apos;s read right here on your device; only a short list of items is saved on each matching purchase.</div>
        <label className="btn pri" style={{ justifySelf: "start" }}>{busy ? "Reading…" : "Choose the file"}
          <input type="file" accept=".csv,text/csv" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} /></label>
        <div className="sub">You can bring the same file in again later; it just updates the notes it added before.</div>
      </div>

      {res && (
        <div className="card row-list">
          <div className="li"><b>{ms.length} of {res.charges} Amazon charges matched</b>
            <div className="sub">Matched by amount and date. Charges paid partly with gift cards or points, or split across cards, may not match.</div></div>
          {mine > 0 && <label className="li" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={replaceMine} onChange={(e) => setReplaceMine(e.target.checked)} />
            <span>{mine} already have your own note. Add the items after it</span></label>}
          {ms.slice(0, 200).map((m) => (
            <div key={m.tx.id} className="li" style={{ borderLeft: `4px solid ${m.skip && !replaceMine ? "var(--gry-s)" : "var(--grn)"}` }}>
              <div className="t">{money(m.tx.amount_cents)} · {shortDate(m.tx.tx_date)}</div>
              <div className="sub">{m.note.slice(MARK.length)}</div>
              {m.skip && <div className="sub muted">Your note: {m.tx.note}</div>}
            </div>
          ))}
          {ms.length > 200 && <div className="li muted small">and {ms.length - 200} more</div>}
          <div className="li btn-row">
            <button className="btn pri" disabled={busy || !ms.length} onClick={save}>Save {ms.filter((m) => !m.skip || replaceMine).length} notes</button>
            <button className="btn ghost" onClick={() => setRes(null)}>Cancel</button>
          </div>
        </div>
      )}

      {!res && L.length > 0 && (
        <div className="card row-list">
          <div className="li"><b>Check the categories ({toCheck.length} to go)</b>
            <div className="sub">Each 2026 Amazon charge with what was in it. Change the fund or category if it&apos;s wrong, or tap ✓ if it&apos;s right.</div></div>
          <div className="li btn-row" style={{ flexWrap: "wrap" }}>
            <button className={`btn sm ${show === "check" ? "pri" : ""}`} onClick={() => setShow("check")}>To check ({toCheck.length})</button>
            <button className={`btn sm ${show === "nomatch" ? "pri" : ""}`} onClick={() => setShow("nomatch")}>No order found ({noMatch.length})</button>
            <button className={`btn sm ${show === "all" ? "pri" : ""}`} onClick={() => setShow("all")}>All {L.length}</button>
          </div>
          {shown.slice(0, 150).map((t) => (
            <div key={t.id} className="li" style={{ display: "grid", gap: 6, borderLeft: `4px solid ${t.checked_ok ? "var(--grn)" : t.fund_id ? "var(--blu)" : "var(--amb)"}` }}>
              <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                <div className="grow"><div className="t">{money(t.amount_cents)} · {shortDate(t.tx_date)}</div>
                  <div className="sub">{withItems(t) ? t.note!.slice(t.note!.indexOf(MARK) + MARK.length) : "No matching order in the file"}</div></div>
                {t.checked_ok ? <span className="small" style={{ color: "var(--grn)" }}>✓ Right</span> : t.status !== "split" && t.fund_id && <button className="btn sm" onClick={() => looksRight(t)}>✓ Right</button>}
              </div>
              {t.status === "split" ? <div className="sub muted">Split into parts</div>
                : <InlineSort funds={funds.data ?? []} cats={cats.data ?? []} fundId={t.fund_id} catId={t.category_id} onPick={(f, c) => move(t, f, c)} />}
              {!withItems(t) && <AmazonHelp tx={t} />}
            </div>
          ))}
          {shown.length > 150 && <div className="li muted small">Showing the newest 150. Check these and the rest move up.</div>}
          {!shown.length && <div className="li muted">{show === "check" ? "🎉 All checked." : "Nothing here."}</div>}
        </div>
      )}
    </>
  );
}
