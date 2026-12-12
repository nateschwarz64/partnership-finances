"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import type { Account } from "@/lib/types";

// Last 4 digits let alert emails ("card ending in 1234") land in the right account.
export default function Accounts() {
  const accts = useQuery<Account[]>("accounts", (sb) => sb.from("pf_accounts").select("*").is("archived_at", null).order("sort"));
  const [edit, setEdit] = useState<Record<string, Partial<Account>>>({});
  const val = (a: Account, k: "name" | "last4") => (edit[a.id]?.[k] ?? a[k] ?? "") as string;

  async function save(a: Account) {
    const patch = edit[a.id];
    if (!patch) return;
    if (patch.last4 && !/^\d{4}$/.test(patch.last4)) return toast("Use exactly 4 digits");
    const { error } = await supabase().from("pf_accounts").update({ ...patch, last4: patch.last4 === "" ? null : patch.last4 }).eq("id", a.id);
    if (error) return toast(error.message);
    toast("Saved"); setEdit((e) => { const n = { ...e }; delete n[a.id]; return n; }); accts.reload();
  }

  return (
    <div className="card" style={{ maxWidth: 560, display: "grid", gap: 12, padding: 18 }}>
      <h1>Bank accounts</h1>
      <p className="small muted">Add the last 4 digits of each card or account, as they appear in alert emails.</p>
      {(accts.data ?? []).map((a) => (
        <div key={a.id} className="btn-row" style={{ alignItems: "flex-end" }}>
          <label className="field" style={{ flex: 1 }}><span>Name</span><input className="input" value={val(a, "name")} onChange={(e) => setEdit({ ...edit, [a.id]: { ...edit[a.id], name: e.target.value } })} /></label>
          <label className="field" style={{ width: 90 }}><span>Last 4</span><input className="input num" inputMode="numeric" maxLength={4} value={val(a, "last4")} onChange={(e) => setEdit({ ...edit, [a.id]: { ...edit[a.id], last4: e.target.value.replace(/\D/g, "") } })} /></label>
          <button className="btn sm" disabled={!edit[a.id]} onClick={() => save(a)}>Save</button>
        </div>
      ))}
    </div>
  );
}
