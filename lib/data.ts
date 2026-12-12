"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";

// Keeps the last answer per query in memory so going back to a screen is instant,
// then refreshes in the background.
const cache = new Map<string, unknown>();
const listeners = new Set<() => void>();
export const refreshAll = () => listeners.forEach((f) => f());

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Q = (sb: any) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

export function useQuery<T>(key: string, q: Q) {
  const [data, setData] = useState<T | null>((cache.get(key) as T) ?? null);
  const [error, setError] = useState<string | null>(null);
  // Answers can arrive out of order when the key changes (a filter, a month): only the latest key may show.
  const current = useRef(key);
  if (current.current !== key) { current.current = key; setData((cache.get(key) as T) ?? null); }
  const load = useCallback(async () => {
    const { data, error } = await q(supabase());
    if (current.current !== key) return;
    if (error) return setError(error.message);
    cache.set(key, data);
    setData(data as T);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => { load(); listeners.add(load); return () => { listeners.delete(load); }; }, [load]);
  return { data, error, reload: load, set: (v: T) => { cache.set(key, v); if (current.current === key) setData(v); } };
}

// Toasts
type Toast = { id: number; text: string };
let toasts: Toast[] = [];
const toastSubs = new Set<(t: Toast[]) => void>();
export function toast(text: string) {
  const t = { id: Date.now() + Math.random(), text };
  toasts = [...toasts, t]; toastSubs.forEach((f) => f(toasts));
  setTimeout(() => { toasts = toasts.filter((x) => x.id !== t.id); toastSubs.forEach((f) => f(toasts)); }, 3500);
}
export function subscribeToasts(f: (t: Toast[]) => void) { toastSubs.add(f); return () => { toastSubs.delete(f); }; }
