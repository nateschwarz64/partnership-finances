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

