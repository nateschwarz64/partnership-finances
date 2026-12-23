import { addMonths, monthLabel, shortDate } from "./format";

// Springs Church sends a PDF each month of who gave (pf_church_reports) and passes the money on to AIMS in one payment.
// That payment is on an AIMS statement too, so its gift row carries pays_report_id and is left out of every total.
export type ChurchReport = { id: string; month: string; total_cents: number; by_hand: boolean; imported_at: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const churchReports = (sb: any) => sb.from("pf_church_reports").select("*").order("month", { ascending: false });

// Months without a PDF, from the first one brought in through the last finished month.
export function missingMonths(have: string[], today: string): string[] {
  if (!have.length) return [];
  const out: string[] = [], now = `${today.slice(0, 7)}-01`;
  for (let m = [...have].sort()[0]; m < now; m = addMonths(m, 1)) if (!have.includes(m)) out.push(m);
  return out;
}
// The PDF for last month should have come by about the 10th. Only asks while they're still being brought in.
export function pdfDue(have: string[], today: string): string | null {
  const month = addMonths(`${today.slice(0, 7)}-01`, -1);
  return +today.slice(8, 10) >= 10 && !have.includes(month) && have.some((m) => m >= addMonths(month, -3)) ? month : null;
}

// A line on an AIMS statement that could be the church's payment for this month (it can take a while to come through).
export type AimsLine = { id: string; donor_name: string | null; notes: string | null; amount_cents: number; gift_date: string; partner_id: string | null; import_key: string | null };
export const inWindow = (g: { gift_date: string }, month: string) => g.gift_date >= month && g.gift_date < addMonths(month, 4);
export const looksLikeChurch = (g: AimsLine, partner: string) => /\b(springs|church)\b/i.test(`${g.donor_name ?? ""} ${g.notes ?? ""} ${partner}`);

// The church's PDF only says the month, so a gift from it has no day.
export const giftWhen = (g: { gift_date: string; church_report_id: string | null }, on = "") =>
  g.church_report_id ? `${on && "in "}${monthLabel(g.gift_date).split(" ")[0]} · through Springs Church` : `${on}${shortDate(g.gift_date)}`;
