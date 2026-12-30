import { isoDate, num } from "@/lib/bank";

// AIMS's all-time giving list: Received On, Status, Amount, Fund, Donor, Recurring Payment.
export type HistoryCell = string | number | boolean | Date | null;
export type HistoryGift = {
  key: string; date: string; amount_cents: number; status: string; fund: string;
  name: string; first: string; last: string; recurring: boolean; memo: string;
};

const str = (v: HistoryCell) => (v == null ? "" : String(v).trim());

export function historyDate(v: HistoryCell): string {
  if (v instanceof Date) return isNaN(+v) ? "" : v.toISOString().slice(0, 10);
  const s = str(v);
  const d = isoDate(s.split(/[ T]/)[0]);
  if (d) return d;
  const t = new Date(s); // "Dec 15, 2026" and the like
  return s && !isNaN(+t) ? `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}` : "";
}

// "Smith, John" or "John Smith" or "John & Jane Smith": first name(s) and last name.
export function splitName(donor: string): { first: string; last: string } {
  const s = donor.replace(/\s+/g, " ").trim();
  const c = s.indexOf(",");
  if (c > 0) return { first: s.slice(c + 1).trim(), last: s.slice(0, c).trim() };
  const i = s.lastIndexOf(" ");
  return i > 0 ? { first: s.slice(0, i), last: s.slice(i + 1) } : { first: s, last: "" };
}

// Gifts that didn't go through (failed, refunded, still pending) aren't money we got.
export const goodStatus = (status: string) => !/fail|declin|refund|void|cancel|reject|pending|return|revers|error/i.test(status);
const yes = (v: HistoryCell) => (typeof v === "boolean" ? v : !!str(v) && !/^(no|n|false|0|none|-)$/i.test(str(v)));

export function parseHistory(rows: HistoryCell[][]): HistoryGift[] {
  const h = rows.findIndex((r) => r.some((c) => /^received on$/i.test(str(c))) && r.some((c) => /^donor$/i.test(str(c))));
  if (h < 0) throw new Error("This doesn't look like the AIMS giving list (no Received On / Donor columns).");
  const col = (name: string) => rows[h].findIndex((c) => str(c).toLowerCase() === name.toLowerCase());
  const C = { date: col("Received On"), status: col("Status"), amount: col("Amount"), fund: col("Fund"), donor: col("Donor"), recurring: col("Recurring Payment") };
  const get = (r: HistoryCell[], i: number) => (i >= 0 ? r[i] ?? null : null);
  const body = rows.slice(h + 1).filter((r) => historyDate(get(r, C.date)) && str(get(r, C.donor)));
  const funds = new Map<string, number>();
  for (const r of body) funds.set(str(get(r, C.fund)), (funds.get(str(get(r, C.fund))) ?? 0) + 1);
  const mainFund = [...funds.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const seen = new Map<string, number>();
  return body.map((r) => {
    const a = get(r, C.amount);
    const amount_cents = Math.round((typeof a === "number" ? a : num(str(a))) * 100);
    const date = historyDate(get(r, C.date)), name = str(get(r, C.donor)).replace(/\s+/g, " "), fund = str(get(r, C.fund));
    const { first, last } = splitName(name);
    // The same person giving the same amount twice on one day is two gifts: count them.
    const base = `aims-history:${date}:${amount_cents}:${first} ${last}`.toLowerCase();
    const n = (seen.get(base) ?? 0) + 1; seen.set(base, n);
    return {
      key: n > 1 ? `${base}#${n}` : base, date, amount_cents, status: str(get(r, C.status)), fund, name, first, last,
      recurring: yes(get(r, C.recurring)), memo: fund && fund !== mainFund ? `Through ${fund}` : "",
    };
  });
}
