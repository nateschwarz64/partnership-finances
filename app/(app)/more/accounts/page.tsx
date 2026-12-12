"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import type { Account } from "@/lib/types";

const KINDS = { checking: "Checking", savings: "Savings", card: "Credit card", investment: "Investment", loan: "Loan", other: "Other" };

// Last 4 digits let alert emails ("card ending in 1234") land in the right account.
export default function Accounts() {
  const accts = useQuery<Account[]>("accounts", (sb) => sb.from("pf_accounts").select("*").is("archived_at", null).order("sort"));
  const [edit, setEdit] = useState<Record<string, Partial<Account>>>({});
  const [bal, setBal] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState("checking");
  const val = (a: Account, k: "name" | "last4" | "kind") => (edit[a.id]?.[k] ?? a[k] ?? "") as string;

  async function save(a: Account) {
    const patch = edit[a.id];
    if (!patch) return;
    if (patch.last4 && !/^\d{4}$/.test(patch.last4)) return toast("Use exactly 4 digits");
    const { error } = await supabase().from("pf_accounts").update({ ...patch, ...(patch.last4 !== undefined ? { last4: patch.last4 || null } : {}) }).eq("id", a.id);
    if (error) return toast(error.message);
    toast("Saved"); setEdit((e) => { const n = { ...e }; delete n[a.id]; return n; }); accts.reload();
  }

  async function add() {
    if (!newName.trim()) return;
    const { error } = await supabase().from("pf_accounts").insert({ name: newName.trim(), kind: newKind, sort: (accts.data?.length ?? 0) + 1 });
    if (error) return toast(error.message.includes("duplicate") ? "There's already an account with that name" : error.message);
    setNewName(""); accts.reload();
  }
  // Removing hides the account; its past purchases stay in the budget.
  async function remove(a: Account) {
    if (!confirmRemove(a)) return;
    const { error } = await supabase().from("pf_accounts").update({ archived_at: new Date().toISOString(), name: `${a.name} (removed ${new Date().toISOString().slice(0, 10)})` }).eq("id", a.id);
    if (error) return toast(error.message);
    toast(`Removed ${a.name}`); accts.reload();
  }

  return (
    <div className="card" style={{ maxWidth: 560, display: "grid", gap: 12, padding: 18 }}>
      <h1>Bank accounts</h1>
      <p className="small muted">Add the last 4 digits of each card or account, as they appear in alert emails. For a card, the balance is what you owe.</p>
      {(accts.data ?? []).map((a) => (
        <div key={a.id} className="btn-row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="field" style={{ flex: 1 }}><span>Name</span><input className="input" value={val(a, "name")} onChange={(e) => setEdit({ ...edit, [a.id]: { ...edit[a.id], name: e.target.value } })} /></label>
          <label className="field" style={{ width: 130 }}><span>Type</span><select className="input" value={val(a, "kind")} onChange={(e) => setEdit({ ...edit, [a.id]: { ...edit[a.id], kind: e.target.value } })}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="field" style={{ width: 90 }}><span>Last 4</span><input className="input num" inputMode="numeric" maxLength={4} value={val(a, "last4")} onChange={(e) => setEdit({ ...edit, [a.id]: { ...edit[a.id], last4: e.target.value.replace(/\D/g, "") } })} /></label>
          <label className="field" style={{ width: 130 }}><span>Balance today</span><input className="input num" inputMode="decimal" placeholder={a.balance_cents === null ? "" : (a.balance_cents / 100).toFixed(2)} value={bal[a.id] ?? ""}
            onChange={(e) => { setBal({ ...bal, [a.id]: e.target.value }); const c = Math.round(Number(e.target.value.replace(/[$,\s]/g, "")) * 100); setEdit({ ...edit, [a.id]: { ...edit[a.id], balance_cents: isNaN(c) ? null : Math.abs(c), balance_on: new Date().toISOString().slice(0, 10) } }); }} /></label>
          <button className="btn sm" disabled={!edit[a.id]} onClick={() => save(a)}>Save</button>
          <button className="btn ghost sm" onClick={() => remove(a)}>Remove</button>
        </div>
      ))}
      <div className="btn-row" style={{ alignItems: "flex-end", flexWrap: "wrap", borderTop: "1px solid var(--line)", paddingTop: 12 }}>
        <label className="field" style={{ flex: 1 }}><span>New account</span><input className="input" value={newName} placeholder="e.g. Janessa Savings" onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} /></label>
        <label className="field" style={{ width: 130 }}><span>Type</span><select className="input" value={newKind} onChange={(e) => setNewKind(e.target.value)}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <button className="btn pri sm" onClick={add}>Add</button>
      </div>
    </div>
  );
}

function confirmRemove(a: Account) {
  return window.confirm(`Remove ${a.name}? Its past purchases stay in the budget.`);
}
