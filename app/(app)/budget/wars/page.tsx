"use client";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import { money, monthKey } from "@/lib/format";
import { useStoreNames } from "@/lib/stores";

type War = { id: string; name: string; sort: number };
type Contender = { id: string; war_id: string; label: string; match: string };
type Line = { payee_key: string; description: string; memo: string | null; amount_cents: number };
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
  const from = period === "month" ? monthKey() : period === "year" ? `${new Date().getFullYear()}-01-01` : "2000-01-01";
  // Bank lines as they came in (a split Costco run is still one visit).
  const lines = useQuery<Line[]>(`war_lines:${from}`, (sb) => sb.from("pf_transactions").select("payee_key,description,memo,amount_cents")
    .is("split_of", null).neq("status", "review").lt("amount_cents", 0).gte("tx_date", from).limit(10000));

  const stats = useMemo(() => {
    const m = new Map<string, { visits: number; cents: number }>();
    for (const c of cons.data ?? []) {
      const s = { visits: 0, cents: 0 };
      for (const l of lines.data ?? []) if (l.payee_key.includes(c.match)) { s.visits++; s.cents -= l.amount_cents; }
      m.set(c.id, s);
    }
    return m;
  }, [cons.data, lines.data]);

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
          const list = (cons.data ?? []).filter((c) => c.war_id === w.id)
            .map((c) => ({ c, s: stats.get(c.id) ?? { visits: 0, cents: 0 } }))
            .sort((a, b) => (by === "visits" ? b.s.visits - a.s.visits : b.s.cents - a.s.cents));
          const val = (s: { visits: number; cents: number }) => (by === "visits" ? s.visits : s.cents);
          const max = Math.max(1, ...list.map((x) => val(x.s)));
          const leader = list[0] && val(list[0].s) > 0 && (list.length < 2 || val(list[0].s) > val(list[1].s)) ? list[0].c.label : null;
          return (
            <div key={w.id} className="card" style={{ padding: 14, display: "grid", gap: 8, alignContent: "start" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h3 style={{ flex: 1 }}>{w.name}</h3>
                {leader && <span className="small" style={{ fontWeight: 700 }}>👑 {leader}</span>}
                <button className="btn ghost sm" onClick={() => setEditing(editing === w.id ? null : w.id)}>{editing === w.id ? "Done" : "Edit"}</button>
              </div>
              {list.map(({ c, s }, i) => (
                <div key={c.id} style={{ display: "grid", gridTemplateColumns: "34% 1fr auto", gap: 8, alignItems: "center" }} title={`${s.visits} visits · ${money(s.cents)}`}>
                  <b className="small" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.label}</b>
                  <div style={{ background: "var(--gry-s)", borderRadius: 6, height: 22 }}>
                    <div style={{ width: `${Math.max(val(s) ? 6 : 0, (val(s) / max) * 100)}%`, background: COLORS[i % COLORS.length], height: "100%", borderRadius: 6, color: "var(--on-pastel)", fontSize: 12, fontWeight: 700, padding: "2px 6px", whiteSpace: "nowrap" }}>{val(s) ? (by === "visits" ? s.visits : money(s.cents, true)) : ""}</div>
                  </div>
                  {editing === w.id
                    ? <button className="btn ghost sm" aria-label={`Remove ${c.label}`} onClick={() => removeContender(c.id)}>✕</button>
                    : <span className="small muted num">{by === "visits" ? money(s.cents, true) : `${s.visits}×`}</span>}
                </div>
              ))}
              {!list.length && <div className="small muted">No contenders yet. Tap Edit to add stores.</div>}
              {editing === w.id && (
                <div style={{ display: "grid", gap: 6 }}>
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
