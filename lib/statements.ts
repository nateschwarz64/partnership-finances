// Each statement covers half a month of donations and is paid out later:
// donations from the 1st to the 15th are paid at the end of that month (e.g. Jan 1-15 → Jan 30),
// donations from the 16th to month end are paid on the 15th of the next month (Jan 16-31 → Feb 13).
// Paydays move earlier when they land on a weekend, so a statement matches a few days before to a day after.
export type Period = { payday: string; label: string };
const iso = (d: Date) => d.toLocaleDateString("en-CA");
export function expectedPeriods(year: number, upTo: string): Period[] {
  const out: Period[] = [];
  const mname = (m: number) => new Date(year, m, 1).toLocaleDateString("en-US", { month: "short" });
  for (let m = 0; m < 12; m++) {
    const last = new Date(year, m + 1, 0).getDate();
    out.push({ payday: iso(new Date(year, m, last)), label: `${mname(m)} 1–15` });
    out.push({ payday: iso(new Date(year, m + 1, 15)), label: `${mname(m)} 16–${last}` });
  }
  return out.filter((p) => p.payday <= upTo);
}
const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
// Periods paid by today, plus any whose statement is already here (an early one).
export function matchPeriods<S extends { pay_date: string }>(year: number, today: string, stmts: S[]): (Period & { stmt: S | null })[] {
  return expectedPeriods(year, `${year + 1}-01-31`)
    .map((p) => ({ ...p, stmt: stmts.find((s) => days(s.pay_date, p.payday) >= -5 && days(s.pay_date, p.payday) <= 1) ?? null }))
    .filter((p) => p.payday <= today || p.stmt);
}

type Pl = { partner_id: string; amount_cents: number; start_date: string | null; end_date: string | null };
type Gf = { partner_id: string | null; gift_date: string; amount_cents: number; church_report_id?: string | null; pays_report_id?: string | null };
export type Missed = { partner_id: string; pledge_cents: number; months: string[]; gave: number; expected: number };

// Monthly partners whose gift didn't come in. Only months we have records through count (the last gift date),
// so a month that just hasn't been brought in yet isn't called missing. AIMS's own monthly support shows on
// the statements as "From AIMS", so it's checked there. People whose latest gift came through Springs Church are only
// checked for months whose PDF is in, and the church's own payment to AIMS isn't anyone's gift.
export function missedMonthly(pledges: Pl[], gifts: Gf[], fromAims: { pay_date: string; from_aims_cents: number }[], aimsId: string | null, year: number, churchMonths: string[] = []): { through: string | null; rows: Missed[] } {
  const payers = new Set(gifts.filter((g) => g.pays_report_id).map((g) => g.partner_id));
  gifts = gifts.filter((g) => !g.pays_report_id);
  const latest = new Map<string, Gf>();
  for (const g of gifts) if (g.partner_id && g.gift_date >= (latest.get(g.partner_id)?.gift_date ?? "")) latest.set(g.partner_id, g);
  const seen = (id: string, m: string) => !latest.get(id)?.church_report_id || churchMonths.includes(m);
  // A church PDF covers a whole month, but only of its own givers.
  const last = gifts.reduce((m, g) => (!g.church_report_id && g.gift_date > m ? g.gift_date : m), "") || (churchMonths.length ? `${[...churchMonths].sort().pop()}-31` : "");
  if (!last) return { through: null, rows: [] };
  const lastFull = (() => { const d = new Date(`${last.slice(0, 7)}-01T12:00:00`); const end = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); return +last.slice(8, 10) >= end - 3 ? last.slice(0, 7) : `${new Date(d.getFullYear(), d.getMonth() - 1, 1).toLocaleDateString("en-CA").slice(0, 7)}`; })();
  const months: string[] = [];
  for (let m = 1; m <= 12; m++) { const k = `${year}-${String(m).padStart(2, "0")}`; if (k <= lastFull) months.push(k); }
  const gave = new Map<string, Set<string>>();
  for (const g of gifts) if (g.partner_id) { const s = gave.get(g.partner_id) ?? new Set(); s.add(g.gift_date.slice(0, 7)); gave.set(g.partner_id, s); }
  if (aimsId) { const s = gave.get(aimsId) ?? new Set(); for (const f of fromAims) if (f.from_aims_cents > 0) { const d = new Date(`${f.pay_date}T12:00:00`); d.setDate(d.getDate() - 15); s.add(d.toLocaleDateString("en-CA").slice(0, 7)); } gave.set(aimsId, s); }
  const by = new Map<string, Missed>();
  for (const p of pledges) {
    if (!p.amount_cents || payers.has(p.partner_id)) continue;
    for (const m of months) {
      const mStart = `${m}-01`;
      if ((p.start_date && p.start_date.slice(0, 7) > m) || (p.end_date && p.end_date < mStart) || !seen(p.partner_id, m)) continue;
      const r = by.get(p.partner_id) ?? { partner_id: p.partner_id, pledge_cents: 0, months: [], gave: 0, expected: 0 };
      if (!r.months.includes(m) && !(gave.get(p.partner_id)?.has(m))) r.months.push(m);
      r.pledge_cents = Math.max(r.pledge_cents, p.amount_cents);
      by.set(p.partner_id, r);
    }
  }
  const rows = [...by.values()].map((r) => {
    const exp = months.filter((m) => seen(r.partner_id, m) && pledges.some((p) => p.partner_id === r.partner_id && p.amount_cents && !(p.start_date && p.start_date.slice(0, 7) > m) && !(p.end_date && p.end_date < `${m}-01`)));
    return { ...r, expected: exp.length, gave: exp.filter((m) => gave.get(r.partner_id)?.has(m)).length };
  }).filter((r) => r.months.length).sort((a, b) => b.months.length - a.months.length);
  return { through: lastFull, rows };
}
