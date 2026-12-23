"use client";
import { refreshAll, toast, toastError } from "./data";
import { money, monthLabel, payee, shortDate } from "./format";
import { supabase } from "./supabase";
import { whatHappened } from "./week";

// Taking something out never loses it: the database keeps the row (0159), and this offers Undo right away.
// Later on it's in More > Removed items.
export type RemovedRow = { batch: string; seq: number; table_name: string; data: Record<string, unknown>; removed_at: string };

export async function removeRow(table: string, id: string, said: string): Promise<boolean> {
  const { error } = await supabase().from(table).delete().eq("id", id);
  if (error) { toastError(error); return false; }
  toast(said, { label: "Undo", run: () => undo(table, id) });
  return true;
}

// Bills, goals, accounts, pay lines and partners are hidden instead, because purchases and gifts still point at them.
export async function hideRow(table: string, id: string, said: string, hide = {}, show = {}): Promise<boolean> {
  const { error } = await supabase().from(table).update({ archived_at: new Date().toISOString(), ...hide }).eq("id", id);
  if (error) { toastError(error); return false; }
  toast(said, { label: "Undo", run: () => { bringBack(table, id, show); } });
  return true;
}

export async function bringBack(table: string, id: string, show = {}): Promise<boolean> {
  const { error } = await supabase().from(table).update({ archived_at: null, ...show }).eq("id", id);
  if (error) { toastError(error); return false; }
  toast("Put back"); refreshAll();
  return true;
}

export async function undo(table: string, id: string) {
  const { data, error } = await supabase().from("pf_removed").select("batch").eq("table_name", table).eq("data->>id", id).is("put_back_at", null).order("removed_at", { ascending: false }).limit(1);
  if (error) return toastError(error);
  if (!data?.length) return toast("That was already put back");
  await putBack(data[0].batch);
}

export async function putBack(batch: string): Promise<boolean> {
  const { error } = await supabase().rpc("pf_put_back", { p_batch: batch });
  if (error) { toastError(error); return false; }
  toast("Put back"); refreshAll();
  return true;
}

// What to call a removed row in the list.
export function describe(r: RemovedRow): { icon: string; title: string; sub: string } {
  const d = r.data as Record<string, string | null> & { amount_cents?: number };
  const amt = typeof d.amount_cents === "number" ? money(d.amount_cents) : "";
  const on = (x?: string | null) => (x ? shortDate(x) : "");
  const join = (...x: (string | null | undefined)[]) => x.filter(Boolean).join(" · ");
  switch (r.table_name) {
    case "pf_transactions": return { icon: "🧾", title: payee(d.description ?? "", d.memo), sub: join(amt, on(d.tx_date), "Purchase") };
    case "pf_gifts": return { icon: "💵", title: d.donor_name || "Gift", sub: join(amt, on(d.gift_date), "Partner gift") };
    case "pf_church_reports": return { icon: "⛪", title: "Springs Church PDF", sub: d.month ? monthLabel(d.month) : "" };
    case "pf_fund_gifts": return { icon: "🍼", title: d.giver || "Gift", sub: join(amt, on(d.gift_date), "Baby gift") };
    case "pf_gift_cards": return { icon: "🎁", title: `${d.store ?? ""} gift card`.trim(), sub: join(amt, d.giver ? `from ${d.giver}` : "") };
    case "pf_partners": return { icon: "👤", title: `${d.first_name ?? ""} ${d.last_name ?? ""}`.trim() || "Partner", sub: "Partner" };
    case "pf_pledges": return { icon: "🤝", title: `${amt} a month`, sub: "Monthly promise" };
    case "pf_partner_notes": return { icon: "📝", title: d.note || whatHappened({ kind: d.kind ?? "note", who: d.who ?? null }), sub: join(on(d.noted_on), "Partner note") };
    case "pf_partner_tasks": return { icon: "✅", title: d.title ?? "Follow-up", sub: join(on(d.due_on), "Follow-up") };
    case "pf_task_rules": return { icon: "🔁", title: d.title ?? "Rule", sub: "Follow-up rule" };
    case "pf_reminders": return { icon: "⏰", title: d.title ?? "Reminder", sub: join(on(d.due_on), "Reminder") };
    case "pf_wars": return { icon: "⚔️", title: d.name ?? "War", sub: "War" };
    case "pf_war_contenders": return { icon: "⚔️", title: d.label ?? "Store", sub: "In a war" };
    case "pf_utility_bills": return { icon: "💡", title: `${amt} utility bill`, sub: d.month ? new Date(`${d.month}T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" }) : "" };
    default: return { icon: "📄", title: "Something removed", sub: "" };
  }
}
