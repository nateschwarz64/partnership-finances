export type Freq = "monthly" | "quarterly" | "semiannual" | "yearly";
export type Bill = { id: string; name: string; payee_key: string | null; amount_cents: number; frequency: Freq; month_due: number | null; day_due: number | null; fund_id: string | null; category_id: string | null; autopay: boolean; parts?: BillPart[]; paused_at?: string | null; vendor?: string | null; url?: string | null };
export type BillPart = { label: string; amount_cents: number };
export type BillLine = { payee_key: string; amount_cents: number; tx_date: string };
export type Due = { bill: Bill; day: number; date: string; paid: BillLine | null; state: "paid" | "late" | "soon" | "later" };

export const FREQ: Record<Freq, string> = { monthly: "Every month", quarterly: "Every 3 months", semiannual: "Every 6 months", yearly: "Once a year" };
const STEP: Record<Freq, number> = { monthly: 1, quarterly: 3, semiannual: 6, yearly: 12 };
export const todayIso = () => new Date().toLocaleDateString("en-CA");
const dayDiff = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);

export function dueIn(b: Bill, month: string) {
  const m = +month.slice(5, 7), step = STEP[b.frequency];
  return step === 1 || ((m - (b.month_due ?? m)) % step + step) % step === 0;
}

// Lines to fetch for a month: a little either side, since bills land early or late.
export const billWindow = (month: string, addMonths: (m: string, n: number) => string) =>
  [addMonths(month, -1).slice(0, 8) + "20", addMonths(month, 1).slice(0, 8) + "10"] as const;

// Each bill due this month, and the bank line that paid it (same store, similar amount, within 10 days).
export function billsDue(bills: Bill[], lines: BillLine[], month: string): Due[] {
  const days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
  const used = new Set<BillLine>();
  return bills.filter((b) => !b.paused_at && dueIn(b, month)).map((b) => {
    const day = Math.min(b.day_due ?? 1, days);
    const date = `${month.slice(0, 8)}${String(day).padStart(2, "0")}`;
    const paid = lines.find((l) => !used.has(l) && b.payee_key && l.payee_key === b.payee_key
      && Math.abs(dayDiff(l.tx_date, date)) <= 10 && Math.abs(-l.amount_cents - b.amount_cents) <= Math.max(b.amount_cents * 0.2, 300)) ?? null;
    if (paid) used.add(paid);
    const d = dayDiff(date, todayIso());
    return { bill: b, day, date, paid, state: paid ? "paid" : d < -3 ? "late" : d <= 7 ? "soon" : "later" } as Due;
  }).sort((a, b) => a.day - b.day);
}

// What a bill costs per month: a yearly $120 membership is $10 a month.
export const monthlyShare = (b: Pick<Bill, "frequency" | "amount_cents">) => Math.round(b.amount_cents / STEP[b.frequency]);

// The next date a bill is due (or renews), today or later.
export function nextDue(b: Bill, today = todayIso()) {
  const start = today.slice(0, 8) + "01";
  for (let i = 0; i <= 12; i++) {
    const d = new Date(`${start}T12:00:00`); d.setMonth(d.getMonth() + i);
    const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
    if (!dueIn(b, month)) continue;
    const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    const date = `${month.slice(0, 8)}${String(Math.min(b.day_due ?? 1, days)).padStart(2, "0")}`;
    if (date >= today) return date;
  }
  return today;
}
