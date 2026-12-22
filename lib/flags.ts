"use client";
import { supabase } from "@/lib/supabase";
import { refreshAll, toast, toastError } from "@/lib/data";

// Flag a purchase to come back to; the note says why (optional).
export async function setFlag(id: string, on: boolean, current?: string | null): Promise<{ flagged_at: string | null; flag_note: string | null } | null> {
  let note: string | null = null;
  if (on) {
    const typed = window.prompt("What's the flag for? (optional, e.g. ask Janessa, waiting on a refund)", current ?? "");
    if (typed === null) return null;
    note = typed.trim() || null;
  }
  const patch = { flagged_at: on ? new Date().toISOString() : null, flag_note: note };
  const { error } = await supabase().from("pf_transactions").update(patch).eq("id", id);
  if (error) { toastError(error); return null; }
  toast(on ? "🚩 Flagged" : "Flag cleared");
  refreshAll();
  return patch;
}
