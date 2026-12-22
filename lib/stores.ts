"use client";
import { useMemo } from "react";
import { supabase } from "@/lib/supabase";
import { toast, toastError, useQuery } from "@/lib/data";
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
    if (error) return toastError(error);
    q.set(next ? [...(q.data ?? []).filter((r) => r.payee_key !== t.payee_key), { payee_key: t.payee_key, name: next }] : (q.data ?? []).filter((r) => r.payee_key !== t.payee_key));
    toast(next ? `Renamed to ${next}` : "Back to the bank's name");
  }
  return { name, rename };
}

export type MixPick = { payee_key: string; fund_id: string; category_id: string; n: number };

// Stores that are different every time (Amazon): no single guess, just where they usually go.
export function useMixedStores() {
  const keys = useQuery<{ payee_key: string }[]>("mixed_stores", (sb) => sb.from("pf_mixed_stores").select("payee_key"));
  const mixq = useQuery<MixPick[]>("store_mix", (sb) => sb.from("pf_v_store_mix").select("payee_key,fund_id,category_id,n"));
  const set = useMemo(() => new Set((keys.data ?? []).map((r) => r.payee_key)), [keys.data]);
  const isMixed = (t: { payee_key: string }) => !!t.payee_key && set.has(t.payee_key);
  const picks = (t: { payee_key: string }) => (mixq.data ?? []).filter((m) => m.payee_key === t.payee_key).sort((a, b) => b.n - a.n).slice(0, 4);
  async function toggle(t: { payee_key: string }, onChanged?: () => void) {
    if (!t.payee_key) return;
    const sb = supabase();
    if (isMixed(t)) {
      const { error } = await sb.from("pf_mixed_stores").delete().eq("payee_key", t.payee_key);
      if (error) return toastError(error);
      toast("Guesses are back on for this store");
    } else {
      const { error } = await sb.from("pf_mixed_stores").insert({ payee_key: t.payee_key });
      if (error) return toastError(error);
      await sb.from("pf_transactions").update({ guess_fund_id: null, guess_category_id: null }).eq("payee_key", t.payee_key).in("status", ["to_sort", "review"]);
      toast("Got it: no guesses for this store, just where it usually goes");
    }
    keys.reload(); mixq.reload(); onChanged?.();
  }
  return { isMixed, picks, toggle };
}
