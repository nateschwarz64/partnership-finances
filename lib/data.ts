"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { friendly } from "./errors";
import { supabase } from "./supabase";

// Keeps the last answer per query in memory so going back to a screen is instant,
// then refreshes in the background.
const cache = new Map<string, unknown>();
const listeners = new Set<() => void>();
export const refreshAll = () => listeners.forEach((f) => f());

// Lists on the open page that couldn't load. "missing" means there's nothing to show for it at all,
// "old" means the last answer is still on screen but couldn't be refreshed. AppShell says so.
export type LoadProblem = "missing" | "old" | null;
const problems = new Map<object, Exclude<LoadProblem, null>>();
const problemSubs = new Set<() => void>();
function setProblem(id: object, p: LoadProblem) {
  if ((problems.get(id) ?? null) === p) return;
  if (p) problems.set(id, p); else problems.delete(id);
  problemSubs.forEach((f) => f());
}
const worstProblem = (): LoadProblem => { const all = [...problems.values()]; return all.includes("missing") ? "missing" : all.length ? "old" : null; };
export const useLoadProblem = () => useSyncExternalStore((f) => { problemSubs.add(f); return () => { problemSubs.delete(f); }; }, worstProblem, () => null);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Q = (sb: any) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

// A lapsed login gets empty lists back instead of an error, which would look like "nothing to do". Treat it as a failed load.
async function ask(q: Q): Promise<{ data: unknown; error: { message: string } | null }> {
  try {
    const sb = supabase();
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return { data: null, error: { message: "Signed out" } };
    return await q(sb);
  } catch (e) { return { data: null, error: { message: (e as Error)?.message ?? "Couldn't load" } }; }
}

export function useQuery<T>(key: string, q: Q) {
  const [data, setData] = useState<T | null>((cache.get(key) as T) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [me] = useState(() => ({}));
  // Answers can arrive out of order when the key changes (a filter, a month): only the latest key may show.
  const current = useRef(key);
  if (current.current !== key) { current.current = key; setData((cache.get(key) as T) ?? null); }
  const load = useCallback(async () => {
    const { data, error } = await ask(q);
    if (!error) cache.set(key, data);
    if (current.current !== key || !listeners.has(load)) return;
    if (error) { console.error(key, error); setProblem(me, cache.has(key) ? "old" : "missing"); return setError(error.message); }
    setProblem(me, null);
    setError(null);
    setData(data as T);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => { listeners.add(load); load(); return () => { listeners.delete(load); setProblem(me, null); }; }, [load, me]);
  return { data, error, reload: load, set: (v: T) => { cache.set(key, v); if (current.current === key) setData(v); } };
}

// Toasts
type Action = { label: string; run: () => void };
type Toast = { id: number; text: string; action?: Action };
let toasts: Toast[] = [];
const toastSubs = new Set<(t: Toast[]) => void>();
// With something to tap (Undo), it stays up longer.
export function toast(text: string, action?: Action) {
  const t: Toast = { id: Date.now() + Math.random(), text, action };
  toasts = [...toasts, t]; toastSubs.forEach((f) => f(toasts));
  setTimeout(() => closeToast(t.id), action ? 8000 : 3500);
}
export function closeToast(id: number) { toasts = toasts.filter((x) => x.id !== id); toastSubs.forEach((f) => f(toasts)); }
export function subscribeToasts(f: (t: Toast[]) => void) { toastSubs.add(f); return () => { toastSubs.delete(f); }; }

// Something didn't save: say so in plain words, and keep the technical wording in the console.
export function toastError(error: unknown, before = "") { console.error(error); toast(`${before}${friendly(error)}`); }
