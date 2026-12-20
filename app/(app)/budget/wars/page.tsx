"use client";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import { money, monthKey } from "@/lib/format";
import { useStoreNames } from "@/lib/stores";
import type { Category, Fund } from "@/lib/types";

type War = { id: string; name: string; sort: number; category_id: string | null; fund_id: string | null };
type Contender = { id: string; war_id: string; label: string; match: string };
type Line = { payee_key: string; description: string; memo: string | null; amount_cents: number; category_id: string | null; fund_id: string | null; split_of: string | null };
type Stat = { visits: number; cents: number };
// One bar: a store you added by hand, or one that joined because you sorted it into the war's fund or category.
type Row = { id: string; label: string; s: Stat; manual: boolean };
type Period = "month" | "year" | "all";

const COLORS = ["var(--euc)", "var(--lav)", "var(--blush)", "var(--butter)"];

// Friendly head-to-heads between stores: who got more visits (or money) this month / year.
export default function Wars() {
  const [period, setPeriod] = useState<Period>("year");
  const [by, setBy] = useState<"visits" | "money">("visits");
  const store = useStoreNames();
  const [editing, setEditing] = useState<string | null>(null);
  const wars = useQuery<War[]>("wars", (sb) => sb.from("pf_wars").select("*").order("sort").order("created_at"));
  const cons = useQuery<Contender[]>("war_contenders", (sb) => sb.from("pf_war_contenders").select("*").order("created_at"));
  const funds = useQuery<Fund[]>("funds", (sb) => sb.from("pf_funds").select("*").is("archived_at", null).order("sort"));
  const cats = useQuery<Category[]>("cats", (sb) => sb.from("pf_categories").select("*").is("archived_at", null).order("name"));
  const from = period === "month" ? monthKey() : period === "year" ? `${new Date().getFullYear()}-01-01` : "2000-01-01";
  // Bank lines plus the parts of split purchases: a war that follows a budget counts the part sorted there;
  // a war without one counts a split Costco run as one visit.
  const lines = useQuery<Line[]>(`war_lines:${from}`, (sb) => sb.from("pf_transactions").select("payee_key,description,memo,amount_cents,category_id,fund_id,split_of")
    .neq("status", "review").lt("amount_cents", 0).gte("tx_date", from).limit(10000));

  // Each war's bars. A war that follows a fund or category only counts purchases sorted there, and every
  // store sorted there joins on its own (folded into a hand-added store when the names match).
  // A war without one counts every visit to the stores you added.
  const rows = useMemo(() => {
    const out = new Map<string, Row[]>();
    for (const w of wars.data ?? []) {
      const mine = (cons.data ?? []).filter((c) => c.war_id === w.id);
      const list: Row[] = mine.map((c) => ({ id: c.id, label: c.label, s: { visits: 0, cents: 0 }, manual: true }));
      const auto = new Map<string, Row>();
      const follows = !!(w.category_id || w.fund_id);
      for (const l of lines.data ?? []) {
        if (follows ? !(w.category_id ? l.category_id === w.category_id : l.fund_id === w.fund_id) : l.split_of) continue;
        const i = mine.findIndex((c) => l.payee_key.includes(c.match));
        let r: Row | undefined = i >= 0 ? list[i] : undefined;
        if (!r && follows) {
          const label = store.name(l) || "Other";
          r = auto.get(label.toLowerCase());
          if (!r) { r = { id: `auto:${label.toLowerCase()}`, label, s: { visits: 0, cents: 0 }, manual: false }; auto.set(label.toLowerCase(), r); }
        }
        if (r) { r.s.visits++; r.s.cents -= l.amount_cents; }
      }
      out.set(w.id, [...list, ...auto.values()]);
    }
    return out;
  }, [wars.data, cons.data, lines.data, store.name]);
  const catLabel = (w: War) => {
    if (w.fund_id) return (funds.data ?? []).find((x) => x.id === w.fund_id)?.name ?? null;
    const c = (cats.data ?? []).find((x) => x.id === w.category_id);
    if (!c) return null;
    const f = (funds.data ?? []).find((x) => x.id === c.fund_id);
    return f && f.name !== c.name ? `${f.name} › ${c.name}` : c.name;
  };

  // Stores to pick from, most visited first.
  const stores = useMemo(() => {
    const m = new Map<string, { name: string; n: number }>();
    for (const l of lines.data ?? []) { if (!l.payee_key) continue; const e = m.get(l.payee_key) ?? { name: store.name(l), n: 0 }; e.n++; m.set(l.payee_key, e); }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 300);
  }, [lines.data, store.name]);

  async function addContender(war: string, key: string, label: string) {
    const { data, error } = await supabase().from("pf_war_contenders").insert({ war_id: war, match: key.toLowerCase().trim(), label: label.trim() }).select().single();
    if (error) return toast(error.message);
    cons.set([...(cons.data ?? []), data as Contender]);
  }
  async function removeContender(id: string) {
    cons.set((cons.data ?? []).filter((c) => c.id !== id));
    const { error } = await supabase().from("pf_war_contenders").delete().eq("id", id);
    if (error) { toast(error.message); cons.reload(); }
  }
  async function addWar() {
    const name = window.prompt("Name the war (e.g. Pizza Wars)")?.trim();
    if (!name) return;
    const { data, error } = await supabase().from("pf_wars").insert({ name, sort: (wars.data?.length ?? 0) + 1 }).select().single();
    if (error) return toast(error.message);
    wars.set([...(wars.data ?? []), data as War]); setEditing((data as War).id);
  }
  // Picker value: "f:<fund id>" for a whole fund, "c:<category id>" for one category, "" for none.
  async function follow(w: War, v: string) {
    const patch = { fund_id: v.startsWith("f:") ? v.slice(2) : null, category_id: v.startsWith("c:") ? v.slice(2) : null };
    wars.set((wars.data ?? []).map((x) => (x.id === w.id ? { ...x, ...patch } : x)));
    const { error } = await supabase().from("pf_wars").update(patch).eq("id", w.id);
    if (error) { toast(error.message); wars.reload(); }
  }
  async function removeWar(w: War) {
    if (!window.confirm(`Delete ${w.name}?`)) return;
    wars.set((wars.data ?? []).filter((x) => x.id !== w.id));
    const { error } = await supabase().from("pf_wars").delete().eq("id", w.id);
    if (error) { toast(error.message); wars.reload(); }
  }

  return (
    <>
      <div className="page-head">
        <div><h1>⚔️ Wars</h1><p className="muted">Which store is winning?</p></div>
        <button className="btn" onClick={addWar}>+ New war</button>
      </div>
      <div className="btn-row" style={{ flexWrap: "wrap", marginBottom: 12 }}>
        {(["month", "year", "all"] as Period[]).map((p) => <button key={p} className={`btn sm ${period === p ? "pri" : ""}`} onClick={() => setPeriod(p)}>{{ month: "This month", year: "This year", all: "All time" }[p]}</button>)}
        <span style={{ width: 12 }} />
        <button className={`btn sm ${by === "visits" ? "pri" : ""}`} onClick={() => setBy("visits")}>Visits</button>
        <button className={`btn sm ${by === "money" ? "pri" : ""}`} onClick={() => setBy("money")}>Money</button>
      </div>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
        {(wars.data ?? []).map((w) => {
          const val = (s: Stat) => (by === "visits" ? s.visits : s.cents);
          const all = (rows.get(w.id) ?? []).filter((r) => r.manual || val(r.s) > 0).sort((a, b) => val(b.s) - val(a.s));
          // Keep each card short on a phone: the top 8, plus any store you added by hand.
          const list = editing === w.id ? all : all.filter((r, i) => i < 8 || r.manual);
          const more = all.length - list.length;
          const max = Math.max(1, ...list.map((x) => val(x.s)));
          const leader = list[0] && val(list[0].s) > 0 && (list.length < 2 || val(list[0].s) > val(list[1].s)) ? list[0].label : null;
          const follows = catLabel(w);
          return (
            <div key={w.id} className="card" style={{ padding: 14, display: "grid", gap: 8, alignContent: "start" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h3 style={{ flex: 1 }}>{w.name}</h3>
                {leader && <span className="small" style={{ fontWeight: 700 }}>👑 {leader}</span>}
                <button className="btn ghost sm" onClick={() => setEditing(editing === w.id ? null : w.id)}>{editing === w.id ? "Done" : "Edit"}</button>
              </div>
              {follows && <div className="small muted">Counts everything you sort as {follows}</div>}
              {list.map(({ id, label, s, manual }, i) => (
                <div key={id} style={{ display: "grid", gridTemplateColumns: "34% 1fr auto", gap: 8, alignItems: "center" }} title={`${s.visits} visits · ${money(s.cents)}`}>
                  <b className="small" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</b>
                  <div style={{ background: "var(--gry-s)", borderRadius: 6, height: 22 }}>
                    <div style={{ width: `${Math.max(val(s) ? 6 : 0, (val(s) / max) * 100)}%`, background: COLORS[i % COLORS.length], height: "100%", borderRadius: 6, color: "var(--on-pastel)", fontSize: 12, fontWeight: 700, padding: "2px 6px", whiteSpace: "nowrap" }}>{val(s) ? (by === "visits" ? s.visits : money(s.cents, true)) : ""}</div>
                  </div>
                  {editing === w.id && manual
                    ? <button className="btn ghost sm" aria-label={`Remove ${label}`} onClick={() => removeContender(id)}>✕</button>
                    : <span className="small muted num">{by === "visits" ? money(s.cents, true) : `${s.visits}×`}</span>}
                </div>
              ))}
              {more > 0 && <div className="small muted">+ {more} more {more === 1 ? "store" : "stores"}</div>}
              {!list.length && <div className="small muted">{follows ? "Nothing sorted here yet for this stretch." : "No contenders yet. Tap Edit to pick a category or add stores."}</div>}
              {editing === w.id && (
                <div style={{ display: "grid", gap: 6 }}>
                  <label className="small muted" htmlFor={`cat-${w.id}`}>Count everything sorted as…</label>
                  <select id={`cat-${w.id}`} className="input" value={w.fund_id ? `f:${w.fund_id}` : w.category_id ? `c:${w.category_id}` : ""} onChange={(e) => follow(w, e.target.value)}>
                    <option value="">Anything (every visit to the stores below)</option>
                    {(funds.data ?? []).filter((f) => f.kind === "spending").map((f) => {
                      const fc = (cats.data ?? []).filter((c) => c.fund_id === f.id);
                      return <optgroup key={f.id} label={f.name}><option value={`f:${f.id}`}>All of {f.name}</option>{fc.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}</optgroup>;
                    })}
                  </select>
                  <select className="input" value="" onChange={(e) => { const s = stores.find(([k]) => k === e.target.value); if (s) addContender(w.id, s[0], s[1].name); }}>
                    <option value="">+ Add a store you&apos;ve been to…</option>
                    {stores.map(([k, v]) => <option key={k} value={k}>{v.name} ({v.n})</option>)}
                  </select>
                  <button className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => removeWar(w)}>Delete this war</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
