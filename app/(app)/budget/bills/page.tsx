"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import { addMonths, money, monthKey, monthLabel } from "@/lib/format";
import { useStoreNames } from "@/lib/stores";
import type { Category, Fund } from "@/lib/types";
import { InlineSort } from "@/components/InlineSort";
import { billsDue, billWindow, FREQ, type Bill, type BillLine as Line, type Due, type Freq } from "@/lib/bills";

type Suggestion = { payee_key: string; description: string; months: number; typical_cents: number; typical_day: number; fund_id: string | null; category_id: string | null };

// Bills calendar: what's due when this month, and which are already paid (a matching bank line arrived).
export default function Bills() {
  const [month, setMonth] = useState(monthKey());
  const [edit, setEdit] = useState<Partial<Bill> | null>(null);
  const store = useStoreNames();
  const bills = useQuery<Bill[]>("bills", (sb) => sb.from("pf_bills").select("*").is("archived_at", null).order("day_due"));
  const sugg = useQuery<Suggestion[]>("bill_suggestions", (sb) => sb.from("pf_v_bill_suggestions").select("*").order("typical_day"));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const cats = useQuery<Category[]>("cats", (sb) => sb.from("pf_categories").select("*").is("archived_at", null).order("name"));
  const lines = useQuery<Line[]>(`bill_lines:${month}`, (sb) => sb.from("pf_transactions").select("payee_key,amount_cents,tx_date")
    .lt("amount_cents", 0).is("split_of", null).gte("tx_date", billWindow(month, addMonths)[0]).lte("tx_date", billWindow(month, addMonths)[1]));

  const days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
  const due: Due[] = useMemo(() => billsDue(bills.data ?? [], lines.data ?? [], month), [bills.data, lines.data, month]);

  const total = due.reduce((s, d) => s + d.bill.amount_cents, 0);
  const paidTotal = due.filter((d) => d.paid).reduce((s, d) => s + d.bill.amount_cents, 0);
  const first = new Date(+month.slice(0, 4), +month.slice(5, 7) - 1, 1).getDay();
  const isNow = month === monthKey();

  async function save(b: Partial<Bill>) {
    const parts = (b.parts ?? []).filter((x) => x.label.trim() || x.amount_cents).map((x) => ({ label: x.label.trim() || "Part", amount_cents: x.amount_cents }));
    const amount = parts.length ? parts.reduce((t, x) => t + x.amount_cents, 0) : b.amount_cents;
    if (!b.name?.trim() || !amount) return toast("Give it a name and an amount");
    const row = { name: b.name.trim(), payee_key: b.payee_key ?? null, amount_cents: amount, parts, frequency: b.frequency ?? "monthly",
      month_due: b.frequency && b.frequency !== "monthly" ? b.month_due ?? +month.slice(5, 7) : null, day_due: b.day_due ?? 1,
      fund_id: b.fund_id ?? null, category_id: b.category_id ?? null, autopay: !!b.autopay,
      vendor: b.vendor?.trim() || null, url: cleanUrl(b.url) };
    const sb = supabase();
    const { error } = b.id ? await sb.from("pf_bills").update(row).eq("id", b.id) : await sb.from("pf_bills").insert(row);
    if (error) return toast(error.message);
    toast(b.id ? "Saved" : `Added ${row.name}`); setEdit(null); bills.reload(); sugg.reload();
  }
  async function setPaused(b: Partial<Bill>, paused: boolean) {
    if (!b.id) return;
    const { error } = await supabase().from("pf_bills").update({ paused_at: paused ? new Date().toISOString() : null }).eq("id", b.id);
    if (error) return toast(error.message);
    toast(paused ? `${b.name} is off for now` : `${b.name} is back on`); setEdit(null); bills.reload();
  }
  const paused = (bills.data ?? []).filter((b) => b.paused_at);
  async function remove(b: Partial<Bill>) {
    if (!b.id || !window.confirm(`Remove ${b.name}?`)) return;
    const { error } = await supabase().from("pf_bills").update({ archived_at: new Date().toISOString() }).eq("id", b.id);
    if (error) return toast(error.message);
    setEdit(null); bills.reload(); sugg.reload();
  }
  const addSuggestion = (s: Suggestion) => save({ name: store.name({ payee_key: s.payee_key, description: s.description }), payee_key: s.payee_key,
    amount_cents: s.typical_cents, frequency: "monthly", day_due: s.typical_day, fund_id: s.fund_id, category_id: s.category_id });

  const chip = (d: Due) => ({
    paid: { bg: "var(--grn-s)", fg: "var(--grn)", icon: "✓" }, late: { bg: "var(--red-s)", fg: "var(--red)", icon: "!" },
    soon: { bg: "var(--amb-s)", fg: "var(--amb)", icon: "•" }, later: { bg: "var(--gry-s)", fg: "var(--muted)", icon: "" },
  })[d.state];

  return (
    <>
      <div className="page-head">
        <div><h1>Bills · {monthLabel(month)}</h1><p className="muted">{money(total, true)} due · {money(paidTotal, true)} paid · {money(total - paidTotal, true)} to go</p></div>
        <div className="btn-row">
          <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">‹</button>
          <button className="btn ghost sm" onClick={() => setMonth(monthKey())}>This month</button>
          <Link className="btn ghost sm" href="/budget/subscriptions/">🔄 Subscriptions</Link>
          <Link className="btn ghost sm" href="/budget/utilities/">💡 Utilities</Link>
          <button className="btn ghost sm" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button>
          <button className="btn pri sm" onClick={() => setEdit({ frequency: "monthly", day_due: 1 })}>+ Bill</button>
        </div>
      </div>

      <div className="card" style={{ padding: 10 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
          {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <div key={i} className="small muted" style={{ textAlign: "center", fontWeight: 700 }}>{d}</div>)}
          {Array.from({ length: first }, (_, i) => <div key={`e${i}`} />)}
          {Array.from({ length: days }, (_, i) => i + 1).map((day) => {
            const list = due.filter((d) => d.day === day);
            const isToday = isNow && day === new Date().getDate();
            return (
              <div key={day} style={{ minHeight: 58, borderRadius: 8, padding: 3, background: isToday ? "var(--acc-s)" : "var(--col)", overflow: "hidden" }}>
                <div className="small" style={{ fontWeight: isToday ? 800 : 600, opacity: 0.7 }}>{day}</div>
                {list.map((d) => { const c = chip(d); return (
                  <button key={d.bill.id} className="linklike" onClick={() => setEdit(d.bill)} title={`${d.bill.name} ${money(d.bill.amount_cents)}${d.paid ? " · paid" : ""}`}
                    style={{ display: "block", width: "100%", marginTop: 2, background: c.bg, color: c.fg, borderRadius: 4, fontSize: 10, fontWeight: 700, padding: "1px 3px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {c.icon} {d.bill.name}
                  </button>); })}
              </div>
            );
          })}
        </div>
      </div>

      <div className="card row-list">
        {due.map((d) => { const c = chip(d); return (
          <div key={d.bill.id} role="button" tabIndex={0} className="li linklike" style={{ width: "100%", cursor: "pointer" }} onClick={() => setEdit(d.bill)} onKeyDown={(e) => e.key === "Enter" && setEdit(d.bill)}>
            <span style={{ width: 34, height: 34, borderRadius: 8, background: c.bg, color: c.fg, display: "grid", placeItems: "center", fontWeight: 800, flex: "none" }}>{d.day}</span>
            <div className="grow">
              <div className="t">{d.bill.name}{d.bill.autopay ? <span className="small muted"> · autopay</span> : null}</div>
              {(d.bill.vendor || cleanUrl(d.bill.url)) && <div className="sub">{d.bill.vendor}{d.bill.vendor && cleanUrl(d.bill.url) ? " · " : ""}{cleanUrl(d.bill.url) && <a href={cleanUrl(d.bill.url)!} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>{siteName(d.bill.url)} ↗</a>}</div>}
              <div className="sub">{d.paid ? `Paid ${d.paid.tx_date.slice(5).replace("-", "/")} · ${money(d.paid.amount_cents)}` : d.state === "late" ? "Not seen yet. Past due?" : d.state === "soon" ? "Due soon" : FREQ[d.bill.frequency]}</div>
            </div>
            <span className="num" style={{ fontWeight: 700 }}>{money(d.bill.amount_cents)}</span>
          </div>); })}
        {bills.data && !due.length && <div className="empty"><b>No bills due this month</b>Add one with + Bill, or pick from the suggestions below.</div>}
      </div>

      {paused.length > 0 && (
        <div className="card row-list">
          <div className="small muted" style={{ padding: "10px 14px 4px" }}>Turned off for now · not on the calendar</div>
          {paused.map((b) => (
            <button key={b.id} className="li linklike" style={{ width: "100%", opacity: 0.7 }} onClick={() => setEdit(b)}>
              <div className="grow"><div className="t">{b.name}</div><div className="sub">{FREQ[b.frequency]}</div></div>
              <span className="num">{money(b.amount_cents)}</span>
            </button>
          ))}
        </div>
      )}

      {!!sugg.data?.length && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
          <b>These look like regular bills</b>
          <div className="small muted">Same store and about the same amount most months. Add the real ones.</div>
          {sugg.data.map((s) => (
            <div key={s.payee_key} style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div className="grow" style={{ minWidth: 0 }}><b>{store.name({ payee_key: s.payee_key, description: s.description })}</b><div className="small muted">About {money(s.typical_cents)} around the {ordinal(s.typical_day)} · {s.months} of the last 6 months</div></div>
              <button className="btn sm" onClick={() => addSuggestion(s)}>Add</button>
            </div>
          ))}
        </div>
      )}

      {edit && (
        <div className="scrim center" onClick={() => setEdit(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <header><h2>{edit.id ? edit.name : "New bill"}</h2><button className="btn ghost sm" onClick={() => setEdit(null)}>Close</button></header>
            <div className="body">
              <label className="small">Name<input className="input" value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Internet" /></label>
              {(edit.parts ?? []).length ? (
                <div className="small" style={{ display: "grid", gap: 6 }}>
                  <div>What&apos;s in it <span className="muted">· total {money((edit.parts ?? []).reduce((t, x) => t + x.amount_cents, 0))}</span></div>
                  {(edit.parts ?? []).map((x, i) => (
                    <div key={i} style={{ display: "flex", gap: 6 }}>
                      <input className="input" style={{ flex: 2 }} value={x.label} placeholder="e.g. Property taxes" onChange={(e) => setEdit({ ...edit, parts: (edit.parts ?? []).map((y, j) => (j === i ? { ...y, label: e.target.value } : y)) })} />
                      <input className="input num" style={{ flex: 1 }} inputMode="decimal" defaultValue={x.amount_cents ? (x.amount_cents / 100).toFixed(2) : ""} placeholder="$0.00"
                        onChange={(e) => setEdit({ ...edit, parts: (edit.parts ?? []).map((y, j) => (j === i ? { ...y, amount_cents: Math.round(parseFloat(e.target.value.replace(/[$,]/g, "") || "0") * 100) } : y)) })} />
                      <button className="btn ghost sm" aria-label="Remove part" onClick={() => setEdit({ ...edit, parts: (edit.parts ?? []).filter((_, j) => j !== i) })}>✕</button>
                    </div>
                  ))}
                  <button className="linklike" style={{ justifySelf: "start" }} onClick={() => setEdit({ ...edit, parts: [...(edit.parts ?? []), { label: "", amount_cents: 0 }] })}>+ Add a part</button>
                  <div className="muted">When your escrow changes, update taxes or insurance here and the bill amount follows.</div>
                </div>
              ) : (
                <>
                  <label className="small">Amount<input key={edit.id ?? "new"} className="input num" inputMode="decimal" defaultValue={edit.amount_cents ? (edit.amount_cents / 100).toFixed(2) : ""} onChange={(e) => setEdit({ ...edit, amount_cents: Math.round(parseFloat(e.target.value.replace(/[$,]/g, "") || "0") * 100) })} placeholder="$0.00" /></label>
                  <button className="linklike small" style={{ justifySelf: "start" }} onClick={() => setEdit({ ...edit, parts: /mortgage/i.test(edit.name ?? "")
                    ? [{ label: "Principal & interest", amount_cents: 0 }, { label: "Property taxes (escrow)", amount_cents: 0 }, { label: "Homeowners insurance (escrow)", amount_cents: 0 }]
                    : [{ label: "", amount_cents: edit.amount_cents ?? 0 }, { label: "", amount_cents: 0 }] })}>Break it down into parts (like escrow)</button>
                </>
              )}
              <label className="small">Paid to <span className="muted">(optional)</span><input className="input" value={edit.vendor ?? ""} onChange={(e) => setEdit({ ...edit, vendor: e.target.value })} placeholder="e.g. Xfinity" /></label>
              <label className="small">Website <span className="muted">(optional)</span><input className="input" inputMode="url" autoCapitalize="off" autoCorrect="off" value={edit.url ?? ""} onChange={(e) => setEdit({ ...edit, url: e.target.value })} placeholder="e.g. xfinity.com" /></label>
              {cleanUrl(edit.url) && <a className="small" href={cleanUrl(edit.url)!} target="_blank" rel="noopener noreferrer" style={{ justifySelf: "start" }}>Open {siteName(edit.url)} ↗</a>}
              <div style={{ display: "flex", gap: 8 }}>
                <label className="small" style={{ flex: 1 }}>How often<select className="input" value={edit.frequency ?? "monthly"} onChange={(e) => setEdit({ ...edit, frequency: e.target.value as Freq })}>
                  {(Object.keys(FREQ) as Freq[]).map((f) => <option key={f} value={f}>{FREQ[f]}</option>)}</select></label>
                {edit.frequency && edit.frequency !== "monthly" && <label className="small" style={{ flex: 1 }}>Next due in<select className="input" value={edit.month_due ?? +month.slice(5, 7)} onChange={(e) => setEdit({ ...edit, month_due: +e.target.value })}>
                  {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{new Date(2026, i, 1).toLocaleDateString("en-US", { month: "long" })}</option>)}</select></label>}
                <label className="small" style={{ width: 90 }}>Day<input className="input num" type="number" min={1} max={31} value={edit.day_due ?? ""} onChange={(e) => setEdit({ ...edit, day_due: e.target.value === "" ? null : Math.max(1, Math.min(31, +e.target.value || 1)) })} /></label>
              </div>
              <label className="small">Fund and category<InlineSort funds={funds.data ?? []} cats={cats.data ?? []} fundId={edit.fund_id ?? null} catId={edit.category_id ?? null} onPick={(f, c) => setEdit({ ...edit, fund_id: f, category_id: c })} /></label>
              <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={!!edit.autopay} onChange={(e) => setEdit({ ...edit, autopay: e.target.checked })} /> Paid automatically</label>
              {!edit.payee_key && <div className="small muted">Tip: bills added from the suggestions know their store, so they tick themselves off when paid.</div>}
            </div>
            <footer>{edit.id && <button className="btn" style={{ marginRight: "auto" }} onClick={() => remove(edit)}>Remove</button>}{edit.id && <button className="btn" onClick={() => setPaused(edit, !edit.paused_at)}>{edit.paused_at ? "Turn back on" : "Turn off for now"}</button>}<button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn pri" onClick={() => save(edit)}>Save</button></footer>
          </div>
        </div>
      )}
    </>
  );
}

function ordinal(n: number) { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

// Accept "xfinity.com" as well as a full link; only http(s) links are kept.
function cleanUrl(u?: string | null) {
  const t = u?.trim(); if (!t) return null;
  const full = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  try { const x = new URL(full); return x.protocol === "https:" || x.protocol === "http:" ? x.href : null; } catch { return null; }
}
function siteName(u?: string | null) { const c = cleanUrl(u); return c ? new URL(c).hostname.replace(/^www\./, "") : ""; }
