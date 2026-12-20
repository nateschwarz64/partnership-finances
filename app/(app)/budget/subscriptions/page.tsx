"use client";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import { money, shortDate } from "@/lib/format";
import { useStoreNames } from "@/lib/stores";
import type { Category, Fund } from "@/lib/types";
import { FREQ, monthlyShare, nextDue, todayIso, type Bill, type Freq } from "@/lib/bills";

type Suggestion = { payee_key: string; description: string; category_id: string | null; charges: number; last_date: string; cents: number; frequency: Freq; day_due: number; month_due: number };
type Draft = Partial<Bill> & { next?: string };

const STEP: Record<Freq, number> = { monthly: 1, quarterly: 3, semiannual: 6, yearly: 12 };
const ORDER = ["Streaming", "Apps & software", "Memberships"];

// Every subscription in one place, grouped by line, with what it costs per month and when it renews next.
// Each one is a bill, so it shows on the Bills calendar and the monthly budget is their total.
export default function Subscriptions() {
  const store = useStoreNames();
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const cats = useQuery<Category[]>("cats", (sb) => sb.from("pf_categories").select("*").is("archived_at", null).order("name"));
  const bills = useQuery<Bill[]>("bills", (sb) => sb.from("pf_bills").select("*").is("archived_at", null).order("day_due"));
  const sugg = useQuery<Suggestion[]>("sub_suggestions", (sb) => sb.from("pf_v_subscription_suggestions").select("*").order("last_date", { ascending: false }));
  const [edit, setEdit] = useState<Draft | null>(null);

  const fund = funds.data?.find((f) => f.slug === "subs");
  const lines = (cats.data ?? []).filter((c) => c.fund_id === fund?.id).sort((a, b) => (ORDER.indexOf(a.name) + 1 || 99) - (ORDER.indexOf(b.name) + 1 || 99));
  const all = (bills.data ?? []).filter((b) => fund && b.fund_id === fund.id);
  const mine = all.filter((b) => !b.paused_at);
  const off = all.filter((b) => b.paused_at);
  const today = todayIso();
  const total = mine.reduce((s, b) => s + monthlyShare(b), 0);
  const reload = () => { bills.reload(); sugg.reload(); funds.reload(); };

  async function save(d: Draft) {
    if (!fund) return;
    if (!d.name?.trim() || !d.amount_cents) return toast("Give it a name and an amount");
    const freq = d.frequency ?? "monthly";
    const next = d.next ?? today;
    const row = { name: d.name.trim(), payee_key: d.payee_key ?? null, amount_cents: d.amount_cents, frequency: freq,
      month_due: freq === "monthly" ? null : +next.slice(5, 7), day_due: +next.slice(8, 10),
      fund_id: fund.id, category_id: d.category_id ?? lines[0]?.id ?? null, autopay: d.autopay ?? true };
    const sb = supabase();
    const { error } = d.id ? await sb.from("pf_bills").update(row).eq("id", d.id) : await sb.from("pf_bills").insert(row);
    if (error) return toast(error.message);
    toast(d.id ? "Saved" : `Added ${row.name}`); setEdit(null); reload();
  }
  async function remove(d: Draft) {
    if (!d.id || !window.confirm(`Remove ${d.name}? Do this once it's cancelled.`)) return;
    const { error } = await supabase().from("pf_bills").update({ archived_at: new Date().toISOString() }).eq("id", d.id);
    if (error) return toast(error.message);
    setEdit(null); reload();
  }
  async function setPaused(d: Draft, paused: boolean) {
    if (!d.id) return;
    const { error } = await supabase().from("pf_bills").update({ paused_at: paused ? new Date().toISOString() : null }).eq("id", d.id);
    if (error) return toast(error.message);
    toast(paused ? `${d.name} is off. It no longer counts toward the budget.` : `${d.name} is back on`); setEdit(null); reload();
  }
  async function skip(s: Suggestion) {
    const { error } = await supabase().from("pf_sub_skips").insert({ payee_key: s.payee_key });
    if (error) return toast(error.message);
    sugg.reload();
  }
  // The suggested renew date: a step after the last charge, moved forward to today or later.
  const fromSuggestion = (s: Suggestion): Draft => {
    const b = { frequency: s.frequency, month_due: s.month_due, day_due: s.day_due } as Bill;
    const after = nextDue(b, addDays(s.last_date, 1));
    return { name: store.name({ payee_key: s.payee_key, description: s.description }), payee_key: s.payee_key, amount_cents: s.cents,
      frequency: s.frequency, category_id: s.category_id, autopay: true, next: after < today ? nextDue(b, today) : after };
  };

  return (
    <>
      <div className="page-head">
        <div><h1>🔄 Subscriptions</h1><p className="muted">{money(total)} a month set aside · {mine.length} {mine.length === 1 ? "subscription" : "subscriptions"}</p></div>
        <div className="btn-row">
          <Link className="btn ghost sm" href="/budget/bills/">📅 Bills</Link>
          <button className="btn pri sm" disabled={!fund} onClick={() => setEdit({ frequency: "monthly", autopay: true, category_id: lines[0]?.id, next: today })}>+ Subscription</button>
        </div>
      </div>
      <p className="small muted" style={{ marginTop: -6 }}>Yearly ones count as a monthly share, so a $120 membership sets aside $10 a month and the month it renews is already covered. Utilities, phone, internet and insurance stay in their own funds.</p>

      {lines.map((c) => {
        const list = mine.filter((b) => b.category_id === c.id).map((b) => ({ b, date: nextDue(b, today) })).sort((a, b) => a.date.localeCompare(b.date));
        return (
          <div key={c.id} className="card row-list">
            <div style={{ display: "flex", padding: "10px 14px 4px", gap: 8 }}><b style={{ flex: 1 }}>{c.name}</b>{list.length > 0 && <span className="small muted num">{money(list.reduce((s, x) => s + monthlyShare(x.b), 0))} a month</span>}</div>
            {list.map(({ b, date }) => {
              const days = Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
              return (
                <button key={b.id} className="li linklike" style={{ width: "100%" }} onClick={() => setEdit({ ...b, next: date })}>
                  <div className="grow">
                    <div className="t">{b.name}</div>
                    <div className="sub">{FREQ[b.frequency]} · {days === 0 ? "renews today" : days <= 14 ? `renews in ${days} ${days === 1 ? "day" : "days"}` : `renews ${shortDate(date)}`}{b.frequency !== "monthly" ? ` · ${money(monthlyShare(b))} a month` : ""}</div>
                  </div>
                  <span className="num" style={{ fontWeight: 700, color: days <= 14 && b.frequency !== "monthly" ? "var(--amb)" : undefined }}>{money(b.amount_cents)}</span>
                </button>
              );
            })}
            {!list.length && <div className="small muted" style={{ padding: "0 14px 12px" }}>Nothing here yet.</div>}
          </div>
        );
      })}

      {off.length > 0 && (
        <div className="card row-list">
          <div style={{ padding: "10px 14px 4px" }}><b>Turned off for now</b><div className="small muted">Not counted in the monthly amount. Turn one back on when you start it again.</div></div>
          {off.map((b) => (
            <div key={b.id} className="li" style={{ opacity: 0.8 }}>
              <div className="grow"><div className="t">{b.name}</div><div className="sub">{money(b.amount_cents)} · {FREQ[b.frequency].toLowerCase()}</div></div>
              <button className="btn sm" onClick={() => setPaused(b, false)}>Turn on</button>
            </div>
          ))}
        </div>
      )}

      {!!sugg.data?.length && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 10 }}>
          <b>Found in your purchases</b>
          <div className="small muted">These were sorted as subscriptions but aren&apos;t listed yet. Add the ones you still pay for, and skip one-time purchases.</div>
          {sugg.data.map((s) => (
            <div key={s.payee_key} style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div className="grow" style={{ minWidth: 0 }}>
                <b>{store.name({ payee_key: s.payee_key, description: s.description })}</b>
                <div className="small muted">{money(s.cents)} · {s.frequency === "monthly" ? "looks monthly" : s.charges > 1 ? "looks yearly" : "charged once"} · last {shortDate(s.last_date)}{lines.find((c) => c.id === s.category_id) ? ` · ${lines.find((c) => c.id === s.category_id)!.name}` : ""}</div>
              </div>
              <button className="btn ghost sm" onClick={() => skip(s)}>Skip</button>
              <button className="btn sm" onClick={() => setEdit(fromSuggestion(s))}>Add</button>
            </div>
          ))}
        </div>
      )}

      {edit && (
        <div className="scrim center" onClick={() => setEdit(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <header><h2>{edit.id ? edit.name : "New subscription"}</h2><button className="btn ghost sm" onClick={() => setEdit(null)}>Close</button></header>
            <div className="body">
              <label className="small">Name<input className="input" value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Netflix" /></label>
              <div style={{ display: "flex", gap: 8 }}>
                <label className="small" style={{ flex: 1 }}>Amount<input className="input num" inputMode="decimal" defaultValue={edit.amount_cents ? (edit.amount_cents / 100).toFixed(2) : ""} placeholder="$0.00"
                  onChange={(e) => setEdit({ ...edit, amount_cents: Math.round(parseFloat(e.target.value.replace(/[$,]/g, "") || "0") * 100) })} /></label>
                <label className="small" style={{ flex: 1 }}>How often<select className="input" value={edit.frequency ?? "monthly"} onChange={(e) => setEdit({ ...edit, frequency: e.target.value as Freq })}>
                  {(Object.keys(FREQ) as Freq[]).map((f) => <option key={f} value={f}>{FREQ[f]}</option>)}</select></label>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <label className="small" style={{ flex: 1 }}>Next renews<input className="input" type="date" value={edit.next ?? today} onChange={(e) => e.target.value && setEdit({ ...edit, next: e.target.value })} /></label>
                <label className="small" style={{ flex: 1 }}>Kind<select className="input" value={edit.category_id ?? ""} onChange={(e) => setEdit({ ...edit, category_id: e.target.value })}>
                  {lines.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              </div>
              {edit.frequency && edit.frequency !== "monthly" && !!edit.amount_cents && (
                <div className="small muted">Sets aside {money(Math.round(edit.amount_cents / STEP[edit.frequency]))} a month for it.</div>
              )}
              <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={edit.autopay ?? true} onChange={(e) => setEdit({ ...edit, autopay: e.target.checked })} /> Renews on its own</label>
            </div>
            <footer>{edit.id && <button className="btn" style={{ marginRight: "auto" }} onClick={() => remove(edit)}>Cancelled</button>}{edit.id && <button className="btn" onClick={() => setPaused(edit, !edit.paused_at)}>{edit.paused_at ? "Turn on" : "Turn off for now"}</button>}<button className="btn pri" onClick={() => save(edit)}>Save</button></footer>
          </div>
        </div>
      )}
    </>
  );
}

function addDays(iso: string, n: number) { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString("en-CA"); }
