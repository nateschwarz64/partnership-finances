"use client";
import { refreshAll, toast, toastError } from "./data";
import { supabase } from "./supabase";
import { today, type Pledge, type PNote, type Task } from "./partners";

// The weekly rhythm. The database deals the list (pf_plan_week); this is what the screens need around it.
export type Person = "Nathan" | "Janessa";
export const NICK: Record<string, string> = { Nathan: "Nate", Janessa: "Janessa" };
export type Touch = "text" | "call" | "meeting" | "email";
export const TOUCH: Record<Touch, { icon: string; label: string; ask: (n: string) => string; yes: string; did: string }> = {
  text: { icon: "💬", label: "Text", ask: (n) => `Did you text ${n}?`, yes: "Yes, sent it", did: "texted" },
  call: { icon: "📞", label: "Call", ask: (n) => `Did you call ${n}?`, yes: "Yes, we talked", did: "called" },
  meeting: { icon: "☕", label: "Met up", ask: (n) => `Did you meet up with ${n}?`, yes: "Yes, we did", did: "met up" },
  email: { icon: "✉️", label: "Email", ask: (n) => `Did you email ${n}?`, yes: "Yes, sent it", did: "emailed" },
};
export const touchOf = (kind: string): Touch => (kind === "meet" ? "meeting" : kind in TOUCH ? (kind as Touch) : "text");

const iso = (d: Date) => d.toLocaleDateString("en-CA");
const plus = (d: string, n: number) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return iso(x); };
// Weeks run Monday to Sunday.
export const weekStart = (d = today()) => plus(d, -((new Date(`${d}T12:00:00`).getDay() + 6) % 7));
export const weekEnd = (d = today()) => plus(weekStart(d), 6);
export const inDays = (n: number) => plus(today(), n);

// On this week's list: whatever was dealt, and follow-ups due by Sunday (or already late).
export const isThisWeek = (t: Task, d = today()) => !!t.plan || (!!t.due_on && t.due_on <= weekEnd(d));

// About how many weeks between hearing from us: monthly givers, and everyone else (who come round half as often).
// It matches how pf_plan_week deals: 6 weeks against 13, and nobody sooner than half that.
export function roundWeeks(monthly: number, others: number, perWeek: number) {
  const w = (monthly + (others * 42) / 91) / perWeek;
  return { monthly: Math.max(3, Math.round(w)), others: Math.max(7, Math.round((w * 91) / 42)) };
}

// "Janessa called", or "In touch" for the dates from before the app kept a history.
export function whatHappened(n: Pick<PNote, "kind" | "who">) {
  const who = n.who ? NICK[n.who] ?? n.who : null;
  if (n.kind === "contact") return "In touch";
  if (n.kind === "thank") return who ? `${who} thanked them` : "Thanked";
  const t = TOUCH[n.kind as Touch];
  return t ? (who ? `${who} ${t.did}` : t.did[0].toUpperCase() + t.did.slice(1)) : n.kind === "prayer" ? "Praying for" : "Note";
}
export const NOTE_ICON: Record<string, string> = { note: "📝", text: "💬", call: "📞", meeting: "☕", email: "✉️", prayer: "🙏", thank: "🙏", contact: "👋" };

// Which of us uses this phone, remembered after the first time it's picked.
export const whoAmI = () => { try { return localStorage.getItem("pf-me") as Person | null; } catch { return null; } };
export const iAm = (p: Person) => { try { localStorage.setItem("pf-me", p); } catch { /* private browsing */ } };

// Save that we were in touch, with Undo when there's something to say. Gives back the new history line, or null if it didn't save.
export async function logTouch(o: { partner: string; kind: Touch | "thank"; who?: string | null; note?: string; on?: string; task?: string; said?: string }): Promise<string | null> {
  const { data, error } = await supabase().rpc("pf_log_touch", { p_partner: o.partner, p_kind: o.kind, p_who: o.who ?? null, p_note: o.note ?? "", p_on: o.on ?? null, p_task: o.task ?? null });
  if (error) { toastError(error); return null; }
  if (o.said) toast(o.said, { label: "Undo", run: async () => {
    const { error } = await supabase().rpc("pf_undo_touch", { p_note: data });
    if (error) return toastError(error);
    toast("Undone"); refreshAll();
  } });
  refreshAll();
  return data as string;
}

// Thanked for a gift: ticks the gift off and puts the thank-you in their history. One Undo takes back both.
export async function markThanked(table: "pf_gifts" | "pf_fund_gifts" | "pf_gift_cards", id: string, partner: string | null | undefined): Promise<boolean> {
  const set = (thanked_at: string | null) => supabase().from(table).update({ thanked_at }).eq("id", id);
  const { error } = await set(table === "pf_gifts" ? new Date().toISOString() : today());
  if (error) { toastError(error); return false; }
  const line = partner ? await logTouch({ partner, kind: "thank", who: whoAmI() }) : null;
  toast("Thanked 🙏", { label: "Undo", run: async () => {
    const { error } = await set(null);
    const { error: e2 } = line && !error ? await supabase().rpc("pf_undo_touch", { p_note: line }) : { error: null };
    if (error || e2) toastError(error ?? e2); else toast("Undone");
    refreshAll();
  } });
  refreshAll();
  return true;
}

// Tick a follow-up off (or skip it for now), with Undo.
export async function finishTask(t: Pick<Task, "id">, said: string, skipped = false): Promise<boolean> {
  const set = (row: object) => supabase().from("pf_partner_tasks").update(row).eq("id", t.id);
  const { error } = await set({ done_at: new Date().toISOString(), skipped });
  if (error) { toastError(error); return false; }
  toast(said, { label: "Undo", run: async () => { const { error } = await set({ done_at: null, skipped: false }); if (error) return toastError(error); toast("Back on the list"); refreshAll(); } });
  refreshAll();
  return true;
}

export const monthlyCents = (pledges: Pledge[], ids: string[]) => pledges.filter((p) => ids.includes(p.partner_id) && (!p.start_date || p.start_date <= today()) && (!p.end_date || p.end_date >= today())).reduce((s, p) => s + p.amount_cents, 0);
