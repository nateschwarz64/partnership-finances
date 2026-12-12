"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import { addMonths, money, monthKey } from "@/lib/format";
import { explain, parsePaste, peakFact, rateFor, split, UTIL_COLORS, type UBill, type URate, type Utility } from "@/lib/utilities";

const short = (m: string) => new Date(`${m}T12:00:00`).toLocaleDateString("en-US", { month: "short", year: "2-digit" });
const long = (m: string) => new Date(`${m}T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
const num = (v: string) => { const n = parseFloat(v.replace(/[$,\s]/g, "")); return Number.isFinite(n) ? n : null; };

// Each utility month by month, and whether a change came from prices or from using more.
export default function Utilities() {
  const utils = useQuery<Utility[]>("utilities", (sb) => sb.from("pf_utilities").select("*").is("archived_at", null).order("sort"));
  const bills = useQuery<UBill[]>("utility_bills", (sb) => sb.from("pf_utility_bills").select("*").order("month"));
  const rates = useQuery<URate[]>("utility_rates", (sb) => sb.from("pf_utility_rates").select("*").order("effective_from"));
  const [editing, setEditing] = useState<string | null>(null);
  const [showRates, setShowRates] = useState(false);
  const [pasting, setPasting] = useState(false);

  const U = utils.data ?? [], B = bills.data ?? [], R = rates.data ?? [];
  const color = (id: string) => UTIL_COLORS[Math.max(0, U.findIndex((u) => u.id === id)) % UTIL_COLORS.length];
  const months = useMemo(() => [...new Set(B.map((b) => b.month))].sort(), [B]);
  const get = (uid: string, m: string) => B.find((b) => b.utility_id === uid && b.month === m);
  const totalOf = (m: string) => B.filter((b) => b.month === m).reduce((s, b) => s + b.amount_cents, 0);
  const latest = months[months.length - 1];

  const facts = useMemo(() => {
    if (!latest) return [];
    const out: string[] = [];
    const prevM = addMonths(latest, -1), yearM = addMonths(latest, -12);
    for (const u of U) {
      const cur = get(u.id, latest);
      if (!cur) continue;
      const prev = get(u.id, prevM), year = get(u.id, yearM);
      if (prev) out.push(explain(u, prev, cur, R, "last month"));
      if (year) out.push(explain(u, year, cur, R, `${long(yearM).split(" ")[0]} last year`));
      if (/electric/i.test(u.name)) { const p = peakFact(cur, rateFor(R, u.id, latest)); if (p) out.push(p); }
    }
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [B, U, R, latest]);

  const shown = months.slice(-24);
  const max = Math.max(1, ...shown.map(totalOf));
  const avg12 = months.slice(-12);

  return (
    <>
      <div className="page-head">
        <div><h1>💡 Utilities</h1><p className="muted">{latest ? `Last bill: ${long(latest)} · ${money(totalOf(latest))}` : "Log a bill to get started"}</p></div>
        <div className="btn-row">
          <button className="btn pri" onClick={() => setEditing(monthKey())}>Log a bill</button>
          <button className="btn" onClick={() => setShowRates(!showRates)}>Prices</button>
        </div>
      </div>

      {facts.length > 0 && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 6 }}>
          <b>{long(latest)}</b>
          {facts.map((f, i) => <div key={i} className="small">{f}</div>)}
        </div>
      )}

      {shown.length > 0 && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }} className="small">
            {U.map((u) => <span key={u.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: color(u.id), display: "inline-block" }} />{u.name}</span>)}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${shown.length}, 1fr)`, gap: 3, alignItems: "end", height: 160, borderBottom: "1px solid var(--line)" }}>
            {shown.map((m) => (
              <button key={m} className="linklike" title={`${long(m)}: ${money(totalOf(m))}`} onClick={() => setEditing(m)}
                style={{ display: "flex", flexDirection: "column-reverse", height: `${(totalOf(m) / max) * 100}%`, gap: 1, borderRadius: "4px 4px 0 0", overflow: "hidden" }}>
                {U.map((u) => { const b = get(u.id, m); return b ? <span key={u.id} title={`${u.name} ${long(m)}: ${money(b.amount_cents)}`} style={{ flex: b.amount_cents, background: color(u.id) }} /> : null; })}
              </button>
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${shown.length}, 1fr)`, gap: 3 }} className="small muted">
            {shown.map((m, i) => <span key={m} style={{ textAlign: "center", fontSize: 10 }}>{i % 3 === 0 ? short(m) : ""}</span>)}
          </div>
          {avg12.length >= 3 && <div className="small muted">Average over the last {avg12.length} months: {money(avg12.reduce((s, m) => s + totalOf(m), 0) / avg12.length)} a month.</div>}
        </div>
      )}

      {months.length > 0 && (
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          <table className="ov-table" style={{ width: "100%" }}>
            <thead><tr><th style={{ textAlign: "left", padding: 8 }}>Month</th>{U.map((u) => <th key={u.id} className="r" style={{ padding: 8 }}>{u.icon} {u.name}</th>)}<th className="r" style={{ padding: 8 }}>Total</th></tr></thead>
            <tbody>
              {[...months].reverse().map((m) => (
                <tr key={m} onClick={() => setEditing(m)} style={{ cursor: "pointer" }}>
                  <td style={{ padding: 8 }}>{short(m)}</td>
                  {U.map((u) => { const b = get(u.id, m); const r = b ? split(b, rateFor(R, u.id, m)).perUnit : null; return (
                    <td key={u.id} className="num r" style={{ padding: 8 }}>{b ? money(b.amount_cents) : <span className="muted">-</span>}
                      {b?.usage ? <div className="small muted">{b.usage.toLocaleString()} {u.unit}{r ? ` · ${r < 1 ? `${(r * 100).toFixed(1)}¢` : money(r * 100)}` : ""}</div> : null}</td>); })}
                  <td className="num r" style={{ padding: 8, fontWeight: 700 }}>{money(totalOf(m))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showRates && <Rates utils={U} rates={R} onSaved={() => rates.reload()} />}

      {!months.length && !pasting && (
        <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
          <b>Have past bills in a spreadsheet?</b>
          <div className="small muted">Copy the rows (with the header row: Month, Electric, Gas, Water, Wastewater, Peak Charges) and paste them here. It stays between your browser and your own database.</div>
          <button className="btn" style={{ justifySelf: "start" }} onClick={() => setPasting(true)}>Paste from a spreadsheet</button>
        </div>
      )}
      {pasting && <PasteImport utils={U} onDone={() => { setPasting(false); bills.reload(); }} />}

      {editing && <BillForm month={editing} utils={U} bills={B} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); bills.reload(); }} />}

      <div className="btn-row"><Link className="btn ghost" href="/budget/bills/">📅 Bills</Link><Link className="btn ghost" href="/budget/">Back to the budget</Link></div>
    </>
  );
}

function BillForm({ month, utils, bills, onClose, onSaved }: { month: string; utils: Utility[]; bills: UBill[]; onClose: () => void; onSaved: () => void }) {
  const [m, setM] = useState(month.slice(0, 7));
  const existing = (uid: string) => bills.find((b) => b.utility_id === uid && b.month === `${m}-01`);
  const [vals, setVals] = useState<Record<string, Record<string, string>>>({});
  const v = (uid: string, k: keyof UBill) => vals[`${m}|${uid}`]?.[k] ?? (() => { const b = existing(uid); const x = b?.[k]; return x === null || x === undefined ? "" : k.endsWith("cents") ? (Number(x) / 100).toFixed(2) : String(x); })();
  const set = (uid: string, k: string, val: string) => setVals((s) => ({ ...s, [`${m}|${uid}`]: { ...s[`${m}|${uid}`], [k]: val } }));
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const sb = supabase();
    for (const u of utils) {
      const amt = num(v(u.id, "amount_cents"));
      const b = existing(u.id);
      if (amt === null) { if (b && vals[`${m}|${u.id}`]?.amount_cents === "") await sb.from("pf_utility_bills").delete().eq("id", b.id); continue; }
      const peak = num(v(u.id, "peak_cents"));
      const row = { utility_id: u.id, month: `${m}-01`, amount_cents: Math.round(amt * 100), usage: num(v(u.id, "usage")), on_peak_usage: num(v(u.id, "on_peak_usage")), peak_cents: peak === null ? null : Math.round(peak * 100) };
      const { error } = await sb.from("pf_utility_bills").upsert(row, { onConflict: "utility_id,month" });
      if (error) { toast(error.message); setBusy(false); return; }
    }
    toast("Saved");
    onSaved();
  }

  return (
    <div className="scrim center" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><h2>Utility bill</h2><button className="btn ghost sm" onClick={onClose}>Close</button></header>
        <div className="body" style={{ display: "grid", gap: 12 }}>
          <label className="field"><span>Month</span><input className="input" type="month" value={m} onChange={(e) => setM(e.target.value)} /></label>
          {utils.map((u) => (
            <div key={u.id} style={{ display: "grid", gap: 6, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
              <b>{u.icon} {u.name}</b>
              <div className="form-2">
                <label className="field"><span>Amount</span><input className="input num" inputMode="decimal" placeholder="$0.00" value={v(u.id, "amount_cents")} onChange={(e) => set(u.id, "amount_cents", e.target.value)} /></label>
                {u.unit && <label className="field"><span>Used ({u.unit}, optional)</span><input className="input num" inputMode="decimal" value={v(u.id, "usage")} onChange={(e) => set(u.id, "usage", e.target.value)} /></label>}
                {/electric/i.test(u.name) && <>
                  <label className="field"><span>On-peak kWh (optional)</span><input className="input num" inputMode="decimal" value={v(u.id, "on_peak_usage")} onChange={(e) => set(u.id, "on_peak_usage", e.target.value)} /></label>
                  <label className="field"><span>On-peak charges (optional)</span><input className="input num" inputMode="decimal" placeholder="$0.00" value={v(u.id, "peak_cents")} onChange={(e) => set(u.id, "peak_cents", e.target.value)} /></label>
                </>}
              </div>
            </div>
          ))}
          <div className="small muted">Usage is on the bill next to each charge. With it, the app can tell a price change from using more.</div>
        </div>
        <footer><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></footer>
      </div>
    </div>
  );
}

function Rates({ utils, rates, onSaved }: { utils: Utility[]; rates: URate[]; onSaved: () => void }) {
  const [adding, setAdding] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  async function add(u: Utility) {
    const row = { utility_id: u.id, effective_from: form.from, daily_fee: num(form.daily ?? "") ?? 0, per_unit: num(form.per ?? ""), on_peak: num(form.on ?? ""), off_peak: num(form.off ?? ""), note: form.note || null };
    if (!row.effective_from) return toast("Pick the date the new prices start");
    const { error } = await supabase().from("pf_utility_rates").upsert(row, { onConflict: "utility_id,effective_from" });
    if (error) return toast(error.message);
    setAdding(null); setForm({}); onSaved(); toast("New prices saved");
  }
  return (
    <div className="card" style={{ padding: 14, display: "grid", gap: 12 }}>
      <b>Prices from the rate sheet</b>
      <div className="small muted">From Colorado Springs Utilities&apos; residential rate sheet (inside city). When they change, add the new prices with the date they start; older bills keep the old ones.</div>
      {utils.map((u) => {
        const r = rateFor(rates, u.id, "9999-12-01");
        return (
          <div key={u.id} style={{ display: "grid", gap: 4, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
            <b>{u.icon} {u.name}</b>
            {r ? <div className="small">Since {long(r.effective_from)}: ${r.daily_fee.toFixed(4)} a day
              {r.per_unit !== null ? ` + $${r.per_unit.toFixed(4)} per ${u.unit ?? "unit"}` : ""}
              {r.on_peak !== null ? ` · on-peak $${r.on_peak.toFixed(4)}/kWh, other times $${(r.off_peak ?? 0).toFixed(4)}/kWh` : ""}
              {r.note && <div className="muted">{r.note}</div>}</div> : <div className="small muted">No prices yet.</div>}
            {adding === u.id ? (
              <div className="form-2">
                <label className="field"><span>Starts</span><input className="input" type="date" onChange={(e) => setForm({ ...form, from: e.target.value })} /></label>
                <label className="field"><span>Per day ($)</span><input className="input num" inputMode="decimal" onChange={(e) => setForm({ ...form, daily: e.target.value })} /></label>
                {/electric/i.test(u.name) ? <>
                  <label className="field"><span>On-peak per kWh ($)</span><input className="input num" inputMode="decimal" onChange={(e) => setForm({ ...form, on: e.target.value })} /></label>
                  <label className="field"><span>Other times per kWh ($)</span><input className="input num" inputMode="decimal" onChange={(e) => setForm({ ...form, off: e.target.value })} /></label>
                </> : <label className="field"><span>Per {u.unit ?? "unit"} ($)</span><input className="input num" inputMode="decimal" onChange={(e) => setForm({ ...form, per: e.target.value })} /></label>}
                <label className="field"><span>Note</span><input className="input" onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
                <div className="btn-row"><button className="btn pri sm" onClick={() => add(u)}>Save</button><button className="btn ghost sm" onClick={() => setAdding(null)}>Cancel</button></div>
              </div>
            ) : <button className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => { setAdding(u.id); setForm({}); }}>New prices</button>}
          </div>
        );
      })}
    </div>
  );
}

function PasteImport({ utils, onDone }: { utils: Utility[]; onDone: () => void }) {
  const [text, setText] = useState("");
  const parsed = useMemo(() => parsePaste(text, utils), [text, utils]);
  const months = [...new Set(parsed.rows.map((r) => r.month))].sort();
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    const { error } = await supabase().from("pf_utility_bills").upsert(parsed.rows, { onConflict: "utility_id,month" });
    setBusy(false);
    if (error) return toast(error.message);
    toast(`Added ${months.length} months`);
    onDone();
  }
  return (
    <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
      <b>Paste from a spreadsheet</b>
      <textarea className="input" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Month\tElectric\tGas\tWater\tWastewater\tPeak Charges\n9/30/2025\t…"} style={{ fontFamily: "monospace", fontSize: 13 }} />
      {text && <div className="small">{months.length ? `Found ${months.length} months (${short(months[0])} to ${short(months[months.length - 1])}) for ${parsed.cols.join(", ")}.` : "Couldn't find a Month column and utility columns. Include the header row."}</div>}
      <div className="btn-row"><button className="btn pri" disabled={!months.length || busy} onClick={go}>{busy ? "Adding…" : "Add them"}</button><button className="btn ghost" onClick={onDone}>Cancel</button></div>
    </div>
  );
}
