import type { Pledge } from "./partners";

// Every day a partner's monthly promise starts, stops, grows or shrinks, between two dates.
// A change of amount is one promise ending the day before the next begins, so the two are put together.
export type PledgeChange = { partner_id: string; on: string; from: number; to: number };
type P = Pick<Pledge, "partner_id" | "amount_cents" | "start_date" | "end_date">;

const nextDay = (d: string) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };

export function pledgeChanges(pledges: P[], aimsIds: Set<string>, from: string, to: string): PledgeChange[] {
  const byPartner = new Map<string, Map<string, number>>();
  const add = (pid: string, on: string, cents: number) => {
    if (on < from || on > to) return;
    const m = byPartner.get(pid) ?? new Map<string, number>();
    m.set(on, (m.get(on) ?? 0) + cents);
    byPartner.set(pid, m);
  };
  for (const p of pledges) {
    if (aimsIds.has(p.partner_id) || !p.amount_cents) continue;
    if (p.start_date) add(p.partner_id, p.start_date, p.amount_cents);
    if (p.end_date) add(p.partner_id, nextDay(p.end_date), -p.amount_cents);
  }
  const promisedOn = (pid: string, on: string) => pledges
    .filter((p) => p.partner_id === pid && (!p.start_date || p.start_date <= on) && (!p.end_date || p.end_date >= on))
    .reduce((t, p) => t + p.amount_cents, 0);
  const out: PledgeChange[] = [];
  for (const [pid, days] of byPartner) for (const [on, delta] of days) {
    if (!delta) continue; // ended one day, same amount again the next
    const now = promisedOn(pid, on);
    out.push({ partner_id: pid, on, from: now - delta, to: now });
  }
  return out.sort((a, b) => a.on.localeCompare(b.on) || a.partner_id.localeCompare(b.partner_id));
}

// Plain words for one change, e.g. "Stops giving $50" or "Goes from $50 to $75".
export function changeWords(c: PledgeChange, money: (cents: number) => string, past: boolean) {
  if (!c.from) return `${past ? "Started" : "Starts"} giving ${money(c.to)} a month`;
  if (!c.to) return `${past ? "Stopped" : "Stops"} giving ${money(c.from)} a month`;
  return `${past ? "Went" : "Goes"} from ${money(c.from)} to ${money(c.to)} a month`;
}
