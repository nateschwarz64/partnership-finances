export type Partner = {
  id: string; first_name: string; last_name: string; is_org: boolean; email: string | null; phone: string | null; address: string | null;
  preferred_contact: string | null; stage: string | null; prays: boolean; gives_monthly: boolean; gives_occasionally: boolean;
  in_signal: boolean; in_email_list: boolean; birthday: string | null; anniversary: string | null; last_contact_on: string | null;
  notes: string | null; tags: string[]; bank_match: string | null; details: Record<string, unknown>; archived_at: string | null;
  household_id: string | null; weekly: "in" | "out" | null; how_met: string | null; church: string | null; family: string | null; aliases: string[];
};
export type Pledge = { id: string; partner_id: string; amount_cents: number; start_date: string | null; end_date: string | null; method: string | null; notes: string | null };
export type Gift = { id: string; partner_id: string | null; donor_name: string | null; gift_date: string; amount_cents: number; kind: "monthly" | "one_time"; method: string | null; source: string | null; notes: string | null; thanked_at: string | null; church_report_id: string | null; pays_report_id: string | null };
export type PNote = { id: string; partner_id: string; noted_on: string; kind: string; note: string; who: string | null };
export type Task = { id: string; partner_id: string | null; kind: TaskKind; title: string; due_on: string | null; assignee: string | null; done_at: string | null; rule_ids?: string[]; plan: "week" | "check" | "signal" | "email" | null; plan_on: string | null; skipped: boolean };
export type TaskKind = "thank" | "text" | "call" | "meet" | "email" | "pray" | "update" | "other";

export const TASK_ICON: Record<TaskKind, string> = { thank: "🙏", text: "💬", call: "📞", meet: "☕", email: "✉️", pray: "🛐", update: "📣", other: "📌" };
export const TASK_LABEL: Record<TaskKind, string> = { thank: "Thank", text: "Text", call: "Call", meet: "Meet up", email: "Email", pray: "Pray", update: "Send update", other: "Other" };
export const PEOPLE = ["Nathan", "Janessa"];
export const NOTE_KINDS = ["note", "text", "call", "meeting", "email", "prayer"];

export const pname = (p: Pick<Partner, "first_name" | "last_name"> | null | undefined) => (p ? `${p.first_name} ${p.last_name}`.trim() || "Unnamed" : "");
// Whose name is on a gift list: their name or another name we've learned, or else Josh for Joshua and Dan for Daniel
// (same last name and one first name starts the other), when only one partner fits.
export function nameFinder(partners: Partner[]): (first: string, last: string) => string | null {
  const byName = new Map<string, string>();
  for (const p of partners) for (const n of [...(p.aliases ?? []), pname(p)]) byName.set(n.trim().toLowerCase(), p.id);
  return (first, last) => {
    const known = byName.get(`${first} ${last}`.trim().toLowerCase());
    if (known) return known;
    const f = first.toLowerCase(), l = last.toLowerCase();
    if (!f || !l) return null;
    const hits = partners.filter((p) => p.last_name.toLowerCase() === l && p.first_name && (p.first_name.toLowerCase().startsWith(f) || f.startsWith(p.first_name.toLowerCase())));
    return hits.length === 1 ? hits[0].id : null;
  };
}
export const today = () => new Date().toLocaleDateString("en-CA");
export const activePledge = (p: Pledge, on = today()) => (!p.start_date || p.start_date <= on) && (!p.end_date || p.end_date >= on);
export const telHref = (phone: string) => phone.replace(/[^\d+]/g, "");
export type Household = { id: string; name: string; address: string | null };
export type Rule = { id: string; kind: TaskKind; title: string; who: RuleWho; partner_id: string | null; trigger: "every" | "birthday" | "anniversary"; every_days: number | null; assignee: string | null; paused: boolean };
export type RuleWho = "all" | "monthly" | "occasional" | "prays" | "signal" | "email" | "one";
export const WHO_LABEL: Record<RuleWho, string> = { all: "Everyone", monthly: "Monthly partners", occasional: "Occasional givers", prays: "People who pray for us", signal: "Signal list", email: "Email list", one: "One person" };
export const EVERY: [number, string][] = [[14, "Every 2 weeks"], [30, "Every month"], [61, "Every 2 months"], [91, "Every 3 months"], [182, "Every 6 months"], [365, "Once a year"]];
