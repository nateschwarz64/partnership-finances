"use client";
import { useMemo } from "react";
import { supabase } from "@/lib/supabase";
import { toast, useQuery } from "@/lib/data";
import { payee } from "@/lib/format";

type Named = { payee_key: string; description: string; memo?: string | null };

// Store names: your own rename if you made one, otherwise the cleaned-up bank wording.
export function useStoreNames() {
  const q = useQuery<{ payee_key: string; name: string }[]>("store_names", (sb) => sb.from("pf_store_names").select("payee_key,name"));
  const map = useMemo(() => new Map((q.data ?? []).map((r) => [r.payee_key, r.name])), [q.data]);
  const name = (t: Named) => (t.payee_key && map.get(t.payee_key)) || payee(t.description, t.memo);
  async function rename(t: Named) {
    if (!t.payee_key) return toast("This line has no store to rename");
    const next = window.prompt("What should this store be called? (applies to all its lines)", name(t))?.trim();
    if (next === undefined || next === name(t)) return;
    const sb = supabase();
    const { error } = next
      ? await sb.from("pf_store_names").upsert({ payee_key: t.payee_key, name: next, updated_at: new Date().toISOString() })
      : await sb.from("pf_store_names").delete().eq("payee_key", t.payee_key);
    if (error) return toast(error.message);
    q.set(next ? [...(q.data ?? []).filter((r) => r.payee_key !== t.payee_key), { payee_key: t.payee_key, name: next }] : (q.data ?? []).filter((r) => r.payee_key !== t.payee_key));
    toast(next ? `Renamed to ${next}` : "Back to the bank's name");
  }
  return { name, rename };
}
