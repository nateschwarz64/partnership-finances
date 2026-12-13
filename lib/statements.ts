// Paydays are the 1st and 15th. A statement counts for a payday if it's dated a few days either side (early pay on weekends).
export function expectedPaydays(year: number, upTo: string) {
  const out: string[] = [];
  for (let m = 1; m <= 12; m++) for (const d of [1, 15]) {
    const iso = `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (iso <= upTo) out.push(iso);
  }
  return out;
}
const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
export function matchPaydays<S extends { pay_date: string }>(paydays: string[], stmts: S[]): { payday: string; stmt: S | null }[] {
  return paydays.map((p) => ({ payday: p, stmt: stmts.find((s) => days(s.pay_date, p) >= -6 && days(s.pay_date, p) <= 3) ?? null }));
}


type Pl = { partner_id: string; amount_cents: number; start_date: string | null; end_date: string | null };
type Gf = { partner_id: string | null; gift_date: string; amount_cents: number };
export type Missed = { partner_id: string; pledge_cents: number; months: string[]; gave: number; expected: number };

// Monthly partners whose gift didn't come in. Only months we have records through count (the last gift date),
// so a month that just hasn't been brought in yet isn't called missing. AIMS's own monthly support shows on
// the statements as "From AIMS", so it's checked there.
export function missedMonthly(pledges: Pl[], gifts: Gf[], fromAims: { pay_date: string; from_aims_cents: number }[], aimsId: string | null, year: number): { through: string | null; rows: Missed[] } {
  const last = gifts.reduce((m, g) => (g.gift_date > m ? g.gift_date : m), "");
  if (!last) return { through: null, rows: [] };
  const lastFull = (() => { const d = new Date(`${last.slice(0, 7)}-01T12:00:00`); const end = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); return +last.slice(8, 10) >= end - 3 ? last.slice(0, 7) : `${new Date(d.getFullYear(), d.getMonth() - 1, 1).toLocaleDateString("en-CA").slice(0, 7)}`; })();
  const months: string[] = [];
  for (let m = 1; m <= 12; m++) { const k = `${year}-${String(m).padStart(2, "0")}`; if (k <= lastFull) months.push(k); }
  const gave = new Map<string, Set<string>>();
  for (const g of gifts) if (g.partner_id) { const s = gave.get(g.partner_id) ?? new Set(); s.add(g.gift_date.slice(0, 7)); gave.set(g.partner_id, s); }
  if (aimsId) { const s = gave.get(aimsId) ?? new Set(); for (const f of fromAims) if (f.from_aims_cents > 0) { const d = new Date(`${f.pay_date}T12:00:00`); d.setDate(d.getDate() - 15); s.add(d.toLocaleDateString("en-CA").slice(0, 7)); } gave.set(aimsId, s); }
  const by = new Map<string, Missed>();
  for (const p of pledges) {
    if (!p.amount_cents) continue;
    for (const m of months) {
      const mStart = `${m}-01`;
      if ((p.start_date && p.start_date.slice(0, 7) > m) || (p.end_date && p.end_date < mStart)) continue;
      const r = by.get(p.partner_id) ?? { partner_id: p.partner_id, pledge_cents: 0, months: [], gave: 0, expected: 0 };
      if (!r.months.includes(m) && !(gave.get(p.partner_id)?.has(m))) r.months.push(m);
      r.pledge_cents = Math.max(r.pledge_cents, p.amount_cents);
      by.set(p.partner_id, r);
    }
  }
  const rows = [...by.values()].map((r) => {
    const exp = months.filter((m) => pledges.some((p) => p.partner_id === r.partner_id && p.amount_cents && !(p.start_date && p.start_date.slice(0, 7) > m) && !(p.end_date && p.end_date < `${m}-01`)));
    return { ...r, expected: exp.length, gave: exp.filter((m) => gave.get(r.partner_id)?.has(m)).length };
  }).filter((r) => r.months.length).sort((a, b) => b.months.length - a.months.length);
  return { through: lastFull, rows };
}
