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
type Line = { total: number; unit: number; unitTax: number; qty: number; ship: number; disc: number; shipSub: number; shipTax: number };
type Group = { key: string; order: string; orders: string[]; date: string; ship: string | null; cands: number[]; items: string[]; lines: Line[]; used?: boolean };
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

// Amazon's file can repeat order or shipment totals on every item line, so each group gets a few possible totals:
// the lines added up, a total repeated on every line, item prices + tax − discounts + shipping, and the shipment subtotals.
function totals(lines: Line[]): number[] {
  const c = new Set<number>();
  const sum = (f: (l: Line) => number) => lines.reduce((t, l) => t + f(l), 0);
  const once = (f: (l: Line) => number) => [...new Set(lines.map(f))].reduce((t, v) => t + v, 0);
  c.add(sum((l) => l.total));
  if (new Set(lines.map((l) => l.total)).size === 1) c.add(lines[0].total);
  c.add(sum((l) => Math.round((l.unit + l.unitTax) * (l.qty || 1)) - Math.abs(l.disc) + l.ship));
  c.add(sum((l) => Math.round((l.unit + l.unitTax) * (l.qty || 1)) - Math.abs(l.disc)) + once((l) => l.ship));
  if (lines.some((l) => l.shipSub)) { c.add(once((l) => l.shipSub + l.shipTax)); c.add(sum((l) => l.shipSub + l.shipTax)); }
  return [...c].filter((v) => v > 0);
}

function readOrders(text: string): { shipments: Group[]; orders: Group[]; days: Group[]; rows: number } {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  const head = rows[0]?.map((h) => h.trim()) ?? [];
  const col = (n: string) => head.indexOf(n);
  const [cOrder, cDate, cShip, cTotal, cName, cStatus] = ["Order ID", "Order Date", "Ship Date", "Total Amount", "Product Name", "Order Status"].map(col);
  const [cUnit, cUnitTax, cQty, cShipC, cDisc, cSub, cSubTax] = ["Unit Price", "Unit Price Tax", "Original Quantity", "Shipping Charge", "Total Discounts", "Shipment Item Subtotal", "Shipment Item Subtotal Tax"].map(col);
  if (cOrder < 0 || cDate < 0 || cTotal < 0 || cName < 0) throw new Error("This doesn't look like the Amazon order history file. Look for the one with Order ID, Order Date and Total Amount columns.");
  const c = (r: string[], i: number) => (i >= 0 ? Math.round(num(r[i]) * 100) : 0);
  const ships = new Map<string, Group>(), orders = new Map<string, Group>(), byDay = new Map<string, Group>();
  let n = 0;
  for (const r of rows.slice(1)) {
    if (!r[cOrder]) continue;
    if (cStatus >= 0 && /cancel/i.test(r[cStatus] ?? "")) continue;
    const date = isoDate(r[cDate]); if (!date) continue;
    const ship = cShip >= 0 ? isoDate(r[cShip]) : null;
    const line: Line = { total: c(r, cTotal), unit: c(r, cUnit), unitTax: c(r, cUnitTax), qty: cQty >= 0 ? num(r[cQty]) : 1, ship: c(r, cShipC), disc: c(r, cDisc), shipSub: c(r, cSub), shipTax: c(r, cSubTax) };
    n++;
    for (const [map, key] of [[ships, `${r[cOrder]}|${ship ?? ""}`], [orders, r[cOrder]]] as const) {
      const g = map.get(key) ?? { key, order: r[cOrder], orders: [r[cOrder]], date, ship, cands: [], items: [], lines: [] };
      g.lines.push(line); g.items.push(r[cName] ?? "");
      if (ship && (!g.ship || ship > g.ship)) g.ship = ship;
      map.set(key, g);
    }
  }
  const all = [...ships.values(), ...orders.values()];
  for (const g of all) g.cands = totals(g.lines);
  // Orders placed or shipped together can come through as one charge: add up each day's orders.
  for (const o of orders.values()) for (const k of new Set([`o|${o.date}`, o.ship ? `s|${o.ship}` : ""]))
    if (k) { const g = byDay.get(k) ?? { key: k, order: k, orders: [], date: o.date, ship: o.ship, cands: [0], items: [], lines: [] };
      if (o.date < g.date) g.date = o.date;
      if (o.ship && (!g.ship || o.ship > g.ship)) g.ship = o.ship;
      g.orders.push(o.order); g.items.push(...o.items); g.cands = [g.cands[0] + (o.cands[0] ?? 0)]; byDay.set(k, g); }
  return { shipments: [...ships.values()], orders: [...orders.values()], days: [...byDay.values()].filter((g) => g.orders.length > 1), rows: n };
}

function match(charges: Charge[], shipments: Group[], orders: Group[], dayGroups: Group[]): Match[] {
  const out: Match[] = [];
  const fits = (t: Charge, g: Group) => !g.used && g.cands.some((v) => Math.abs(-t.amount_cents - v) <= 3) && days(t.tx_date, g.date) >= -1 && days(t.tx_date, g.ship ?? g.date) <= 10;
  // Oldest first so earlier charges take earlier orders.
  for (const t of [...charges].sort((a, b) => a.tx_date.localeCompare(b.tx_date))) {
    const pick = (gs: Group[]) => gs.filter((g) => fits(t, g)).sort((a, b) => Math.abs(days(t.tx_date, a.ship ?? a.date)) - Math.abs(days(t.tx_date, b.ship ?? b.date)))[0];
    const g = pick(shipments) ?? pick(orders) ?? pick(dayGroups.filter((d) => d.orders.every((o) => !orders.find((x) => x.order === o)?.used)));
    if (!g) continue;
    g.used = true;
    // Whole orders (or days of orders) used up; a single shipment leaves the rest of its order free.
    if (g.key === g.order) for (const id of g.orders) { shipments.filter((x) => x.order === id).forEach((x) => (x.used = true)); orders.filter((x) => x.order === id).forEach((x) => (x.used = true)); }
    else if (!shipments.some((x) => x.order === g.order && !x.used)) orders.filter((x) => x.order === g.order).forEach((x) => (x.used = true));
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
      const { shipments, orders, days: dayGroups, rows } = readOrders(await f.text());
      if (!orders.length) throw new Error("No orders found in that file.");
      const from = [orders.map((o) => o.date).sort()[0], YEAR_START].sort()[1];
      const { data, error } = await supabase().from("pf_transactions").select("id,tx_date,amount_cents,description,note")
        .or("description.ilike.%amazon%,description.ilike.%amzn%").lt("amount_cents", 0).is("split_of", null).gte("tx_date", from).limit(5000);
      if (error) throw new Error(error.message);
      const charges = (data ?? []) as Charge[];
      setRes({ matches: match(charges, shipments, orders, dayGroups), charges: charges.length, rows });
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
